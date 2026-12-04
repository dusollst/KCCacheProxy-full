const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { LayeredStore, ProtectedPathError, assertSafeTargetDir } = require('../src/sync/layered-store');

const modified = 'Tue, 01 Sep 2026 00:00:00 GMT';
const constPath = '/gadget_html5/js/kcs_const.js';

function fixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kccp-slice1-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    return { root, baseDir: path.join(root, 'base'), targetDir: path.join(root, 'target') };
}

async function serve(t, respond) {
    const requests = [];
    const server = http.createServer((req, res) => {
        requests.push({ url: req.url, headers: req.headers });
        respond(req, res);
    });
    t.after(() => new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
    }));
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    return {
        requests,
        item: (urlPath, version = '', options = {}) => ({ url: origin + urlPath + version, urlPath, version, ...options })
    };
}

function seed(root, entries) {
    fs.mkdirSync(root, { recursive: true });
    const index = {};
    for (const [urlPath, body, version = '', cache = null] of entries) {
        index[urlPath] = { version, lastmodified: modified, length: body === null ? 3 : Buffer.byteLength(body), cache };
        if (body === null) continue;
        const file = path.join(root, urlPath);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, body);
    }
    fs.writeFileSync(path.join(root, 'cached.json'), JSON.stringify(index));
}

function indexOf(root) {
    return JSON.parse(fs.readFileSync(path.join(root, 'cached.json'), 'utf8'));
}

function snapshot(root) {
    return fs.readdirSync(root, { recursive: true }).sort().map(name => {
        const file = path.join(root, name);
        const stat = fs.statSync(file);
        return [name, stat.mtimeMs, stat.isFile() ? fs.readFileSync(file) : null];
    });
}

test('rejects protected roots and descendants before writes, including in dry runs', t => {
    const dirs = fixture(t);
    const { root, baseDir } = dirs;
    const envFrozen = path.join(root, 'frozen-cache');
    const prevProtect = process.env.KCCP_PROTECT_DIRS;
    process.env.KCCP_PROTECT_DIRS = envFrozen;
    t.after(() => {
        if (prevProtect === undefined) delete process.env.KCCP_PROTECT_DIRS;
        else process.env.KCCP_PROTECT_DIRS = prevProtect;
    });
    const isProtected = err => err instanceof ProtectedPathError && err.code === 'PROTECTED_TARGET_DIR' && err.exitCode === 2;
    for (const targetDir of [envFrozen, path.join(envFrozen, 'slice1-must-not-exist'), baseDir, path.join(baseDir, 'child')]) {
        for (const dryRun of [false, true]) {
            assert.throws(() => new LayeredStore({ baseDir, targetDir, dryRun }), isProtected);
        }
    }
    if (process.platform === 'win32') {
        assert.throws(() => assertSafeTargetDir(envFrozen.toUpperCase(), {}), isProtected);
    }
    assert.deepEqual(fs.readdirSync(root), []);

    fs.mkdirSync(baseDir);
    const alias = path.join(root, 'alias');
    fs.symlinkSync(baseDir, alias, process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => assertSafeTargetDir(path.join(alias, 'new', 'child'), { protectDirs: [baseDir] }), isProtected);
    assert.throws(() => assertSafeTargetDir(path.join(baseDir, 'child'), { baseDir: alias }), isProtected);
    assert.doesNotThrow(() => assertSafeTargetDir(`${baseDir}-sibling`, { baseDir }));
    assert.deepEqual(fs.readdirSync(baseDir), []);
    assert.throws(() => new LayeredStore({ ...dirs, mode: 'invalid' }), /mode/i);
    assert.throws(() => new LayeredStore(dirs).resolveEntry('kcs2\\..\\outside'), /traversal/i);
});

test('rejects asset writes through a junction from the target into the base', async t => {
    const dirs = fixture(t);
    seed(dirs.baseDir, [['/existing.png', 'keep']]);
    fs.mkdirSync(dirs.targetDir);
    fs.symlinkSync(dirs.baseDir, path.join(dirs.targetDir, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
    const before = snapshot(dirs.baseDir);
    const { item } = await serve(t, (req, res) => res.end('new asset'));
    const store = new LayeredStore(dirs);
    store.load();
    await assert.rejects(store.syncItem(item('/alias/nested/new.png')), { code: 'PROTECTED_TARGET_DIR', exitCode: 2 });
    assert.deepEqual(snapshot(dirs.baseDir), before);
    assert.deepEqual(fs.readdirSync(dirs.targetDir), ['alias']);
});

test('pin-base serves the three core files locally and fills only the target', async t => {
    const dirs = fixture(t);
    const { baseDir, targetDir } = dirs;
    const core = [constPath, '/kcs2/version.json', '/kcs2/js/main.js'];
    seed(baseDir, core.map(urlPath => [urlPath, 'old core', urlPath === constPath ? '' : '?6.3.6.0']));
    const before = snapshot(baseDir);
    const { item, requests } = await serve(t, (req, res) => res.end('new asset'));
    const store = new LayeredStore({ ...dirs, mode: 'pin-base' });
    store.load();
    for (const urlPath of core) {
        const result = await store.syncItem(item(urlPath, urlPath === constPath ? '' : '?6.3.8.0'));
        assert.equal(result.status, 'cached');
        assert.equal(result.layer, 'base');
        assert.deepEqual(store.readCachedBuffer(urlPath), Buffer.from('old core'));
    }
    assert.equal(requests.length, 0);
    const asset = '/kcs2/resources/ship/full/new.png';
    const result = await store.syncItem(item(asset, '', { returnBuffer: true }));
    assert.equal(result.status, 'downloaded_200');
    assert.deepEqual(result.buffer, Buffer.from('new asset'));
    assert.equal(requests.length, 1);
    assert.equal(fs.readFileSync(path.join(targetDir, asset), 'utf8'), 'new asset');
    assert.deepEqual(snapshot(baseDir), before);
});

test('latest uses If-Modified-Since and writes only the modified 200 response', async t => {
    const dirs = fixture(t);
    const { baseDir, targetDir } = dirs;
    seed(baseDir, [[constPath, 'old const']]);
    const before = snapshot(baseDir);
    const updated = 'Wed, 02 Sep 2026 00:00:00 GMT';
    let changed = false;
    const { item, requests } = await serve(t, (req, res) => {
        if (changed) res.writeHead(200, { 'Last-Modified': updated, 'Cache-Control': 'no-cache' }).end('new const');
        else res.writeHead(304).end();
    });
    const store = new LayeredStore({ ...dirs, userAgent: 'Slice 1 test' });
    store.load();
    const asset = item(constPath);
    assert.deepEqual((await store.syncBatch([asset])).results, [
        { status: 'not_modified_304', urlPath: constPath, layer: 'base', bytes: 0 }
    ]);
    assert.equal(requests[0].headers['if-modified-since'], modified);
    assert.equal(requests[0].headers['user-agent'], 'Slice 1 test');
    assert.equal(fs.existsSync(targetDir), false);
    assert.deepEqual(snapshot(baseDir), before);

    changed = true;
    assert.deepEqual((await store.syncBatch([asset])).summary, { downloaded_200: 1 });
    assert.equal(requests[1].headers['if-modified-since'], modified);
    assert.deepEqual(store.readCachedBuffer(constPath), Buffer.from('new const'));
    assert.equal(store.resolveEntry(constPath).layer, 'target');
    assert.deepEqual(indexOf(targetDir), {
        [constPath]: { version: '', lastmodified: updated, length: 9, cache: 'no-cache' }
    });
    assert.deepEqual(snapshot(baseDir), before);
});

test('version upgrade downloads once and is a hit after reloading the target index', async t => {
    const dirs = fixture(t);
    const { baseDir, targetDir } = dirs;
    const urlPath = '/kcs2/resources/ship/example.png';
    seed(baseDir, [[urlPath, 'v1', '?version=1']]);
    const before = snapshot(baseDir);
    const { item, requests } = await serve(t, (req, res) => res.end('v2'));
    const store = new LayeredStore(dirs);
    store.load();
    const asset = item(urlPath, '?version=2', { version: '2', urlPath: 'kcs2\\resources\\ship\\example.png' });
    assert.equal(store.planItem(asset).reason, 'version_mismatch');
    assert.deepEqual((await store.syncBatch([asset])).summary, { downloaded_200: 1 });
    assert.equal(requests[0].url, `${urlPath}?version=2`);
    assert.equal(requests[0].headers['if-modified-since'], undefined);
    assert.equal(indexOf(targetDir)[urlPath].version, '?version=2');
    assert.deepEqual(snapshot(baseDir), before);

    const reloaded = new LayeredStore(dirs);
    reloaded.load();
    const result = await reloaded.syncItem(item(urlPath, '?version=2'));
    assert.equal(result.status, 'cached');
    assert.equal(result.layer, 'target');
    assert.equal(requests.length, 1);
});

test('URL queries supply the cache version for dotted or omitted versions', async t => {
    const dirs = fixture(t);
    const image = '/kcs2/img/title/02.png';
    const versionFile = '/kcs2/version.json';
    seed(dirs.baseDir, [[image, 'title', '?version=6.1.7.0'], ['/foo.png', 'image', '?version=42']]);
    const { item, requests } = await serve(t, (req, res) => res.end('downloaded'));
    const store = new LayeredStore(dirs);
    store.load();

    const { url, urlPath } = item('/foo.png', '?version=42');
    const { results } = await store.syncBatch([
        item(image, '?version=6.1.7.0', { version: '6.1.7.0' }), { url, urlPath }
    ]);
    assert.deepEqual(results.map(result => result.status), ['cached', 'cached']);
    assert.equal(requests.length, 0);

    const result = await store.syncItem(item(versionFile, '?6.3.6.0', { version: '6.3.6.0' }));
    assert.equal(result.status, 'downloaded_200');
    store.saveIndex();
    assert.equal(indexOf(dirs.targetDir)[versionFile].version, '?6.3.6.0');
});

test('stale missing or empty files fall through to the base or are fetched', async t => {
    const dirs = fixture(t);
    const missing = '/kcs2/missing.png';
    const empty = '/kcs2/empty.png';
    const fallback = '/kcs2/fallback.png';
    seed(dirs.baseDir, [[fallback, 'base bytes'], ['/blocked/file.png', 'base bytes']]);
    seed(dirs.targetDir, [[missing, null], [empty, ''], [fallback, null], ['/blocked', 'regular file']]);
    const { item, requests } = await serve(t, (req, res) => res.end('recovered'));
    const store = new LayeredStore(dirs);
    store.load();
    assert.deepEqual(store.resolveEntry(fallback), {
        layer: 'base', meta: indexOf(dirs.baseDir)[fallback], diskPath: path.join(dirs.baseDir, fallback),
        existsOnDisk: true, diskSize: 10
    });
    assert.deepEqual(store.readCachedBuffer(fallback), Buffer.from('base bytes'));
    assert.deepEqual(store.readCachedBuffer('/blocked/file.png'), Buffer.from('base bytes'));
    assert.equal(store.readCachedBuffer(missing), null);
    for (const urlPath of [missing, empty]) {
        assert.equal(store.planItem(item(urlPath)).reason, 'missing');
        assert.equal((await store.syncItem(item(urlPath))).status, 'downloaded_200');
        assert.deepEqual(store.readCachedBuffer(urlPath), Buffer.from('recovered'));
    }
    assert.deepEqual(requests.map(req => req.url), [missing, empty]);
});

test('an empty 200 creates neither an asset nor an index entry', async t => {
    const dirs = fixture(t);
    const { item } = await serve(t, (req, res) => res.end());
    const store = new LayeredStore(dirs);
    store.load();
    const urlPath = '/kcs2/empty.png';
    assert.deepEqual((await store.syncBatch([item(urlPath)])).results, [
        { status: 'empty_body', urlPath, httpStatus: 200 }
    ]);
    assert.equal(fs.existsSync(dirs.targetDir), false);
    store.saveIndex();
    assert.deepEqual(indexOf(dirs.targetDir), {});
    assert.deepEqual(fs.readdirSync(dirs.targetDir), ['cached.json']);
});

test('classifies 404s and 403s without retries and retries transient HTTP responses', async t => {
    const dirs = fixture(t);
    let attempts = 0;
    const { item, requests } = await serve(t, (req, res) => {
        if (req.url === '/retry') {
            attempts++;
            if (attempts <= 2) res.writeHead(attempts === 1 ? 503 : 429).end();
            else res.end('ready');
        } else res.writeHead(req.url === '/forbidden' ? 403 : 404).end();
    });
    const store = new LayeredStore({ ...dirs, retryDelayMs: 1, concurrency: 1 });
    store.load();
    const { results, summary } = await store.syncBatch([
        item('/optional', '', { expected404Reason: 'optional variant' }), item('/missing'),
        item('/forbidden'), item('/retry')
    ]);
    assert.deepEqual(results.slice(0, 3), [
        { status: 'expected_404', urlPath: '/optional', httpStatus: 404, reason: 'optional variant' },
        { status: 'unexpected_404', urlPath: '/missing', httpStatus: 404 },
        { status: 'http_error', urlPath: '/forbidden', httpStatus: 403 }
    ]);
    assert.deepEqual(summary, { expected_404: 1, unexpected_404: 1, http_error: 1, downloaded_200: 1 });
    assert.deepEqual(requests.map(req => req.url), ['/optional', '/missing', '/forbidden', '/retry', '/retry', '/retry']);
});

test('dry-run plans all three outcomes and does not create a target or make requests', async t => {
    const dirs = fixture(t);
    seed(dirs.baseDir, [['/refresh', 'old', '', 'public, no-cache'], ['/known', 'known', '?13']]);
    const before = snapshot(dirs.baseDir);
    const { item, requests } = await serve(t, (req, res) => res.end('unexpected'));
    const store = new LayeredStore({ ...dirs, dryRun: true });
    store.load();
    const { summary } = await store.syncBatch([
        item('/lost'), item('/refresh'), item('/known', '?13', { version: '13' })
    ]);
    assert.deepEqual(summary, { would_fetch: 1, would_revalidate: 1, cached: 1 });
    assert.equal(store.planItem(item('/refresh', '?13')).reason, 'version_mismatch');
    store.saveIndex();
    assert.equal(requests.length, 0);
    assert.equal(fs.existsSync(dirs.targetDir), false);
    assert.deepEqual(snapshot(dirs.baseDir), before);
    assert.doesNotThrow(() => new LayeredStore({ baseDir: dirs.baseDir, dryRun: true }).load());
});

test('follows three redirects and bounds retries for a reset or a timeout', async t => {
    const dirs = fixture(t);
    let resets = 0;
    const { item, requests } = await serve(t, (req, res) => {
        if (req.url === '/reset' && resets++ === 0) req.socket.destroy();
        else if (req.url === '/timeout') return;
        else if (req.url === '/loop') res.writeHead(302, { Location: '/loop' }).end();
        else if (/^\/[123]$/.test(req.url)) res.writeHead(302, { Location: String(Number(req.url.slice(1)) + 1) }).end();
        else res.end('ok');
    });
    const store = new LayeredStore({ ...dirs, timeoutMs: 100, maxRetries: 1, retryDelayMs: 1 });
    store.load();
    assert.equal((await store.syncItem(item('/1'))).status, 'downloaded_200');
    assert.deepEqual(requests.map(req => req.url), ['/1', '/2', '/3', '/4']);
    assert.deepEqual(await store.syncItem(item('/loop')), { status: 'http_error', urlPath: '/loop', httpStatus: 302 });
    assert.equal(requests.filter(req => req.url === '/loop').length, 4);
    assert.equal((await store.syncItem(item('/reset'))).status, 'downloaded_200');
    assert.equal(resets, 2);
    const timeout = await store.syncItem(item('/timeout'));
    assert.equal(timeout.status, 'network_error');
    assert.match(timeout.error, /timed out/i);
    assert.equal(requests.filter(req => req.url === '/timeout').length, 2);
});

test('bounded batch preserves input order and atomically replaces the index once', async t => {
    const dirs = fixture(t);
    const { targetDir } = dirs;
    seed(targetDir, [['/old', 'keep']]);
    const oldIndex = path.join(targetDir, 'cached.json');
    const priorIndex = path.join(dirs.root, 'previous-index');
    fs.linkSync(oldIndex, priorIndex);
    const before = fs.readFileSync(priorIndex);
    let active = 0;
    let peak = 0;
    const { item } = await serve(t, (req, res) => {
        peak = Math.max(peak, ++active);
        setTimeout(() => {
            active--;
            res.end(req.url);
        }, req.url === '/new/0' ? 60 : 15);
    });
    const store = new LayeredStore({ ...dirs, concurrency: 2.9 });
    store.load();
    const items = Array.from({ length: 5 }, (_, index) => item(`/new/${index}`));
    const progress = [];
    const { results, summary } = await store.syncBatch(items, {
        onProgress(result, completed, total) {
            assert.deepEqual(fs.readFileSync(oldIndex), before);
            progress.push([result.status, completed, total]);
        }
    });
    assert.equal(peak, 2);
    assert.deepEqual(summary, { downloaded_200: 5 });
    assert.deepEqual(results.map(result => result.urlPath), items.map(asset => asset.urlPath));
    assert.deepEqual(progress, [1, 2, 3, 4, 5].map(completed => ['downloaded_200', completed, 5]));
    assert.deepEqual(fs.readFileSync(priorIndex), before);
    assert.deepEqual(Object.keys(indexOf(targetDir)).sort(), ['/new/0', '/new/1', '/new/2', '/new/3', '/new/4', '/old']);
    assert.deepEqual(fs.readdirSync(targetDir).sort(), ['cached.json', 'new', 'old']);
    assert.deepEqual(fs.readdirSync(path.join(targetDir, 'new')).sort(), ['0', '1', '2', '3', '4']);
    assert.equal(fs.readFileSync(path.join(targetDir, 'old'), 'utf8'), 'keep');
});

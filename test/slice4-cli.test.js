const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { parseArgs, extractGameVersion, extractServerOrigin, expandSecondaryItems, runCli } = require('../src/sync/cli');
const { auditManifest, formatAuditReport } = require('../src/sync/auditor');
const { getResourcePath } = require('../src/sync/manifest-builder');

const constPath = '/gadget_html5/js/kcs_const.js';
const versionPath = '/kcs2/version.json';
const mainPath = '/kcs2/js/main.js';
const rootPath = '/kcs2/resources';
const gauge = rootPath + '/gauge/00105.json';
const friendly = rootPath + '/friendly_panel/ship_image.json';
const setsubun = rootPath + '/setsubun_panel/ship_image.json';
const wd = getResourcePath(230, 'furniture', 'movable/wd', 'json');
const script = getResourcePath(230, 'furniture', 'scripts', 'json');
const movable = getResourcePath(230, 'furniture', 'movable', 'json');
const picture = getResourcePath(231, 'furniture', 'picture');
const splitStem = movable.slice(0, -5);
const atlas = '/kcs2/img/sample/new_atlas.json';
const card = getResourcePath(1, 'ship', 'card');
const optional = getResourcePath(6388, 'ship', 'character_up_dmg');
const required = getResourcePath(6388, 'ship', 'card');
const oldModified = 'Tue, 01 Sep 2026 00:00:00 GMT';
const newModified = 'Wed, 02 Sep 2026 00:00:00 GMT';
const main = "const ui = new UIImageLoader('sample'); ui.add('new_atlas.json');";
const versions = { sample: '8', resources: { friendly_panel: '12', setsubun_panel: '9', map: { 15: '4' } } };
const graphs = [1, 750].map(id => ({
    api_id: id, api_filename: `test${id}`, api_sortno: id, api_version: ['2'], api_boko_d: [1], api_battle_n: [1]
}));
const start2 = {
    api_mst_shipgraph: graphs,
    api_mst_ship: graphs.map(graph => ({ api_id: graph.api_id, api_name: 'Ship' })),
    api_mst_slotitem: [{ api_id: 589, api_version: '2', api_type: [0, 0, 0, 0, 63] }],
    api_mst_furniture: [{ api_id: 230, api_active_flag: 1, api_version: '5', api_outside_id: 13 }],
    api_mst_mapinfo: [{ api_maparea_id: 1, api_no: 5, api_required_defeat_count: 2 }]
};
const kcsConst = (version, origin) => `VersionInfo . scriptVesion = '${version}'; ConstServerInfo.World_15 = "${origin}/";`;
const run = argv => runCli(argv, { stdout: { write() {} }, stderr: { write() {} } });

function fixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kccp-slice4-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    return { root, baseDir: path.join(root, 'base'), targetDir: path.join(root, 'target') };
}

function seed(dirs, origin, master = start2) {
    const index = {};
    for (const [urlPath, body, version] of [
        [constPath, kcsConst('6.3.6.0', origin), ''],
        [versionPath, JSON.stringify({ ...versions, sample: '6' }), '?6.3.6.0'],
        [mainPath, main, '?version=6.3.6.0'], [card, 'old card', '']
    ]) {
        const file = path.join(dirs.baseDir, urlPath);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, body);
        index[urlPath] = { version, length: Buffer.byteLength(body), lastmodified: oldModified, cache: null };
    }
    fs.writeFileSync(path.join(dirs.baseDir, 'cached.json'), JSON.stringify(index));
    const start2File = path.join(dirs.root, 'start2.json');
    fs.writeFileSync(start2File, JSON.stringify({ api_data: master }));
    return ['--base', dirs.baseDir, '--target', dirs.targetDir, '--gadget', origin, '--start2-file', start2File, '--max-retries', '0'];
}

function snapshot(dir) {
    return fs.readdirSync(dir, { recursive: true }).sort().map(name => {
        const file = path.join(dir, name);
        const stat = fs.statSync(file);
        return [name, stat.mtimeMs, stat.isFile() ? fs.readFileSync(file) : null];
    });
}

async function serve(t, statusFor = () => null) {
    const requests = [];
    const json = {
        [gauge]: { img: 'horizontal_test', vertical: { img: 'vertical_test' } },
        [friendly]: { meta: { image: 'sheet.png' }, frames: { 'frame-only.png': {} } },
        [setsubun]: { ship_a: 'ship/a.png', frames: { ship_b: 'ship/b.png' } },
        [atlas]: { meta: { image: 'new_texture.png' } },
        [movable]: { meta: { image: 'furniture_sheet.png' } },
        [wd]: { meta: { image: 'wd_sheet.png' } },
        [script]: { standard: { hitarea: { state: 'click' } }, click: { data: [[{ popup: { src: '231' } }]] }, load_info: { auto_split_num: 2 } }
    };
    const server = http.createServer((req, res) => {
        const { pathname, search } = new URL(req.url, origin);
        requests.push({ pathname, search, since: req.headers['if-modified-since'] });
        const status = statusFor(pathname);
        if (status) return res.writeHead(status).end();
        if ([constPath, versionPath, mainPath].includes(pathname)) {
            if (req.headers['if-modified-since'] === newModified) return res.writeHead(304).end();
            const body = pathname === constPath ? kcsConst('6.3.8.0', origin) : pathname === versionPath ? JSON.stringify(versions) : main;
            return res.writeHead(200, { 'Last-Modified': newModified }).end(body);
        }
        if (pathname === '/start2.json') return res.end(JSON.stringify({ api_data: start2 }));
        res.end(pathname.endsWith('.json') ? JSON.stringify(json[pathname] || {}) : 'new asset');
    });
    t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    return { origin, requests };
}

test('auditor uses only planItem and caps samples while collecting sorted unique entity IDs', () => {
    const items = Array.from({ length: 18 }, (_, i) => ({ urlPath: `/ship/${i}`, category: 'ship', entityId: i % 2 ? 15 : 2 }));
    items.push({ urlPath: '/old', category: 'slot', entityId: 9 }, { urlPath: '/optional', category: 'ship', expected404Reason: 'optional' },
        { urlPath: '/reval', category: 'core' }, { urlPath: '/ok', category: 'core' });
    const store = {
        mode: 'latest',
        planItem(item) {
            if (item.urlPath === '/ok') return { action: 'cached' };
            if (item.urlPath === '/reval') return { action: 'revalidate' };
            return { action: 'fetch', reason: item.urlPath === '/old' ? 'version_mismatch' : 'missing' };
        }
    };
    const audit = auditManifest(store, items, { includeDetails: true });
    assert.deepEqual(audit.totals, { total: 22, upToDate: 1, needsRevalidate: 1, outdatedVersion: 1, missingRequired: 18, missingOptional: 1 });
    assert.deepEqual(audit.byCategory.ship.missingEntityIds, [2, 15]);
    assert.deepEqual(audit.byCategory.slot.outdatedEntityIds, [9]);
    assert.equal(audit.byCategory.ship.sampleMissing.length, 15);
    assert.deepEqual(audit.byCategory.slot.sampleOutdated, ['/old']);
    assert.equal(audit.details.missingRequired.length, 18);
    assert.equal(audit.details.outdatedVersion.length, 1);
    assert.equal(audit.details.needsRevalidate.length, 1);
    const text = formatAuditReport(audit, { baseVersion: '6.3.6.0', targetVersion: '6.3.8.0', warnings: ['sample warning'] });
    assert.match(text, /latest.*6\.3\.6\.0 -> 6\.3\.8\.0/);
    assert.match(text, /ship.+2,15/);
    assert.match(text, /sample warning/);
});

test('latest audit, dry-run, sync, repeat sync, and post-sync audit share a read-only base', async t => {
    const dirs = fixture(t);
    const { origin, requests } = await serve(t);
    const args = [...seed(dirs, origin), '--categories', 'core,ui,panels,map,ship,slot,plane,furniture'];
    const before = snapshot(dirs.baseDir);
    const audit = await run(args);
    assert.equal(audit.exitCode, 0, audit.error);
    assert.equal(audit.baseVersion, '6.3.6.0');
    assert.equal(audit.targetVersion, '6.3.8.0');
    assert.ok(audit.audit.byCategory.ship.missingEntityIds.includes(750));
    assert.deepEqual(audit.audit.byCategory.ship.outdatedEntityIds, [1]);
    assert.deepEqual(requests.splice(0).map(req => [req.pathname, req.search]), [[constPath, ''], [versionPath, '?6.3.8.0']]);
    assert.equal(fs.existsSync(dirs.targetDir), false);

    const dry = await run([...args, '--mode', 'dry-run']);
    assert.equal(dry.exitCode, 0, dry.error);
    assert.ok(dry.summary.would_fetch > 0);
    assert.equal(dry.summary.would_revalidate, 3);
    assert.equal(fs.existsSync(dirs.targetDir), false);
    assert.deepEqual(requests.splice(0).map(req => req.pathname), [constPath, versionPath]);

    const options = [...args, '--mode', 'sync'];
    const sync = await run(options);
    assert.equal(sync.exitCode, 0, sync.error);
    assert.equal(sync.countsByCategory.core, 3);
    assert.ok(sync.summary.downloaded_200 > 3);
    const firstCalls = requests.splice(0);
    assert.equal(firstCalls[0].pathname, constPath);
    for (const [pathname, search] of [[constPath, ''], [versionPath, '?6.3.8.0'], [mainPath, '?version=6.3.8.0']]) {
        assert.deepEqual(firstCalls.filter(req => req.pathname === pathname).map(req => req.search), [search]);
    }
    for (const [pathname, search] of [
        [rootPath + '/friendly_panel/sheet.png', '?version=12'], [rootPath + '/setsubun_panel/ship/b.png', '?version=9'],
        [rootPath + '/gauge/horizontal_test_light.png', ''], [rootPath + '/gauge/vertical_test_light.png', ''],
        ['/kcs2/img/sample/new_texture.png', '?version=8'], [picture, '?version=5'],
        [rootPath + '/furniture/movable/furniture_sheet.png', '?version=5'], [rootPath + '/furniture/movable/wd/wd_sheet.png', '?version=5'],
        [splitStem + '_1.json', '?version=5'], [splitStem + '_1.png', '?version=5'],
        [splitStem + '_2.json', '?version=5'], [splitStem + '_2.png', '?version=5']
    ]) {
        assert.ok(fs.existsSync(path.join(dirs.targetDir, pathname)), pathname);
        assert.deepEqual(firstCalls.filter(req => req.pathname === pathname).map(req => req.search), [search], pathname);
    }
    assert.ok(firstCalls.some(req => req.pathname === rootPath + '/plane/r063.png'));
    assert.ok(!firstCalls.some(req => req.pathname.endsWith('/frame-only.png')));
    assert.deepEqual(snapshot(dirs.baseDir), before);

    const repeat = await run(options);
    assert.equal(repeat.exitCode, 0, repeat.error);
    assert.equal(repeat.summary.downloaded_200 || 0, 0);
    assert.equal(repeat.summary.not_modified_304, 3);
    assert.deepEqual(requests.splice(0).map(req => req.pathname).sort(), [constPath, mainPath, versionPath].sort());
    const post = await run([...args, '--offline']);
    assert.equal(post.exitCode, 0, post.error);
    assert.equal(post.audit.totals.missingRequired, 0);
    assert.equal(post.audit.totals.outdatedVersion, 0);
    assert.equal(requests.length, 0);
    assert.deepEqual(snapshot(dirs.baseDir), before);
});

test('pin-base fills the target using only cached core files and can fetch start2 in memory', async t => {
    const dirs = fixture(t);
    const { origin, requests } = await serve(t);
    const local = seed(dirs, origin);
    const args = [...local.slice(0, 6), '--start2-url', origin + '/start2.json', '--mode', 'sync', '--pin-base',
        '--categories', 'core,ship', '--ship-ids', '750', '--max-retries', '0'];
    const before = snapshot(dirs.baseDir);
    const result = await run(args);
    assert.equal(result.exitCode, 0, result.error);
    assert.equal(result.targetVersion, '6.3.6.0');
    assert.equal(result.summary.cached, 3);
    assert.ok(result.summary.downloaded_200 > 0);
    assert.equal(requests[0].pathname, '/start2.json');
    assert.ok(requests.some(req => req.pathname.includes('/0750_')));
    assert.ok(!requests.some(req => [constPath, versionPath, mainPath].includes(req.pathname)));
    assert.deepEqual(snapshot(dirs.baseDir), before);
});

test('pin-base sync fills a missing core file at the pinned version', async t => {
    const dirs = fixture(t);
    const { origin, requests } = await serve(t);
    const args = seed(dirs, origin);
    fs.unlinkSync(path.join(dirs.baseDir, mainPath));
    const before = snapshot(dirs.baseDir);
    const result = await run([...args, '--mode', 'sync', '--pin-base', '--categories', 'core']);
    assert.equal(result.exitCode, 0, result.error);
    assert.deepEqual(result.summary, { cached: 2, downloaded_200: 1 });
    assert.deepEqual(requests, [{ pathname: mainPath, search: '?version=6.3.6.0', since: undefined }]);
    assert.ok(fs.existsSync(path.join(dirs.targetDir, mainPath)));
    assert.deepEqual(snapshot(dirs.baseDir), before);
});

test('optional 404 succeeds while an unexpected 404 or 500 makes sync fail', async t => {
    const dirs = fixture(t);
    let requiredStatus;
    const { origin } = await serve(t, pathname => pathname === optional ? 404 : pathname === required ? requiredStatus : null);
    const args = [...seed(dirs, origin, { api_mst_shipgraph: [{ api_id: 6388, api_version: ['1'] }] }),
        '--mode', 'sync', '--pin-base', '--categories', 'ship'];
    for (const [status, exitCode, key] of [[404, 1, 'unexpected_404'], [500, 1, 'http_error'], [null, 0, 'downloaded_200']]) {
        requiredStatus = status;
        const result = await run(args);
        assert.equal(result.exitCode, exitCode, result.error);
        assert.equal(result.summary[key], 1);
        assert.equal(result.summary.expected_404, 1);
    }
});

test('rejects protected target and report paths before network or writes', async t => {
    const dirs = fixture(t);
    const envProtect = path.join(dirs.root, 'env-protected');
    const protect = path.join(dirs.root, 'protected');
    const prevProtect = process.env.KCCP_PROTECT_DIRS;
    process.env.KCCP_PROTECT_DIRS = envProtect;
    t.after(() => {
        if (prevProtect === undefined) delete process.env.KCCP_PROTECT_DIRS;
        else process.env.KCCP_PROTECT_DIRS = prevProtect;
    });
    for (const dir of [envProtect, dirs.baseDir, protect]) {
        for (const [flag, location] of [['--target', path.join(dir, 'child')], ['--report-json', path.join(dir, 'child', 'report.json')]]) {
            const result = await run(['--base', dirs.baseDir, '--protect-dir', protect, flag, location]);
            assert.equal(result.exitCode, 2);
            assert.match(result.error, /protected/i);
        }
    }
    assert.deepEqual(fs.readdirSync(dirs.root), []);
});

test('validates args and honors offline bootstrap and explicitly requested reports', async t => {
    assert.equal(parseArgs([]).cliMode, 'audit');
    assert.equal(parseArgs([]).mode, 'latest');
    assert.equal(extractGameVersion("VersionInfo . scriptVesion = '6.3.8.0';"), '6.3.8.0');
    assert.equal(extractServerOrigin('ConstServerInfo.World_12 = "https://mock.test/a";'), 'https://mock.test');
    for (const args of [
        ['--pin-base', '--latest'], ['--categories', 'bogus'], ['--mode', 'sync'], ['--unknown'],
        ['--concurrency', '0'], ['--ship-ids', '1,dog'], ['--server', 'not an origin']
    ]) assert.equal((await run(args)).exitCode, 2, args.join(' '));
    assert.equal((await run(['-h'])).exitCode, 0);

    const dirs = fixture(t);
    const { origin, requests } = await serve(t, route => [constPath, versionPath].includes(route) ? 500 : null);
    const args = seed(dirs, origin);
    const failedRemote = await run([...args.slice(0, 6), '--start2-url', origin + constPath, '--pin-base', '--max-retries', '0']);
    assert.equal(failedRemote.exitCode, 1);
    assert.match(failedRemote.error, /start2/i);
    requests.length = 0;
    const fallback = await run(args);
    assert.equal(fallback.targetVersion, '6.3.6.0');
    assert.ok(fallback.warnings.some(w => w.includes('kcs_const.js')));
    assert.deepEqual(requests.splice(0).map(req => req.pathname), [constPath]);
    const reportPath = path.join(dirs.root, 'report', 'audit.json');
    const report = await run([...args, '--offline', '--report-json', reportPath]);
    assert.equal(report.exitCode, 0, report.error);
    assert.equal(JSON.parse(fs.readFileSync(reportPath, 'utf8')).audit.totals.total, report.audit.totals.total);
    assert.equal(requests.length, 0);
    assert.equal(fs.existsSync(dirs.targetDir), false);
});

test('secondary expansion deduplicates UI paths and uses the atlas sheet instead of its frame keys', () => {
    const item = { category: 'ui', urlPath: atlas, version: '?version=8', expected404Reason: null };
    const existing = { category: 'ui', urlPath: '/kcs2/img/sample/new_texture.png', version: '?version=8' };
    const store = { readCachedBuffer: () => Buffer.from('{"meta":{"image":"new_texture.png"},"frames":{"frame.png":{}}}') };
    const serverOrigin = 'http://localhost';
    assert.deepEqual(expandSecondaryItems(store, [item, existing], { serverOrigin }), []);
    assert.deepEqual(expandSecondaryItems(store, [item], { serverOrigin }).map(child => child.url),
        ['http://localhost/kcs2/img/sample/new_texture.png?version=8']);
});

test('a single movable part uses its normal files without generating split paths', () => {
    const item = { category: 'furniture', urlPath: script, entityId: 230, version: '?version=5' };
    const store = { readCachedBuffer: () => Buffer.from('{"load_info":{"auto_split_num":1}}') };
    assert.deepEqual(expandSecondaryItems(store, [item], { serverOrigin: 'http://localhost' }), []);
});

test('latest audit refreshes version.json when the target has only the newer gadget constant', async t => {
    const dirs = fixture(t);
    const { origin, requests } = await serve(t);
    const args = seed(dirs, origin);
    const targetConst = path.join(dirs.targetDir, constPath);
    fs.mkdirSync(path.dirname(targetConst), { recursive: true });
    fs.writeFileSync(targetConst, kcsConst('6.3.8.0', origin));

    const result = await run([...args, '--categories', 'core']);
    assert.equal(result.exitCode, 0, result.error);
    assert.equal(result.baseVersion, '6.3.6.0');
    assert.equal(result.targetVersion, '6.3.8.0');
    assert.deepEqual(requests.map(({ pathname, search }) => [pathname, search]), [[constPath, ''], [versionPath, '?6.3.8.0']]);
    assert.deepEqual(fs.readdirSync(dirs.targetDir), ['gadget_html5']);
});

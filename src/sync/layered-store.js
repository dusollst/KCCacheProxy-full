const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { URL } = require('url');
const { randomBytes } = require('crypto');

const INVALIDATED_PATHS = ['/kcs2/version.json', '/kcs2/js/main.js'];
const BLACKLISTED_PREFIXES = ['/gadget_html5/', '/kcscontents/information/index.html', '/kcscontents/news/'];
const REDIRECTS = [301, 302, 303, 307, 308];
const TRANSIENT_ERRORS = ['ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN'];

function envProtectedDirs() {
    return (process.env.KCCP_PROTECT_DIRS || '').split(path.delimiter).map(dir => dir.trim()).filter(Boolean);
}

class ProtectedPathError extends Error {
    constructor(target, protectedDir) {
        super(`Target directory ${target} is inside protected directory ${protectedDir}`);
        this.name = 'ProtectedPathError';
        this.code = 'PROTECTED_TARGET_DIR';
        this.exitCode = 2;
    }
}

function realPathWithMissingParts(dir) {
    try {
        return fs.realpathSync(dir);
    } catch (err) {
        const parent = path.dirname(dir);
        if (err.code !== 'ENOENT' || parent === dir) throw err;
        return path.join(realPathWithMissingParts(parent), path.basename(dir));
    }
}

function assertSafeTargetDir(targetDir, { baseDir, protectDirs = [] } = {}) {
    const normalize = dir => {
        const canonical = realPathWithMissingParts(path.resolve(dir));
        return process.platform === 'win32' ? canonical.toLowerCase() : canonical;
    };
    const target = normalize(targetDir);
    const protectedDirs = [...envProtectedDirs(), ...protectDirs];
    if (baseDir != null) protectedDirs.push(baseDir);
    for (const dir of protectedDirs) {
        const relative = path.relative(normalize(dir), target);
        if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`)) {
            throw new ProtectedPathError(targetDir, dir);
        }
    }
}

function normalizePathname(pathname) {
    const absolute = '/' + pathname.replace(/\\/g, '/').replace(/^\/+/, '');
    if (absolute.split('/').includes('..')) throw new Error(`Cache path contains traversal: ${pathname}`);
    return path.posix.normalize(absolute);
}

// Store the URL search string: '', '?6.3.6.0', or '?version=13'.
function itemVersion({ url, version = '' }) {
    if (version && version.startsWith('?')) return version;
    if (url) {
        const search = new URL(url).search;
        if (search) return search;
    }
    return version ? `?version=${version}` : '';
}

function isAlwaysRevalidate(pathname, meta, version) {
    return INVALIDATED_PATHS.includes(pathname) || BLACKLISTED_PREFIXES.some(prefix => pathname.startsWith(prefix))
        || (version === '' && meta?.cache?.includes('no-cache'));
}

function loadIndex(dir) {
    if (!dir) return {};
    try {
        return JSON.parse(fs.readFileSync(path.join(dir, 'cached.json'), 'utf8'));
    } catch (err) {
        if (err.code !== 'ENOENT') throw err;
        return {};
    }
}

function writeAtomic(file, data, protection) {
    const parent = path.dirname(file);
    assertSafeTargetDir(parent, protection);
    fs.mkdirSync(parent, { recursive: true });
    const temp = `${file}.tmp.${process.pid}.${randomBytes(8).toString('hex')}`;
    try {
        fs.writeFileSync(temp, data);
        fs.renameSync(temp, file);
    } catch (err) {
        fs.rmSync(temp, { force: true });
        throw err;
    }
}

function requestOnce(url, headers, timeoutMs) {
    let timer;
    return new Promise((resolve, reject) => {
        const transport = url.protocol === 'http:' ? http : https;
        const req = transport.get(url, { headers }, res => {
            const response = { status: res.statusCode, headers: res.headers };
            res.on('error', reject);
            if (response.status !== 200) {
                res.destroy();
                return resolve(response);
            }
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('end', () => resolve({ ...response, buffer: Buffer.concat(chunks) }));
        });
        req.on('error', reject);
        timer = setTimeout(() => {
            req.destroy(Object.assign(new Error(`Request timed out after ${timeoutMs} ms`), { code: 'ETIMEDOUT' }));
        }, timeoutMs);
    }).finally(() => clearTimeout(timer));
}

async function requestWithRedirects(url, headers, timeoutMs) {
    let next = new URL(url);
    for (let hops = 0; ; hops++) {
        const response = await requestOnce(next, headers, timeoutMs);
        if (hops === 3 || !REDIRECTS.includes(response.status) || !response.headers.location) return response;
        next = new URL(response.headers.location, next);
    }
}

class LayeredStore {
    constructor({ baseDir = null, targetDir, protectDirs = [], mode = 'latest', concurrency = 6,
        timeoutMs = 30000, maxRetries = 2, retryDelayMs = 250, dryRun = false, userAgent = 'Mozilla/5.0' }) {
        if (mode !== 'latest' && mode !== 'pin-base') throw new Error(`Invalid cache mode: ${mode}`);
        this.protection = { baseDir: baseDir == null ? null : path.resolve(baseDir), protectDirs: protectDirs.map(dir => path.resolve(dir)) };
        if (!dryRun || targetDir != null) assertSafeTargetDir(targetDir, this.protection);
        this.targetDir = targetDir == null ? null : path.resolve(targetDir);
        this.mode = mode;
        this.concurrency = concurrency;
        this.timeoutMs = timeoutMs;
        this.maxRetries = maxRetries;
        this.retryDelayMs = retryDelayMs;
        this.dryRun = dryRun;
        this.userAgent = userAgent;
        this.baseIndex = {};
        this.targetIndex = {};
        this.targetDirty = false;
    }

    load() {
        this.baseIndex = loadIndex(this.protection.baseDir);
        this.targetIndex = loadIndex(this.targetDir);
        this.targetDirty = false;
    }

    resolveEntry(pathname) {
        const key = normalizePathname(pathname);
        const layers = [['target', this.targetDir, this.targetIndex], ['base', this.protection.baseDir, this.baseIndex]];
        for (const [layer, dir, index] of layers) {
            if (!dir) continue;
            const diskPath = path.join(dir, key.slice(1));
            try {
                const stat = fs.statSync(diskPath, { throwIfNoEntry: false });
                if (!stat?.isFile() || stat.size <= 0) continue;
                return { layer, meta: index[key] ?? null, diskPath, existsOnDisk: true, diskSize: stat.size };
            } catch (err) {
                if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') throw err;
            }
        }
        return { layer: null, meta: null, diskPath: null, existsOnDisk: false, diskSize: 0 };
    }

    readCachedBuffer(pathname) {
        const { diskPath } = this.resolveEntry(pathname);
        return diskPath ? fs.readFileSync(diskPath) : null;
    }

    planItem(item) {
        const urlPath = normalizePathname(item.urlPath);
        const version = itemVersion(item);
        const { layer, meta, existsOnDisk } = this.resolveEntry(urlPath);
        const revalidate = existsOnDisk && isAlwaysRevalidate(urlPath, meta, version);
        if (revalidate && this.mode === 'latest') {
            return { action: 'revalidate', layer, meta, ifModifiedSince: meta?.lastmodified || null };
        }
        if (existsOnDisk && (revalidate || meta?.version === version)) return { action: 'cached', layer, meta };
        const plan = { action: 'fetch', reason: existsOnDisk ? 'version_mismatch' : 'missing', layer, meta };
        if (this.mode === 'latest') plan.ifModifiedSince = null;
        return plan;
    }

    async fetch(url, headers) {
        for (let attempt = 0; ; attempt++) {
            const lastAttempt = attempt >= this.maxRetries;
            try {
                const response = await requestWithRedirects(url, headers, this.timeoutMs);
                const { status } = response;
                if (lastAttempt || (status !== 429 && (status < 500 || status >= 600))) return response;
            } catch (err) {
                const transient = TRANSIENT_ERRORS.includes(err.code) || /socket hang up|timeout|timed out/i.test(err.message);
                if (lastAttempt || !transient) throw err;
            }
            await new Promise(resolve => setTimeout(resolve, this.retryDelayMs * 2 ** attempt));
        }
    }

    async syncItem(item) {
        const urlPath = normalizePathname(item.urlPath);
        const { action, ...plan } = this.planItem(item);
        if (action === 'cached' || this.dryRun) {
            return { status: action === 'cached' ? action : `would_${action}`, urlPath, ...plan };
        }
        const headers = { 'User-Agent': this.userAgent };
        if (plan.ifModifiedSince) headers['If-Modified-Since'] = plan.ifModifiedSince;
        let response;
        try {
            response = await this.fetch(item.url, headers);
        } catch (err) {
            return { status: 'network_error', urlPath, error: err.message };
        }
        const { status: httpStatus, headers: received, buffer } = response;
        if (httpStatus === 304) return { status: 'not_modified_304', urlPath, layer: plan.layer, bytes: 0 };
        if (httpStatus === 404 && item.expected404Reason) {
            return { status: 'expected_404', urlPath, httpStatus, reason: item.expected404Reason };
        }
        if (httpStatus === 404) return { status: 'unexpected_404', urlPath, httpStatus };
        if (httpStatus !== 200) return { status: 'http_error', urlPath, httpStatus };
        if (buffer.length === 0) return { status: 'empty_body', urlPath, httpStatus };
        writeAtomic(path.join(this.targetDir, urlPath.slice(1)), buffer, this.protection);
        this.targetIndex[urlPath] = {
            version: itemVersion(item), lastmodified: received['last-modified'] || null,
            length: buffer.length, cache: received['cache-control'] || null
        };
        this.targetDirty = true;
        return { status: 'downloaded_200', urlPath, bytes: buffer.length, buffer: item.returnBuffer ? buffer : undefined };
    }

    saveIndex() {
        if (this.dryRun) return;
        writeAtomic(path.join(this.targetDir, 'cached.json'), JSON.stringify(this.targetIndex), this.protection);
        this.targetDirty = false;
    }

    async syncBatch(items, { onProgress } = {}) {
        const results = new Array(items.length);
        const summary = {};
        let next = 0;
        let completed = 0;
        const worker = async () => {
            while (next < items.length) {
                const index = next++;
                const result = await this.syncItem(items[index]);
                results[index] = result;
                summary[result.status] = (summary[result.status] || 0) + 1;
                completed++;
                await onProgress?.(result, completed, items.length);
            }
        };
        const count = Math.min(items.length, Math.max(1, Math.floor(this.concurrency)));
        const workers = await Promise.allSettled(Array.from({ length: count }, worker));
        if (!this.dryRun && this.targetDirty) this.saveIndex();
        const failed = workers.find(result => result.status === 'rejected');
        if (failed) throw failed.reason;
        return { results, summary };
    }
}

module.exports = { LayeredStore, ProtectedPathError, assertSafeTargetDir };

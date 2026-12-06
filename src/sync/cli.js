const fs = require('fs');
const path = require('path');
const { randomBytes, createHash } = require('crypto');
const { parseArgs: parseNodeArgs } = require('util');
const { LayeredStore, assertSafeTargetDir } = require('./layered-store');
const { extractRulesFromMainJs } = require('./mainjs-extract');
const { buildManifest, CATEGORIES, normalizeStart2 } = require('./manifest-builder');
const { auditManifest, formatAuditReport, expandSecondaryItems, validateMapChains } = require('./auditor');

const defaultBaseDir = () => process.env.KCCP_BASE_DIR || path.resolve('cache');
const SERVER = 'https://w15p.kancolle-server.com';
const GADGET = 'https://w00g.kancolle-server.com';
const START2 = 'https://raw.githubusercontent.com/Tibowl/api_start2/master/start2.json';
const CONST_PATH = '/gadget_html5/js/kcs_const.js';
const VERSION_PATH = '/kcs2/version.json';
const MAIN_PATH = '/kcs2/js/main.js';
const READABLE = new Set(['cached', 'downloaded_200', 'not_modified_304']);
const ERRORS = ['unexpected_404', 'http_error', 'network_error', 'empty_body'];
const USAGE = [
    'Usage: node src/sync/cli.js [options]',
    '  --mode audit|dry-run|sync   Default audit',
    '  --pin-base | --latest      Default latest',
    '  --base <dir>               Read-only base cache (default: $KCCP_BASE_DIR or ./cache)',
    '  --target <dir>             Writable delta cache directory (required for sync)',
    '  --protect-dir <dir>        Extra protected directory (repeatable; also reads $KCCP_PROTECT_DIRS)',
    '  --server <origin> --gadget <origin> --start2-file <path> | --start2-url <url>',
    '  --categories <csv> --ship-ids <csv> --equip-ids <csv> --furniture-ids <csv>',
    '  --include-friend-voices --include-abyssal-d',
    '  --include-events --event-catalog <path> --include-historical-cg',
    '  --offline                  Use cached core and a local --start2-file',
    '  --concurrency <n> --timeout-ms <n> --max-retries <n>',
    '  --report-json <path> --help | -h'
].join('\n');

const flagOptions = (names, type) => Object.fromEntries(names.split(' ').map(name => [name, { type }]));
const FLAGS = {
    ...flagOptions('mode base target server gadget start2-file start2-url categories ship-ids equip-ids furniture-ids event-catalog concurrency timeout-ms max-retries report-json', 'string'),
    ...flagOptions('pin-base latest include-friend-voices include-abyssal-d include-events include-historical-cg offline', 'boolean'),
    'protect-dir': { type: 'string', multiple: true },
    help: { type: 'boolean', short: 'h' }
};
const usageError = message => Object.assign(new Error(message), { exitCode: 2 });

function httpUrl(value, flag) {
    let url;
    try { url = new URL(value); } catch { /* Report the relevant flag below. */ }
    if (!['http:', 'https:'].includes(url?.protocol)) throw usageError(`${flag} requires an HTTP(S) URL`);
    return url;
}

function parseArgs(argv) {
    let args;
    try { args = parseNodeArgs({ args: argv, options: FLAGS }).values; }
    catch (err) { throw usageError(err.message); }
    const cliMode = args.mode ?? 'audit';
    if (!['audit', 'dry-run', 'sync'].includes(cliMode)) throw usageError(`Invalid --mode ${cliMode}`);
    if (args['pin-base'] && args.latest) throw usageError('--pin-base and --latest are mutually exclusive');
    if (cliMode === 'sync' && !args.target && !args.help) throw usageError('--target is required for sync');
    for (const name of Object.keys(args)) {
        if (args[name] === '' || (Array.isArray(args[name]) && args[name].includes(''))) {
            throw usageError(`--${name} requires a non-empty value`);
        }
    }
    const csv = name => args[name]?.split(',').map(value => value.trim());
    const integer = (value, name, min) => {
        const number = Number(value);
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < min) {
            throw usageError(`--${name} requires integers >= ${min}`);
        }
        return number;
    };
    const ids = name => csv(name)?.map(value => integer(value, name, 1));
    const categories = csv('categories');
    for (const category of categories || []) {
        if (!CATEGORIES.includes(category)) throw usageError(`Unknown category ${JSON.stringify(category)}`);
    }
    const options = {
        cliMode, mode: args['pin-base'] ? 'pin-base' : 'latest', help: !!args.help,
        baseDir: args.base ?? defaultBaseDir(), targetDir: args.target, protectDirs: args['protect-dir'] || [],
        serverOrigin: args.server && httpUrl(args.server, '--server').origin,
        gadgetOrigin: httpUrl(args.gadget ?? GADGET, '--gadget').origin,
        start2File: args['start2-file'], start2Url: httpUrl(args['start2-url'] ?? START2, '--start2-url').href,
        categories, shipIds: ids('ship-ids'), equipIds: ids('equip-ids'), furnitureIds: ids('furniture-ids'),
        includeFriendVoices: !!args['include-friend-voices'], includeAbyssalArmorBreakD: !!args['include-abyssal-d'],
        includeEvents: !!args['include-events'], includeHistoricalCg: !!args['include-historical-cg'],
        eventCatalogPath: args['event-catalog'] && path.resolve(args['event-catalog']),
        offline: !!args.offline, reportJson: args['report-json'] && path.resolve(args['report-json']),
        concurrency: integer(args.concurrency ?? '6', 'concurrency', 1),
        timeoutMs: integer(args['timeout-ms'] ?? '30000', 'timeout-ms', 1),
        maxRetries: integer(args['max-retries'] ?? '2', 'max-retries', 0)
    };
    if (options.targetDir) assertSafeTargetDir(options.targetDir, options);
    if (options.reportJson) assertSafeTargetDir(path.dirname(options.reportJson), options);
    return options;
}

function extractGameVersion(text) {
    return text.match(/\bVersionInfo\s*\.\s*scriptVesion\s*=\s*(['"])(\d+(?:\.\d+)+)\1/)?.[2] ?? null;
}

function extractServerOrigin(text, worldId = 15) {
    const matches = [...text.matchAll(/\bConstServerInfo\s*\.\s*World_(\d+)\s*=\s*(['"])([^'"]+)\2/g)];
    for (const match of [matches.find(([, id]) => Number(id) === worldId), ...matches]) {
        if (!match) continue;
        try { return httpUrl(match[3], 'World URL').origin; } catch { /* Try the next world. */ }
    }
    return SERVER;
}

const readText = (store, urlPath) => store.readCachedBuffer(urlPath)?.toString('utf8') || '';
const parseJson = text => JSON.parse(text.trimStart().replace(/^svdata=/, ''));

async function fetchText(store, url) {
    const response = await store.fetch(url, { 'User-Agent': store.userAgent });
    if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
    if (!response.buffer.length) throw new Error('Empty response');
    return response.buffer.toString('utf8');
}

async function recover(label, read, fallback, warnings) {
    try { return await read(); }
    catch (err) {
        warnings.push(`${label} (${err.message}); using cached data when available`);
        return fallback;
    }
}

async function loadStart2(store, options) {
    try {
        if (options.offline && !options.start2File) throw new Error('--offline requires --start2-file');
        const data = parseJson(options.start2File ? fs.readFileSync(options.start2File, 'utf8') : await fetchText(store, options.start2Url));
        const masters = normalizeStart2(data);
        if (!Object.entries(masters).some(([name, rows]) => name.startsWith('api_mst_') && Array.isArray(rows))) {
            throw new Error('No master-data tables');
        }
        return data;
    } catch (err) {
        throw new Error(`Could not load start2 (${err.message})`);
    }
}

async function bootstrap(store, options, warnings) {
    const base = new LayeredStore({ baseDir: options.baseDir, dryRun: true });
    const baseVersion = extractGameVersion(readText(base, CONST_PATH));
    const read = file => (options.mode === 'pin-base' && readText(base, file)) || readText(store, file);
    const localConst = read(CONST_PATH);
    const localVersion = extractGameVersion(localConst);
    const localVersionsText = read(VERSION_PATH);
    const localVersions = await recover('Cached version.json', () => localVersionsText ? parseJson(localVersionsText) : {}, {}, warnings);
    const canRefresh = options.mode === 'latest' && !options.offline;
    const core = (serverOrigin, gameVersion) => buildManifest({ ...options, serverOrigin, gameVersion, categories: ['core'] }).items;
    const results = [];
    let constText = localConst;
    const constItem = core(options.serverOrigin || extractServerOrigin(localConst), localVersion)[0];
    if (canRefresh && store.dryRun) {
        constText = await recover('Live kcs_const.js', () => fetchText(store, constItem.url), localConst, warnings);
    } else if (canRefresh) {
        results.push(await store.syncItem(constItem));
        constText = read(CONST_PATH);
    }
    const version = extractGameVersion(constText);
    if (!version) warnings.push('Could not read game version from kcs_const.js');
    const targetVersion = version || localVersion || baseVersion;
    const serverOrigin = options.serverOrigin || extractServerOrigin(version ? constText : localConst);
    const [, versionItem, mainItem] = core(serverOrigin, targetVersion);
    let versions = localVersions;
    if (canRefresh && !store.dryRun) {
        const batch = await store.syncBatch([versionItem, mainItem]);
        results.push(...batch.results);
        versions = await recover('Synced version.json', () => parseJson(read(VERSION_PATH)), localVersions, warnings);
    } else if (canRefresh) {
        const cachedQuery = store.resolveEntry(VERSION_PATH).meta?.version;
        if (targetVersion !== localVersion || !localVersionsText || (cachedQuery != null && cachedQuery !== versionItem.version)) {
            versions = await recover('Live version.json', async () => parseJson(await fetchText(store, versionItem.url)), localVersions, warnings);
        }
    }
    return { baseVersion, targetVersion, serverOrigin, versions, mainText: read(MAIN_PATH), results };
}

function loadEventCatalog(catalogPath) {
    if (!catalogPath) return undefined;
    try {
        const parsed = JSON.parse(fs.readFileSync(catalogPath, 'utf8').replace(/^\uFEFF/, ''));
        if (!parsed || typeof parsed !== 'object' || (parsed.event != null && typeof parsed.event !== 'object')) {
            throw new Error('Expected JSON object with event/historicalCg fields');
        }
        return parsed;
    } catch (err) {
        throw usageError(`Invalid --event-catalog (${err.message})`);
    }
}

async function syncManifest(store, items, boot, { includeReceipts = false } = {}) {
    const syncedCore = new Set(boot.results.map(r => r.urlPath));
    const primary = items.filter(item => !syncedCore.has(item.urlPath));
    const result = await store.syncBatch(primary);
    const readable = primary.filter((_, index) => READABLE.has(result.results[index].status));
    const primaryPaths = new Set(items.map(item => item.urlPath));
    const secondary = expandSecondaryItems(store, readable, boot).filter(item => !primaryPaths.has(item.urlPath));
    const extra = secondary.length ? (await store.syncBatch(secondary)).results : [];
    const allResults = [...boot.results, ...result.results, ...extra];
    const summary = {};
    for (const { status } of allResults) summary[status] = (summary[status] || 0) + 1;
    const receipts = includeReceipts ? allResults.filter(r => r.status !== 'cached').map(r => {
        if (r.status !== 'downloaded_200') return r;
        const buf = store.readCachedBuffer(r.urlPath);
        return { status: r.status, urlPath: r.urlPath, bytes: r.bytes, sha256: buf ? createHash('sha256').update(buf).digest('hex') : null };
    }) : undefined;
    return { summary, secondary, receipts };
}

function writeReport(options, result) {
    const file = options.reportJson;
    const parent = path.dirname(file);
    assertSafeTargetDir(parent, options);
    fs.mkdirSync(parent, { recursive: true });
    const temp = `${file}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`;
    try {
        fs.writeFileSync(temp, JSON.stringify(result, null, 2) + '\n');
        fs.renameSync(temp, file);
    } finally {
        fs.rmSync(temp, { force: true });
    }
}

async function runCli(argv = process.argv.slice(2), { stdout = process.stdout, stderr = process.stderr } = {}) {
    try {
        const options = parseArgs(argv);
        if (options.help) {
            stdout.write(USAGE + '\n');
            return { exitCode: 0 };
        }
        const syncing = options.cliMode === 'sync';
        const store = new LayeredStore({ ...options, dryRun: !syncing });
        store.load();
        const start2 = await loadStart2(store, options);
        const warnings = [];
        const boot = await bootstrap(store, options, warnings);
        const { baseVersion, targetVersion, serverOrigin, versions } = boot;
        const rules = extractRulesFromMainJs(boot.mainText);
        warnings.push(...rules.warnings);
        const eventCatalog = loadEventCatalog(options.eventCatalogPath);
        const { items, countsByCategory } = buildManifest({ ...options, start2, rules, serverOrigin, versions, gameVersion: targetVersion, eventCatalog });
        const { summary, secondary, receipts } = syncing ? await syncManifest(store, items, boot, { includeReceipts: !!options.reportJson })
            : { summary: {}, secondary: expandSecondaryItems(store, items, boot), receipts: undefined };
        const allItems = [...items, ...secondary];
        const audit = auditManifest(store, allItems, { includeDetails: !!options.reportJson });
        const chainValidation = syncing ? validateMapChains(store, allItems, { requireFull: options.includeEvents }) : undefined;
        if (options.cliMode === 'dry-run') {
            const { upToDate, needsRevalidate, outdatedVersion, missingRequired, missingOptional } = audit.totals;
            Object.assign(summary, { cached: upToDate, would_revalidate: needsRevalidate, would_fetch: outdatedVersion + missingRequired + missingOptional });
        }
        const exitCode = syncing && (ERRORS.some(status => summary[status]) || (chainValidation && !chainValidation.ok)) ? 1 : 0;
        const result = {
            exitCode, baseVersion, targetVersion, warnings, countsByCategory, summary, audit,
            ...(chainValidation && { chainValidation }),
            ...(receipts && { receipts })
        };
        if (options.reportJson) writeReport(options, result);
        stdout.write(formatAuditReport(audit, result) + '\n');
        if (options.cliMode !== 'audit') stdout.write(`${options.cliMode} ${JSON.stringify(summary)}\n`);
        return result;
    } catch (err) {
        stderr.write(`kccp-sync: ${err.message}\n`);
        return { exitCode: err.exitCode === 2 ? 2 : 1, error: err.message };
    }
}

if (require.main === module) runCli().then(({ exitCode }) => { process.exitCode = exitCode; });
module.exports = { parseArgs, extractGameVersion, extractServerOrigin, expandSecondaryItems, runCli };

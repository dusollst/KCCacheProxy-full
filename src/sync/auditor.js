const { posix } = require('path');
const { getResourcePath } = require('./manifest-builder');

const SAMPLE_LIMIT = 15;
const ENTITY_CATEGORIES = new Set(['ship', 'slot', 'furniture']);
const COLUMNS = [
    ['total', 'total'], ['upToDate', 'ok'], ['missingRequired', 'missing'],
    ['outdatedVersion', 'outdated'], ['needsRevalidate', 'reval'], ['missingOptional', 'opt404']
];
const emptyCounts = () => Object.fromEntries(COLUMNS.map(([key]) => [key, 0]));

function auditManifest(store, items, { includeDetails = false } = {}) {
    const totals = emptyCounts();
    const categories = new Map();
    const details = includeDetails ? { missingRequired: [], outdatedVersion: [], needsRevalidate: [] } : undefined;
    for (const item of items) {
        const { action, reason } = store.planItem(item);
        let status;
        if (action === 'cached') status = 'upToDate';
        else if (action === 'revalidate') status = 'needsRevalidate';
        else if (reason === 'version_mismatch') status = 'outdatedVersion';
        else status = item.expected404Reason ? 'missingOptional' : 'missingRequired';

        if (!categories.has(item.category)) {
            categories.set(item.category, {
                ...emptyCounts(), missingEntityIds: new Set(), outdatedEntityIds: new Set(),
                sampleMissing: [], sampleOutdated: []
            });
        }
        const row = categories.get(item.category);
        row.total++;
        row[status]++;
        totals.total++;
        totals[status]++;
        details?.[status]?.push(item);

        if (status === 'missingRequired' || status === 'outdatedVersion') {
            const missing = status === 'missingRequired';
            const ids = missing ? row.missingEntityIds : row.outdatedEntityIds;
            const sample = missing ? row.sampleMissing : row.sampleOutdated;
            if (Number.isInteger(item.entityId)) ids.add(item.entityId);
            if (sample.length < SAMPLE_LIMIT) sample.push(item.urlPath);
        }
    }
    const byCategory = Object.fromEntries(categories);
    for (const row of Object.values(byCategory)) {
        row.missingEntityIds = [...row.missingEntityIds].sort((a, b) => a - b);
        row.outdatedEntityIds = [...row.outdatedEntityIds].sort((a, b) => a - b);
    }
    return { mode: store.mode, totals, byCategory, details };
}

function formatAuditReport(audit, { baseVersion, targetVersion, warnings = [] } = {}) {
    const width = Math.max(10, ...Object.keys(audit.byCategory).map(name => name.length));
    const columns = values => values.map(value => String(value).padStart(9)).join(' ');
    const rows = [
        `=== Completeness Audit (${audit.mode}, ${baseVersion || '?'} -> ${targetVersion || '?'}) ===`,
        `${'category'.padEnd(width)} ${columns(COLUMNS.map(([, label]) => label))}`
    ];
    for (const [category, row] of [...Object.entries(audit.byCategory), ['TOTAL', audit.totals]]) {
        const ids = [];
        if (ENTITY_CATEGORIES.has(category)) {
            for (const [field, label] of [['missingEntityIds', 'missing IDs'], ['outdatedEntityIds', 'outdated IDs']]) {
                if (row[field].length) ids.push(`${label} ${row[field].slice(0, SAMPLE_LIMIT).join(',')}`);
            }
        }
        const suffix = ids.length ? `  ${ids.join(' | ')}` : '';
        rows.push(`${category.padEnd(width)} ${columns(COLUMNS.map(([key]) => row[key]))}${suffix}`);
    }
    for (const warning of warnings) rows.push(`Warning: ${warning}`);
    return rows.join('\n');
}

const MISSING_PANEL_SHIPS = new Set(['ff_chara_134', 'ff_chara_383_summer']);

function panelImages(data, urlPath = '') {
    // An atlas has one sheet. Its frame names are texture keys, not individual files.
    if (typeof data.meta?.image === 'string') return [{ rel: data.meta.image, reason: null }];
    const out = [];
    if (urlPath.endsWith('/ship_image.json')) {
        for (const value of Object.values(data)) {
            if (typeof value?.name === 'string' && value.name) {
                out.push({ rel: `ship/${value.name}.png`, reason: MISSING_PANEL_SHIPS.has(value.name) ? 'panel_ship_missing' : null });
            }
            if (urlPath.includes('/setsubun_panel/') && Number.isInteger(value?.voice_id)) {
                out.push({ abs: `/kcs/sound/kc9999/${value.voice_id}.mp3`, subtype: 'panel_voice', reason: null });
            }
        }
    }
    for (const object of [data, data.frames || {}]) {
        for (const [key, value] of Object.entries(object)) {
            for (const reference of [key, value, value?.image, value?.path]) {
                if (typeof reference === 'string' && /\.png$/i.test(reference)) out.push({ rel: reference, reason: null });
            }
        }
    }
    return out;
}

function expandSecondaryItems(store, syncedItems, { serverOrigin } = {}) {
    const seen = new Set(syncedItems.map(item => item.urlPath));
    const items = [];
    for (const item of syncedItems) {
        if (!item.urlPath.endsWith('.json')) continue;
        const { urlPath, version } = item;
        const uiAtlas = urlPath.startsWith('/kcs2/img/');
        const mapAtlas = urlPath.startsWith('/kcs2/resources/map/') && /_image\d*\.json$/i.test(urlPath);
        const panel = urlPath.startsWith('/kcs2/resources/friendly_panel/') || urlPath.startsWith('/kcs2/resources/setsubun_panel/');
        const gauge = urlPath.startsWith('/kcs2/resources/gauge/');
        const movable = urlPath.startsWith('/kcs2/resources/furniture/movable/');
        const script = urlPath.startsWith('/kcs2/resources/furniture/scripts/');
        if (!uiAtlas && !mapAtlas && !panel && !gauge && !movable && !script) continue;

        const buffer = store.readCachedBuffer(urlPath);
        if (!buffer) continue;
        let data;
        try {
            data = JSON.parse(buffer.toString('utf8').replace(/^\uFEFF/, ''));
        } catch {
            continue;
        }
        if (!data || typeof data !== 'object') continue;
        const add = (pathname, subtype, query = version, entityId = item.entityId, expected404Reason = item.expected404Reason ?? null) => {
            const url = new URL(pathname, serverOrigin || item.url);
            url.search = query || '';
            if (seen.has(url.pathname)) return;
            seen.add(url.pathname);
            items.push({ ...item, url: url.href, urlPath: url.pathname, version: url.search, subtype, entityId, expected404Reason });
        };
        if (gauge) {
            for (const part of [data, data.vertical]) {
                if (!part || typeof part.img !== 'string' || !part.img) continue;
                const light = typeof part.img_l === 'string' && part.img_l ? part.img_l : `${part.img}_light`;
                add(`/kcs2/resources/gauge/${part.img}.png`, 'gauge_image', '');
                add(`/kcs2/resources/gauge/${light}.png`, 'gauge_image', '');
            }
        } else if (script) {
            const action = data[data.standard?.hitarea?.state];
            if (Array.isArray(action?.data)) {
                for (const entry of action.data.flat()) {
                    const id = Number(entry?.popup?.src);
                    if (id > 0) add(getResourcePath(id, 'furniture', 'picture'), 'picture', version, id);
                }
            }
            const count = Number(data.load_info?.auto_split_num);
            if (count > 1 && item.entityId > 0) {
                const stem = getResourcePath(item.entityId, 'furniture', 'movable', 'json').slice(0, -5);
                for (let index = 1; index <= count; index++) {
                    for (const ext of ['json', 'png']) add(`${stem}_${index}.${ext}`, 'movable_split');
                }
            }
        } else if (panel) {
            for (const entry of panelImages(data, urlPath)) {
                const reason = entry.reason || item.expected404Reason || null;
                if (entry.abs) add(entry.abs, entry.subtype || 'sheet_image', '', null, reason);
                else if (entry.rel && !/^(?:[/\\]|[\w+.-]+:)/.test(entry.rel)) {
                    add(posix.join(posix.dirname(urlPath), entry.rel), 'sheet_image', version, item.entityId, reason);
                }
            }
        } else {
            const image = data.meta?.image;
            if (typeof image === 'string' && image && !/^(?:[/\\]|[\w+.-]+:)/.test(image)) {
                add(posix.join(posix.dirname(urlPath), image), 'sheet_image');
            }
        }
    }
    return items;
}

function validateMapChains(store, items, { requireFull = false } = {}) {
    const readJson = pathname => {
        const buf = store.readCachedBuffer(pathname);
        if (!buf) return null;
        try { return JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, '')); } catch { return null; }
    };
    const infoByMap = new Map();
    const imageJsons = new Set();
    for (const item of items) {
        const info = item.urlPath.match(/^\/kcs2\/resources\/map\/(\d{3})\/(\d{2})_info(\d*)\.json$/);
        if (info) {
            const key = `${info[1]}/${info[2]}`;
            if (!infoByMap.has(key)) infoByMap.set(key, new Set());
            infoByMap.get(key).add(info[3] ? Number(info[3]) : 0);
        }
        if (/^\/kcs2\/resources\/map\/\d{3}\/\d{2}_image\d*\.json$/i.test(item.urlPath)) imageJsons.add(item.urlPath);
    }
    const brokenChains = [];
    const brokenAtlases = [];
    let validMaps = 0;
    for (const [key, offsets] of infoByMap) {
        const basePath = `/kcs2/resources/map/${key}_info.json`;
        const baseData = readJson(basePath);
        if (!baseData || !Array.isArray(baseData.spots)) {
            if (requireFull || offsets.size > 1) {
                brokenChains.push({ map: key, expected: basePath, reason: 'missing_or_invalid_base_info' });
            }
            continue;
        }
        const expectedOffsets = [...offsets].filter(n => n > 0).sort((a, b) => a - b);
        const maxOffset = expectedOffsets.length ? expectedOffsets[expectedOffsets.length - 1] : 0;
        let total = baseData.spots.length;
        const visited = new Set([0]);
        let ok = true;
        while (offsets.has(total) || total < maxOffset) {
            const nextPath = `/kcs2/resources/map/${key}_info${total}.json`;
            const nextData = readJson(nextPath);
            if (!nextData || !Array.isArray(nextData.spots)) {
                brokenChains.push({ map: key, expected: nextPath, atSpots: total, reason: 'missing_or_invalid_chain_link' });
                ok = false;
                break;
            }
            visited.add(total);
            if (nextData.spots.length === 0) break;
            total += nextData.spots.length;
        }
        if (ok) {
            for (const n of expectedOffsets) {
                if (!visited.has(n)) {
                    brokenChains.push({ map: key, expected: `/kcs2/resources/map/${key}_info${n}.json`, reason: 'unreachable_phase_offset' });
                    ok = false;
                }
            }
        }
        if (ok) validMaps++;
    }
    for (const jsonPath of imageJsons) {
        const data = readJson(jsonPath);
        const image = data?.meta?.image;
        if (typeof image !== 'string' || !image) {
            if (requireFull) brokenAtlases.push({ jsonPath, reason: 'missing_or_invalid_atlas_json' });
            continue;
        }
        const pngPath = posix.join(posix.dirname(jsonPath), image);
        if (!store.resolveEntry(pngPath).existsOnDisk) {
            brokenAtlases.push({ jsonPath, expectedPng: pngPath, reason: 'missing_atlas_png' });
        }
    }
    return { mapsChecked: infoByMap.size, validMaps, atlasesChecked: imageJsons.size, brokenChains, brokenAtlases, ok: !brokenChains.length && !brokenAtlases.length };
}

module.exports = { auditManifest, formatAuditReport, expandSecondaryItems, validateMapChains };

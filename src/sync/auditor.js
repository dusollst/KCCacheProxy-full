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

function panelImages(data) {
    // An atlas has one sheet. Its frame names are texture keys, not individual files.
    if (typeof data.meta?.image === 'string') return [data.meta.image];
    return [data, data.frames || {}].flatMap(object => Object.entries(object).flatMap(([key, value]) =>
        [key, value, value?.image, value?.path].filter(reference => typeof reference === 'string' && /\.png$/i.test(reference))
    ));
}

function expandSecondaryItems(store, syncedItems, { serverOrigin } = {}) {
    const seen = new Set(syncedItems.map(item => item.urlPath));
    const items = [];
    for (const item of syncedItems) {
        if (!item.urlPath.endsWith('.json')) continue;
        const { category, urlPath, version } = item;
        const gauge = category === 'map' && urlPath.startsWith('/kcs2/resources/gauge/');
        const movable = category === 'furniture' && urlPath.startsWith('/kcs2/resources/furniture/movable/');
        const script = category === 'furniture' && urlPath.startsWith('/kcs2/resources/furniture/scripts/');
        if (category !== 'ui' && category !== 'panels' && !gauge && !movable && !script) continue;

        const buffer = store.readCachedBuffer(urlPath);
        if (!buffer) continue;
        let data;
        try {
            data = JSON.parse(buffer.toString('utf8').replace(/^\uFEFF/, ''));
        } catch {
            continue;
        }
        if (!data || typeof data !== 'object') continue;
        const add = (pathname, subtype, query = version, entityId = item.entityId) => {
            const url = new URL(pathname, serverOrigin || item.url);
            url.search = query || '';
            if (seen.has(url.pathname)) return;
            seen.add(url.pathname);
            items.push({ ...item, url: url.href, urlPath: url.pathname, version: url.search, subtype, entityId });
        };
        if (gauge) {
            for (const image of [data.img, data.vertical?.img]) {
                if (typeof image !== 'string' || !image) continue;
                for (const suffix of ['.png', '_light.png']) {
                    add(`/kcs2/resources/gauge/${image}${suffix}`, 'gauge_image', '');
                }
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
        } else {
            const images = category === 'panels' ? panelImages(data) : [data.meta?.image];
            for (const image of images) {
                if (typeof image === 'string' && image && !/^(?:[/\\]|[\w+.-]+:)/.test(image)) {
                    add(posix.join(posix.dirname(urlPath), image), 'sheet_image');
                }
            }
        }
    }
    return items;
}

module.exports = { auditManifest, formatAuditReport, expandSecondaryItems };

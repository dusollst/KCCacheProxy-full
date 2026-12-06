#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { parseArgs } = require('util');
const { getResourcePath, buildManifest, normalizeStart2 } = require('../src/sync/manifest-builder');

const DEFAULT_SERVER = 'https://w15p.kancolle-server.com';
const DEFAULT_OUT = path.join(__dirname, '../src/proxy/preloader/event-catalog.json');
const ALLOWED_EXT = /\.(?:json|png|jpg|mp3)$/i;
const ALLOWED_PREFIX = /^\/(?:kcs2\/(?:img\/[\w./-]+|resources\/(?:map\/(?:00[1-7]|04[2-9]|0[5-9]\d)\/[\w.-]+|gauge\/(?:(?:00[1-7]|04[2-9]|0[5-9]\d)\d{2}[\w.-]*\.json|image(?:[1-7]|4[2-9]|[5-9]\d)?\/[\w./-]+)|area\/(?:sally|airunit|airunit_extend_confirm)\/(?:00[1-7]|04[2-9]|0[5-9]\d)[\w.-]*\.png|friendly_panel\/[\w./-]+|setsubun_panel\/[\w./-]+|bgm\/(?:battle|port|fanfare)\/\d{1,3}_\d+\.mp3|se\/\d+\.mp3|voice\/[\w./-]+\.mp3|useitem\/card_?\/\d{3}\.png|furniture\/(?:normal|movable|scripts|picture|thumbnail|outside)\/[\w./-]+|ship\/[\w./-]+|slot\/[\w./-]+|plane\/[\w./-]+|stype\/[\w./-]+))|kcs\/sound\/kc[a-z0-9]+\/\d+\.mp3)$/i;
const REJECT_RE = /\.\.|--|\.tmp\b|\.hack\./i;
const HARDCODED_EXCEPTIONS = [
    '/kcs2/resources/map/046/05_2.png',
    '/kcs2/resources/area/sally/062_2.png',
    '/kcs2/resources/map/051/03_image20.json',
    '/kcs2/resources/map/051/03_image20.png',
    '/kcs2/img/map/map_common.json',
    '/kcs2/img/map/map_common.png',
    '/kcs2/img/map/map_fairy.json',
    '/kcs2/img/map/map_fairy.png',
    '/kcs2/img/map/map_fairy_xmas.json',
    '/kcs2/img/map/map_fairy_xmas.png'
];
const pad = (n, w) => String(n).padStart(w, '0');
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

function normalizePath(raw) {
    if (typeof raw !== 'string') return null;
    const clean = '/' + raw.trim().replace(/\\/g, '/').replace(/^\/+/, '').split('?')[0];
    if (clean.includes('..') || !ALLOWED_EXT.test(clean)) return null;
    return path.posix.normalize(clean);
}

function isAllowedPhase2Path(urlPath) {
    if (!urlPath || REJECT_RE.test(urlPath)) return false;
    return ALLOWED_PREFIX.test(urlPath);
}

function classifyPath(urlPath) {
    if (urlPath.startsWith('/kcs2/resources/map/') || urlPath.startsWith('/kcs2/resources/gauge/') || urlPath.startsWith('/kcs2/resources/area/')) return 'map';
    if (urlPath.startsWith('/kcs2/img/')) return 'ui';
    if (urlPath.startsWith('/kcs2/resources/friendly_panel/') || urlPath.startsWith('/kcs2/resources/setsubun_panel/')) return 'panels';
    if (urlPath.startsWith('/kcs2/resources/bgm/')) return 'bgm';
    if (urlPath.startsWith('/kcs2/resources/se/')) return 'se';
    if (urlPath.startsWith('/kcs2/resources/voice/') || urlPath.startsWith('/kcs/sound/')) return 'voice';
    if (urlPath.startsWith('/kcs2/resources/useitem/')) return 'useitem';
    if (urlPath.startsWith('/kcs2/resources/furniture/')) return 'furniture';
    if (urlPath.startsWith('/kcs2/resources/ship/')) return 'ship';
    if (urlPath.startsWith('/kcs2/resources/slot/')) return 'slot';
    if (urlPath.startsWith('/kcs2/resources/plane/')) return 'plane';
    return 'static';
}

function walkFiles(root, rel = '', out = []) {
    if (!root || !fs.existsSync(root)) return out;
    for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
        const full = path.join(root, ent.name);
        const next = rel ? `${rel}/${ent.name}` : ent.name;
        if (ent.isDirectory()) walkFiles(full, next, out);
        else out.push({ full, urlPath: '/' + next });
    }
    return out;
}

function collectCandidates({ seedDirs = [], seedJsons = [], baseDir = null }) {
    const candidates = new Set(HARDCODED_EXCEPTIONS);
    const rejected = [];
    const eventMaps = new Map();
    const add = raw => {
        const p = normalizePath(raw);
        if (!p) return;
        if (isAllowedPhase2Path(p)) candidates.add(p);
        else rejected.push(p);
    };

    for (const dir of [...seedDirs, ...(baseDir ? [baseDir] : [])]) {
        for (const panel of ['friendly_panel', 'setsubun_panel']) {
            const shipImage = path.join(dir, 'kcs2/resources', panel, 'ship_image.json');
            if (!fs.existsSync(shipImage)) continue;
            try {
                const parsed = JSON.parse(fs.readFileSync(shipImage, 'utf8').replace(/^\uFEFF/, ''));
                for (const entry of Object.values(parsed)) {
                    if (typeof entry?.name === 'string' && entry.name) add(`/kcs2/resources/${panel}/ship/${entry.name}.png`);
                    if (panel === 'setsubun_panel' && Number.isInteger(entry?.voice_id)) add(`/kcs/sound/kc9999/${entry.voice_id}.mp3`);
                }
            } catch { /* ignore malformed seed */ }
        }
    }

    for (const dir of seedDirs) {
        for (const { full, urlPath } of walkFiles(dir)) {
            if (!urlPath.startsWith('/kcs2/') && !urlPath.startsWith('/kcs/sound/')) continue;
            add(urlPath);
            const infoMatch = urlPath.match(/^\/kcs2\/resources\/map\/(\d{3})\/(\d{2})_info(\d*)\.json$/);
            if (infoMatch && Number(infoMatch[1]) >= 42) {
                const key = `${infoMatch[1]}/${infoMatch[2]}`;
                let state = eventMaps.get(key);
                if (!state) eventMaps.set(key, state = { area: infoMatch[1], no: infoMatch[2], parts: new Map() });
                try {
                    const data = JSON.parse(fs.readFileSync(full, 'utf8').replace(/^\uFEFF/, ''));
                    const count = Array.isArray(data.spots) ? data.spots.length : 0;
                    if (!state.parts.has(infoMatch[3]) || count > state.parts.get(infoMatch[3])) {
                        state.parts.set(infoMatch[3], count);
                    }
                } catch { /* ignore malformed info json */ }
            }
        }
    }

    for (const jsonFile of seedJsons) {
        if (!fs.existsSync(jsonFile)) continue;
        const text = fs.readFileSync(jsonFile, 'utf8');
        for (const [, p] of text.matchAll(/(?:\/)?(kcs2\/[\w./-]+\.(?:json|png|jpg|mp3)|kcs\/sound\/kc[\w]+\/[\w./-]+\.mp3)/g)) add(p);
        for (const [stem] of text.matchAll(/\bbattle_result_event_(?:e\d+|ed\d+)_[a-z]{8,24}\b/g)) {
            add(`/kcs2/img/battle_result/${stem}.json`);
            add(`/kcs2/img/battle_result/${stem}.png`);
        }
        for (const [rel] of text.matchAll(/\bevent_maesetsu\/\d+_[0-9a-f]+\.png\b/g)) add(`/kcs2/img/sally/${rel}`);
    }

    for (const area of range(42, 62)) {
        const a3 = pad(area, 3);
        add(`/kcs2/resources/area/sally/${a3}.png`);
        add(`/kcs2/resources/area/airunit/${a3}.png`);
        add(`/kcs2/resources/area/airunit_extend_confirm/${a3}.png`);
        add(`/kcs2/resources/area/airunit_extend_confirm/${a3}_.png`);
        add(`/kcs2/resources/friendly_panel/e${area}.json`);
    }
    for (const { area, no, parts } of eventMaps.values()) {
        for (const suffix of ['', '_2', '_3', '_4', '_5', '_e', '_2_e']) add(`/kcs2/resources/gauge/${area}${no}${suffix}.json`);
        const totalSpots = [...parts.values()].reduce((a, b) => a + b, 0);
        if (totalSpots > 0) {
            add(`/kcs2/resources/map/${area}/${no}_info${totalSpots}.json`);
            add(`/kcs2/resources/map/${area}/${no}_image${totalSpots}.json`);
            add(`/kcs2/resources/map/${area}/${no}_image${totalSpots}.png`);
        }
    }
    for (const id of range(188, 305)) add(getResourcePath(id, 'bgm', 'battle', 'mp3'));
    for (const id of [0, ...range(144, 165), ...range(250, 275)]) add(getResourcePath(id, 'bgm', 'port', 'mp3'));
    for (const id of [...range(265, 275), ...range(328, 345)]) add(`/kcs2/resources/se/${id}.mp3`);
    for (const id of range(1, 110)) {
        add(`/kcs2/resources/useitem/card/${pad(id, 3)}.png`);
        add(`/kcs2/resources/useitem/card_/${pad(id, 3)}.png`);
    }
    return { candidates: [...candidates].sort(), rejected: [...new Set(rejected)].sort() };
}

function headOnce(url, agent, timeoutMs) {
    return new Promise((resolve, reject) => {
        const transport = url.protocol === 'http:' ? http : https;
        const req = transport.request(url, { method: 'HEAD', agent, headers: { 'User-Agent': 'Mozilla/5.0' } }, res => {
            res.resume();
            const cl = res.headers['content-length'];
            resolve({ status: res.statusCode, length: cl == null ? null : Number(cl) });
        });
        req.on('error', reject);
        req.setTimeout(timeoutMs, () => req.destroy(Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' })));
        req.end();
    });
}

async function verifyPaths(paths, serverOrigin, concurrency = 6, timeoutMs = 15000, maxRetries = 2) {
    const origin = new URL(serverOrigin);
    const Agent = origin.protocol === 'http:' ? http.Agent : https.Agent;
    const agent = new Agent({ keepAlive: true, maxSockets: concurrency });
    const verified = [], notFound = [], errors = [];
    let cursor = 0;
    const worker = async () => {
        while (cursor < paths.length) {
            const urlPath = paths[cursor++];
            const url = new URL(urlPath, origin);
            let done = false;
            for (let attempt = 0; attempt <= maxRetries && !done; attempt++) {
                try {
                    const res = await headOnce(url, agent, timeoutMs);
                    if (res.status === 200 && (res.length === null || res.length > 0)) { verified.push(urlPath); done = true; }
                    else if (res.status === 404) { notFound.push(urlPath); done = true; }
                    else if (attempt === maxRetries || (res.status !== 429 && res.status < 500)) {
                        errors.push({ urlPath, status: res.status });
                        done = true;
                    }
                } catch (err) {
                    if (attempt === maxRetries) { errors.push({ urlPath, error: err.code || err.message }); done = true; }
                }
                if (!done) await new Promise(r => setTimeout(r, 250 * 2 ** attempt));
            }
        }
    };
    try {
        await Promise.all(Array.from({ length: Math.min(concurrency, paths.length || 1) }, worker));
    } finally {
        agent.destroy();
    }
    return { verified: verified.sort(), notFound: notFound.sort(), errors };
}

function buildCatalogObject(verifiedPaths, standardPaths = new Set()) {
    const event = {};
    const historicalCg = [];
    const regularOrStandard = [];
    for (const urlPath of verifiedPaths) {
        if (standardPaths.has(urlPath)) { regularOrStandard.push(urlPath); continue; }
        if (/^\/kcs2\/resources\/ship\/full(?:_dmg)?\/\d{4}_\d+_[a-z]+\.png$/i.test(urlPath)) {
            historicalCg.push(urlPath);
            continue;
        }
        const category = classifyPath(urlPath);
        (event[category] ??= []).push(urlPath);
    }
    for (const key of Object.keys(event)) event[key].sort();
    return { catalog: { schemaVersion: 1, event, historicalCg: historicalCg.sort() }, regularOrStandard };
}

async function main(argv = process.argv.slice(2)) {
    const { values: args } = parseArgs({
        args: argv,
        options: {
            'seed-dir': { type: 'string', multiple: true },
            'seed-json': { type: 'string', multiple: true },
            'base-dir': { type: 'string' },
            'start2-file': { type: 'string' },
            server: { type: 'string' },
            out: { type: 'string' },
            report: { type: 'string' },
            concurrency: { type: 'string' },
            'no-verify': { type: 'boolean' }
        }
    });
    const seedDirs = args['seed-dir'] || [];
    const seedJsons = args['seed-json'] || [];
    const server = args.server || DEFAULT_SERVER;
    const outPath = args.out ? path.resolve(args.out) : DEFAULT_OUT;
    const concurrency = Number(args.concurrency || 6);

    const standardPaths = new Set();
    if (args['start2-file']) {
        const start2 = normalizeStart2(JSON.parse(fs.readFileSync(args['start2-file'], 'utf8').replace(/^svdata=/, '')));
        const { items } = buildManifest({ start2, includeAbyssalArmorBreakD: true });
        for (const item of items) standardPaths.add(item.urlPath);
    }

    const { candidates, rejected } = collectCandidates({ seedDirs, seedJsons, baseDir: args['base-dir'] || null });
    const toVerify = candidates.filter(p => !standardPaths.has(p));
    console.log(`Candidates: ${candidates.length} total, ${toVerify.length} non-standard, ${rejected.length} rejected`);
    const result = args['no-verify']
        ? { verified: toVerify, notFound: [], errors: [] }
        : await verifyPaths(toVerify, server, concurrency);
    const { catalog } = buildCatalogObject(result.verified, standardPaths);

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(catalog, null, 2) + '\n');
    if (args.report) {
        fs.mkdirSync(path.dirname(path.resolve(args.report)), { recursive: true });
        fs.writeFileSync(path.resolve(args.report), JSON.stringify({
            totalCandidates: candidates.length,
            probed: toVerify.length,
            verifiedCount: result.verified.length,
            notFoundCount: result.notFound.length,
            errorCount: result.errors.length,
            rejectedCount: rejected.length,
            byCategory: Object.fromEntries(Object.entries(catalog.event).map(([k, v]) => [k, v.length])),
            historicalCgCount: catalog.historicalCg.length,
            notFound: result.notFound,
            errors: result.errors,
            rejected
        }, null, 2) + '\n');
    }
    console.log(`Wrote ${outPath}: event=${Object.values(catalog.event).reduce((a, b) => a + b.length, 0)}, historicalCg=${catalog.historicalCg.length}, 404=${result.notFound.length}, err=${result.errors.length}`);
    if (result.errors.length) process.exitCode = 1;
}

if (require.main === module) main();
module.exports = { normalizePath, isAllowedPhase2Path, classifyPath, collectCandidates, buildCatalogObject, verifyPaths };

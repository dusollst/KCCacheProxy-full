const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { extractRulesFromMainJs } = require('../src/sync/mainjs-extract');
const { buildManifest, getResourcePath } = require('../src/sync/manifest-builder');
const { expandSecondaryItems, validateMapChains } = require('../src/sync/auditor');
const { runCli } = require('../src/sync/cli');
const { isAllowedPhase2Path } = require('../tools/build-event-catalog');
const catalog = require('../src/proxy/preloader/event-catalog.json');

const R = '/kcs2/resources';

test('extracts EventConst negative hex flags and event_maesetsu literals from main.js', () => {
    const sample = `EventConst"]=void 0x0,function(_0x1){_0x1["AREA_ID"]=-0x1,_0x1["FRIENDLY"]=!0x1,_0x1["HALLOWEEN"]=!0x1,_0x1["SANMA"]=!0x0,_0x1["SETSUBUN"]=!0x1,_0x1["TERUTERU_BOZU"]=!0x1;}
        const p="img/sally/event_maesetsu"; const a=p+"/320_1873b.png", b=p+"/324_d92f0.png";`;
    const rules = extractRulesFromMainJs(sample);
    assert.deepEqual(rules.eventConst, { AREA_ID: -1, FRIENDLY: false, HALLOWEEN: false, SANMA: true, SETSUBUN: false, TERUTERU_BOZU: false });
    assert.ok(rules.uiAssets.sally.includes('event_maesetsu/320_1873b.png'));
    assert.ok(rules.uiAssets.sally.includes('event_maesetsu/324_d92f0.png'));
});

test('emits always-on multi-phase maps, _n/_e gauges, power_up, tutorial, port/000, SE, and EventConst gating', () => {
    const start2 = {
        api_mst_shipgraph: [{ api_id: 1, api_sortno: 1, api_boko_d: [1], api_battle_n: [1], api_version: ['1'], api_filename: 'abc' }],
        api_mst_ship: [{ api_id: 1, api_name: 'Fubuki' }],
        api_mst_mapinfo: [
            { api_maparea_id: 5, api_no: 6, api_required_defeat_count: 4 },
            { api_maparea_id: 62, api_no: 5, api_max_maphp: 3000, api_gauge_num: 3, api_gauge_type_e: 2 }
        ],
        api_mst_useitem: [{ api_id: 31, api_name: 'a' }, { api_id: 49, api_name: 'b' }, { api_id: 80, api_name: 'c' }]
    };
    const offSeasonRules = {
        ...extractRulesFromMainJs('EventConst"]=void 0x0,function(e){e["AREA_ID"]=-0x1,e["HALLOWEEN"]=!0x1,e["SANMA"]=!0x0;}')
    };
    const off = new Map(buildManifest({ start2, rules: offSeasonRules }).items.map(i => [i.urlPath, i]));
    for (const p of [
        `${R}/map/005/06_info18.json`, `${R}/map/005/06_image36.png`, `${R}/gauge/00506_2.json`, `${R}/gauge/00506_3.json`,
        `${R}/gauge/06205_e.json`, `${R}/gauge/06205_3_e.json`,
        getResourcePath(1, 'ship', 'power_up'), getResourcePath(1, 'ship', 'power_up_dmg'),
        getResourcePath(0, 'bgm', 'port', 'mp3'), `${R}/se/265.mp3`, `${R}/se/336.mp3`,
        `${R}/useitem/card/031.png`, `${R}/useitem/card_/049.png`, `${R}/voice/tutorial/023_a.mp3`,
        '/kcs2/img/tutorial/chara/c009_full.png', '/kcs2/img/map/map_fairy.json'
    ]) assert.ok(off.has(p), p);
    assert.ok(!off.has(`${R}/useitem/card_/080.png`));
    assert.equal(off.get('/kcs2/img/common/common_selectable_event_reward.json').expected404Reason, 'event_inactive');
    assert.equal(off.get('/kcs2/img/item/item_ilist_pumpkin.json').expected404Reason, 'event_inactive');

    const withEvents = new Map(buildManifest({ start2, rules: offSeasonRules, includeEvents: true, includeHistoricalCg: true }).items.map(i => [i.urlPath, i]));
    assert.equal(withEvents.get('/kcs2/img/common/common_selectable_event_reward.json').expected404Reason, null);
    assert.equal(withEvents.get(`${R}/friendly_panel/ship_image.json`).expected404Reason, null);
    assert.ok(withEvents.has(`${R}/map/046/05_2.png`));
    assert.ok(withEvents.has(`${R}/area/sally/062_2.png`));
    assert.ok(withEvents.has('/kcs2/img/battle_result/battle_result_event_e1_copeufurqdkomjwy.json'));
    assert.ok(buildManifest({ start2, categories: ['ship'], shipIds: [1], includeHistoricalCg: true }).items.every(i => i.entityId === 1));
});

test('expands map atlas, gauge img_l, panel ship/voice entries, and validates _info chains', () => {
    const files = {
        [`${R}/map/043/01_info.json`]: JSON.stringify({ spots: [1, 2, 3] }),
        [`${R}/map/043/01_info3.json`]: JSON.stringify({ spots: [4, 5] }),
        [`${R}/map/051/03_info.json`]: JSON.stringify({ spots: [1, 2] }),
        [`${R}/map/051/03_image20.json`]: JSON.stringify({ meta: { image: '03_image20.png' } }),
        [`${R}/map/051/03_image20.png`]: 'png',
        [`${R}/gauge/04701_2.json`]: JSON.stringify({ img: 'image47/a', img_l: 'image47/a_custom', vertical: { img: 'image47/v' } }),
        [`${R}/friendly_panel/ship_image.json`]: JSON.stringify({ A: { name: 'ff_chara_119' }, B: { name: 'ff_chara_134' } }),
        [`${R}/setsubun_panel/ship_image.json`]: JSON.stringify({ 1: { name: 'bgchara_A', voice_id: 320 } })
    };
    const store = {
        readCachedBuffer: p => (files[p] != null ? Buffer.from(files[p]) : null),
        resolveEntry: p => ({ existsOnDisk: files[p] != null })
    };
    const expanded = expandSecondaryItems(store, [
        { category: 'map', urlPath: `${R}/map/051/03_image20.json`, url: `http://x${R}/map/051/03_image20.json`, version: '' },
        { category: 'map', urlPath: `${R}/gauge/04701_2.json`, url: `http://x${R}/gauge/04701_2.json`, version: '' },
        { category: 'panels', urlPath: `${R}/friendly_panel/ship_image.json`, url: `http://x${R}/friendly_panel/ship_image.json`, version: '' },
        { category: 'panels', urlPath: `${R}/setsubun_panel/ship_image.json`, url: `http://x${R}/setsubun_panel/ship_image.json`, version: '' }
    ], { serverOrigin: 'http://x' });
    const byUrl = new Map(expanded.map(i => [i.urlPath, i]));
    assert.ok(byUrl.has(`${R}/map/051/03_image20.png`));
    assert.ok(byUrl.has(`${R}/gauge/image47/a_custom.png`));
    assert.ok(!byUrl.has(`${R}/gauge/image47/a_light.png`));
    assert.ok(byUrl.has(`${R}/gauge/image47/v_light.png`));
    assert.equal(byUrl.get(`${R}/friendly_panel/ship/ff_chara_119.png`).expected404Reason, null);
    assert.equal(byUrl.get(`${R}/friendly_panel/ship/ff_chara_134.png`).expected404Reason, 'panel_ship_missing');
    assert.ok(byUrl.has(`${R}/setsubun_panel/ship/bgchara_A.png`));
    assert.ok(byUrl.has('/kcs/sound/kc9999/320.mp3'));

    const valid = validateMapChains(store, [
        { urlPath: `${R}/map/043/01_info.json` }, { urlPath: `${R}/map/043/01_info3.json` },
        { urlPath: `${R}/map/051/03_info.json` }, { urlPath: `${R}/map/051/03_image20.json` }
    ], { requireFull: true });
    assert.equal(valid.ok, true);

    const brokenTail = validateMapChains(store, [
        { urlPath: `${R}/map/043/01_info.json` }, { urlPath: `${R}/map/043/01_info5.json` }
    ], { requireFull: true });
    assert.equal(brokenTail.ok, false);
    assert.equal(brokenTail.brokenChains[0].expected, `${R}/map/043/01_info5.json`);

    delete files[`${R}/map/043/01_info3.json`];
    const brokenMid = validateMapChains(store, [
        { urlPath: `${R}/map/043/01_info.json` }, { urlPath: `${R}/map/043/01_info5.json` }
    ], { requireFull: true });
    assert.equal(brokenMid.ok, false);
    assert.equal(brokenMid.brokenChains[0].expected, `${R}/map/043/01_info3.json`);
});

test('committed event catalog is strictly Phase-2 official and CLI records SHA-256 receipts', async t => {
    const allCatalogPaths = [...Object.values(catalog.event).flat(), ...catalog.historicalCg];
    assert.ok(allCatalogPaths.length > 4000);
    for (const p of allCatalogPaths) assert.ok(isAllowedPhase2Path(p), `disallowed catalog path: ${p}`);
    assert.equal(isAllowedPhase2Path(`${R}/map/022/01_info.json`), false);
    assert.equal(isAllowedPhase2Path(`${R}/map/041/01_info.json`), false);
    assert.equal(isAllowedPhase2Path(`${R}/custom_ui/banner.png`), false);
    assert.equal(isAllowedPhase2Path(`${R}/bgm/battle/1000_7459.mp3`), false);

    const badCat = await runCli(['--categories', 'events'], { stdout: { write() {} }, stderr: { write() {} } });
    assert.equal(badCat.exitCode, 2);

    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kccp-slice5-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const baseDir = path.join(root, 'base');
    const targetDir = path.join(root, 'target');
    const reportPath = path.join(root, 'report.json');
    const customCatPath = path.join(root, 'catalog.json');
    const start2Path = path.join(root, 'start2.json');
    const payload = JSON.stringify({ spots: [{ no: 1 }] });
    const server = http.createServer((req, res) => {
        const p = new URL(req.url, 'http://127.0.0.1').pathname;
        res.end(p.endsWith('_info.json') ? payload : p.endsWith('_image.json') ? JSON.stringify({ meta: { image: '01_image.png' } }) : 'bytes');
    });
    t.after(() => new Promise(r => { server.close(r); server.closeAllConnections(); }));
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${server.address().port}`;
    fs.mkdirSync(path.join(baseDir, 'gadget_html5/js'), { recursive: true });
    fs.mkdirSync(path.join(baseDir, 'kcs2/js'), { recursive: true });
    fs.writeFileSync(path.join(baseDir, 'gadget_html5/js/kcs_const.js'), `VersionInfo.scriptVesion='6.3.8.0';ConstServerInfo.World_15='${origin}/';`);
    fs.writeFileSync(path.join(baseDir, 'kcs2/version.json'), '{}');
    fs.writeFileSync(path.join(baseDir, 'kcs2/js/main.js'), 'const ok=1;');
    fs.writeFileSync(start2Path, JSON.stringify({ api_data: { api_mst_mapinfo: [] } }));
    fs.writeFileSync(customCatPath, JSON.stringify({
        schemaVersion: 1,
        event: { map: [`${R}/map/043/01_info.json`, `${R}/map/043/01_image.json`] },
        historicalCg: [`${R}/ship/full/0001_5865_oldkey.png`]
    }));
    const res = await runCli([
        '--mode', 'sync', '--pin-base', '--base', baseDir, '--target', targetDir, '--start2-file', start2Path,
        '--categories', 'map,ship', '--include-events', '--include-historical-cg', '--event-catalog', customCatPath,
        '--report-json', reportPath, '--max-retries', '0'
    ], { stdout: { write() {} }, stderr: { write() {} } });
    assert.equal(res.exitCode, 0, res.error);
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    assert.equal(report.chainValidation.ok, true);
    const infoReceipt = report.receipts.find(r => r.urlPath === `${R}/map/043/01_info.json`);
    assert.equal(infoReceipt.sha256, createHash('sha256').update(payload).digest('hex'));
    assert.ok(report.receipts.some(r => r.urlPath === `${R}/map/043/01_image.png`));
    assert.ok(report.receipts.some(r => r.urlPath === `${R}/ship/full/0001_5865_oldkey.png`));
});

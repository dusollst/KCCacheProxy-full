const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildManifest, getResourceSuffix, getResourcePath, getVoiceFilename, normalizeStart2, CATEGORIES } =
    require('../src/sync/manifest-builder');
const { extractRulesFromMainJs } = require('../src/sync/mainjs-extract');

const sampleCache = process.env.KCCP_TEST_BASE_DIR || '';
const sampleStart2 = process.env.KCCP_TEST_START2_FILE || '';
const R = '/kcs2/resources';
const graph = (id, options = {}) => ({
    api_id: id, api_sortno: id, api_boko_d: [1, 1], api_battle_n: [1, 1],
    api_version: ['1'], api_filename: `ship${id}`, ...options
});
const equip = (id, icon = 0) => ({ api_id: id, api_version: id === 589 ? '2' : '1', api_type: [0, 0, 0, 0, icon] });
const shipGraphs = [
    graph(1), graph(73, { api_version: ['75'] }), graph(136), graph(174, { api_sortno: 73, api_version: ['76'] }),
    graph(546, { api_version: ['22', '21', '9'] }), graph(750, { api_version: ['8'] }),
    graph(911), graph(913), graph(916, { api_version: ['78'] }),
    graph(951, { api_sp_flag: '1', api_filename: 'uocopczppbln', api_version: ['37'] }),
    graph(2317, { api_boko_d: undefined, api_sp_flag: 1, api_filename: 'profykfzxdws' }),
    graph(2318, { api_boko_d: undefined }),
    ...[5026, 5256, 5358, 6388].map(id => graph(id, { api_boko_d: undefined, api_battle_n: undefined })),
    graph(70, { api_sortno: 0 })
];
const aftershipIds = { 73: '174', 136: '911', 911: '916' };
const start2 = {
    api_mst_shipgraph: shipGraphs,
    api_mst_ship: shipGraphs.map(({ api_id }) => ({
        api_id, api_name: `ship ${api_id}`, api_voicef: api_id === 546 ? 7 : 0,
        ...(aftershipIds[api_id] && { api_aftershipid: aftershipIds[api_id] })
    })),
    api_mst_slotitem: [equip(42), equip(496), equip(525, 4), equip(526, 4), equip(589, 63), equip(1551, 21)],
    api_mst_furniture: [
        { api_id: 8, api_active_flag: 0 },
        { api_id: 230, api_active_flag: 1, api_version: '98' },
        { api_id: 681, api_active_flag: '1', api_version: '20', api_outside_id: 13 }
    ],
    api_mst_mapinfo: [
        { api_id: 11, api_maparea_id: 1, api_no: 1 },
        { api_id: 15, api_maparea_id: 1, api_no: 5, api_required_defeat_count: 3 }
    ],
    api_mst_useitem: [
        { api_id: 2, api_name: 'item' }, { api_id: 10, api_name: 'excluded' },
        { api_id: 20, api_name: '' }, { api_id: 40, api_name: 'item' }, { api_id: 80, api_name: 'item' }
    ],
    api_mst_mapbgm: [{ api_moving_bgm: 0, api_map_bgm: [999, 0], api_boss_bgm: [2, 0] }],
    api_mst_bgm: [{ api_id: 999 }]
};
const options = {
    start2, gameVersion: '6.3.6.0',
    versions: { common: '6.3.2.1', map: '6.2.0.0', resources: { map: { 15: 7 }, friendly_panel: '12' } }
};
const byPath = items => new Map(items.map(item => [item.urlPath, item]));

test('normalizes wrapped and unwrapped start2 and reproduces the upstream suffix formulas', () => {
    assert.equal(normalizeStart2(start2), start2);
    assert.equal(normalizeStart2({ api_data: start2 }), start2);
    assert.equal(getResourceSuffix(525, 'slot_item_up2'), '5981');
    assert.equal(getResourcePath(2317, 'ship', 'banner3_dmg_b', 'png'), `${R}/ship/banner3_dmg/2317_b_5643.png`);
    assert.equal(getResourcePath(230, 'furniture', 'movable/wd', 'json'), `${R}/furniture/movable/wd/230_3706.json`);
    assert.equal(getVoiceFilename(1, 1), 139081);
    assert.equal(getVoiceFilename(546, 900), 900);
});

function assertHeadPaths(items) {
    const paths = byPath(items);
    for (const directory of [
        'ship/full_animation/0951_8344_uocopczppbln',
        'ship/full_animation_dmg/0951_7175_uocopczppbln'
    ]) {
        for (const ext of ['_data.json', '.json', '.png']) assert.ok(paths.has(`${R}/${directory}${ext}`), directory + ext);
    }
    for (const file of [
        'ship/banner_dmg/2317_b_6763.png', 'ship/banner_g_dmg/2317_b_1980.png',
        'ship/banner3_dmg/2317_b_5643.png', 'ship/banner3_g_dmg/2317_b_6763.png',
        'ship/banner3_dmg/2317_5643.png', 'ship/special/0546_7926.png',
        'ship/special/0911_9721.png', 'ship/special/0913_5587.png',
        'slot/item_up2/0525_5981.png', 'slot/item_on2/0525_4832.png',
        'slot/item_up2/0526_7326.png', 'slot/item_on2/0526_5421.png',
        'plane/063.png', 'plane/r063.png', 'furniture/outside/window_bg_9-1.png',
        'furniture/outside/window_bg_13-1.png', 'voice/titlecall_1/103.mp3', 'voice/titlecall_2/064.mp3'
    ]) assert.ok(paths.has(`${R}/${file}`), file);
    return paths;
}

test('emits the exact verified ship, slot, plane, furniture and titlecall paths', () => {
    const { items } = buildManifest(options);
    const paths = assertHeadPaths(items);
    const animation = `${R}/ship/full_animation/0951_8344_uocopczppbln_data.json`;
    assert.deepEqual(paths.get(animation), {
        url: `https://w15p.kancolle-server.com${animation}?version=37`, urlPath: animation, version: '?version=37',
        category: 'ship', subtype: 'full_animation_data', entityId: 951, expected404Reason: null
    });
    assert.equal(paths.get(`${R}/ship/full/0750_2655_ship750.png`).version, '?version=8');
    assert.equal(paths.get(`${R}/slot/item_up2/0525_5981.png`).version, '');
    assert.equal(paths.get(`${R}/slot/item_up/0589_1974.png`).version, '?version=2');
    assert.ok(paths.has(`${R}/slot/airunit_fairy/0589_3991.png`));
    assert.equal(paths.get(`${R}/furniture/movable/681_9417.json`).version, '?version=20');
    assert.ok(paths.has(`${R}/furniture/movable/681_9417.png`));
    assert.equal(paths.get(`${R}/furniture/movable/wd/230_3706.json`).version, '?version=98');
    assert.equal(paths.get(`${R}/furniture/scripts/230_8071.json`).version, '?version=98');
    assert.ok(paths.has(`${R}/plane/e017.png`));
    assert.ok(paths.has(`${R}/plane/e021.png`));
    assert.ok(!items.some(i => (i.entityId === 42 && i.subtype === 'item_character') ||
        (i.entityId === 496 && i.subtype === 'item_up')));
});

test('uses specific album branches and narrowly classifies optional ship resources', () => {
    const { items } = buildManifest({ ...options, categories: ['ship'] });
    const paths = byPath(items);
    const types = id => items.filter(item => item.entityId === id).map(item => item.subtype).sort();
    assert.deepEqual(types(5026), ['character_full', 'character_up']);
    assert.deepEqual(types(5256), ['character_full', 'character_full_dmg', 'character_up', 'character_up_dmg']);
    assert.deepEqual(types(6388), ['card', 'character_full', 'character_full_dmg', 'character_up', 'character_up_dmg']);
    assert.equal(paths.get(`${R}/ship/card/6388_8990.png`).expected404Reason, null);
    assert.equal(paths.get(`${R}/ship/character_full_dmg/6388_8990.png`).expected404Reason, null);
    assert.equal(items.find(i => i.entityId === 6388 && i.subtype === 'character_up_dmg').expected404Reason, 'seasonal_dmg_optional');
    assert.deepEqual(types(5358), []);
    assert.deepEqual(types(70), []);
    assert.equal(paths.get(`${R}/ship/album_status/0073_2154.png`).expected404Reason, 'shared_album_slot');
    assert.equal(paths.get(`${R}/ship/album_status/0174_9088.png`).expected404Reason, null);
    assert.equal(paths.get(`${R}/ship/album_status/0750_6465.png`).expected404Reason, null);
    assert.equal(paths.get(`${R}/ship/special/0546_7926.png`).expected404Reason, null);
    assert.equal(items.find(i => i.entityId === 546 && i.subtype === 'special_dmg').expected404Reason, 'special_dmg_optional');
    assert.equal(paths.get(`${R}/ship/banner_dmg/2317_6763.png`)?.expected404Reason, 'abyssal_dmg_optional');
    assert.equal(paths.get(`${R}/ship/banner_dmg/2317_b_6763.png`).expected404Reason, null);
    assert.equal(items.find(i => i.entityId === 2318 && i.subtype === 'banner_dmg')?.expected404Reason, 'abyssal_dmg_optional');
    assert.ok(!items.some(i => i.entityId === 2317 && ['full_dmg', 'banner_d'].includes(i.subtype)));
    assert.ok(!types(2318).includes('banner3_dmg_b'));
    const probes = byPath(buildManifest({ ...options, shipIds: [2317], categories: ['ship'], includeAbyssalArmorBreakD: true }).items);
    for (const file of ['banner/2317_d_4908.png', 'banner_g_dmg/2317_d_1980.png', 'full/2317_d_7896_profykfzxdws.png']) {
        assert.equal(probes.get(`${R}/ship/${file}`).expected404Reason, 'optional_hasai_d');
    }
});

test('only secondary remodels with a remodeled predecessor mark the album status optional', () => {
    const master = {
        api_mst_shipgraph: [graph(746), graph(750)],
        api_mst_ship: [
            { api_id: 488, api_aftershipid: '750', api_getmes: '<br>' },
            { api_id: 1044, api_aftershipid: '746', api_getmes: 'Ship introduction' },
            { api_id: 746, api_sortno: 1746, api_name: 'Kiri Kai' },
            { api_id: 750, api_sortno: 1750, api_name: 'Yura Kai Ni Tei' }
        ]
    };
    const { items } = buildManifest({ ...options, start2: master, categories: ['ship'], shipIds: [746, 750] });
    const album = id => items.find(i => i.entityId === id && i.subtype === 'album_status');
    assert.equal(album(750).expected404Reason, 'shared_album_slot');
    assert.equal(album(746).expected404Reason, null);
});

test('places special remodel assets on the pre- and post-remodel IDs even with ship filters', () => {
    const opts = { ...options, categories: ['ship'] };
    const { items } = buildManifest(opts);
    const paths = byPath(items);
    const remodel = `${R}/ship/sp_remodel`;
    assert.deepEqual(items.filter(i => i.entityId === 73 && i.urlPath.startsWith(`${remodel}/`)).map(i => i.urlPath),
        [`${remodel}/text_remodel_mes/0073_2883.png`]);
    assert.equal(paths.get(`${remodel}/text_remodel_mes/0073_2883.png`).version, '?version=75');
    assert.ok(!paths.has(`${remodel}/animation_key/0073_remodel.json`));
    assert.ok(!paths.has(`${remodel}/animation_key/0001_remodel.json`));
    for (const file of ['full_x2/0174_5074.png', 'text_class/0174_3929.png', 'text_name/0174_8339.png']) {
        assert.equal(paths.get(`${remodel}/${file}`)?.expected404Reason, null, file);
    }
    assert.equal(paths.get(`${remodel}/silhouette/0174_1158.png`)?.expected404Reason, 'sp_remodel_optional');
    assert.equal(paths.get(`${remodel}/animation_key/0174_remodel.json`)?.version, '?version=76');

    assert.ok(paths.has(`${remodel}/text_remodel_mes/0911_1387.png`));
    assert.ok(paths.has(`${remodel}/full_x2/0911_6022.png`));
    assert.ok(paths.has(`${remodel}/animation_key/0911_remodel.json`));
    const filtered = byPath(buildManifest({ ...opts, shipIds: [916] }).items);
    assert.equal(filtered.get(`${remodel}/animation_key/0916_remodel.json`)?.version, '?version=78');
    assert.ok(filtered.has(`${remodel}/full_x2/0916_1306.png`));
    assert.ok(![...filtered.values()].some(i => i.subtype === 'sp_remodel/text_remodel_mes'));
});

test('builds core, gadget, static, UI, panels, world, map, use item and sound collections', () => {
    const { items } = buildManifest({ ...options, serverOrigin: 'https://w15p.kancolle-server.com:8443/', gadgetOrigin: 'http://localhost:1234/' });
    const p = byPath(items);
    assert.equal(p.get('/gadget_html5/js/kcs_const.js').url, 'http://localhost:1234/gadget_html5/js/kcs_const.js');
    assert.equal(p.get('/kcs2/version.json').version, '?6.3.6.0');
    assert.equal(p.get('/kcs2/js/main.js').version, '?version=6.3.6.0');
    assert.equal(p.get('/gadget_html5/script/jquery.min.js').category, 'gadget');
    assert.equal(buildManifest({ categories: ['gadget'] }).items.length, 12);
    assert.equal(p.get('/kcs2/css/fonts.css').category, 'static');
    assert.equal(p.get('/kcs2/img/common/common_selectable_event_reward.json').version, '?version=6.3.2.1');
    assert.equal(p.get('/kcs2/img/common/bg_map/bg_y.png').version, '?version=6.2.0.0');
    assert.equal(p.get('/kcs2/img/tutorial/tutorial_main.json').version, '');
    assert.equal(p.get(`${R}/friendly_panel/ship_image.json`).version, '?version=12');
    assert.equal(p.get(`${R}/friendly_panel/ship_image.json`).expected404Reason, null);
    assert.equal(p.get(`${R}/setsubun_panel/ship_image.json`).expected404Reason, 'panel_inactive');
    for (const variant of ['t', 's', 'l']) assert.ok(p.has(`${R}/world/15p_ver_com_${variant}.png`));
    assert.ok(!p.has(`${R}/world/w15p_kancolle-server_com_t.png`));
    const local = buildManifest({ categories: ['world'], serverOrigin: 'http://localhost:9988' });
    assert.ok(byPath(local.items).has(`${R}/world/localhost_t.png`));
    for (const file of ['01.png', '01_info.json', '01_image.json', '01_image.png']) assert.ok(p.has(`${R}/map/001/${file}`));
    assert.equal(p.get(`${R}/gauge/00105.json`).version, '?version=7');
    assert.ok(!p.has(`${R}/gauge/00101.json`));
    assert.ok(p.has(`${R}/useitem/card_/002.png`));
    assert.ok(!p.has(`${R}/useitem/card/002.png`));
    assert.ok(!p.has(`${R}/useitem/card_/010.png`));
    assert.ok(p.has(`${R}/useitem/card/080.png`));
    assert.ok(!p.has(`${R}/useitem/card_/080.png`));
    assert.ok(p.has(`${R}/bgm/battle/999_8202.mp3`));
    assert.ok(p.has(`${R}/bgm/port/999_4043.mp3`));
    assert.ok(!items.some(i => i.category === 'bgm' && i.subtype === 'battle' && [0, 24].includes(i.entityId)));
    assert.ok(p.has(`${R}/se/120.mp3`));
    assert.ok(!p.has(`${R}/se/119.mp3`));
});

test('preserves voice query versions and enables only the requested friend-fleet lines', () => {
    const opts = { ...options, categories: ['voice'], shipIds: [546, 911] };
    const { items } = buildManifest(opts);
    const voices = byPath(items);
    for (const id of [546, 911]) {
        assert.equal(voices.get(`/kcs/sound/kcship${id}/900.mp3`).expected404Reason, null);
        for (const line of [901, 902, 903]) {
            assert.equal(voices.get(`/kcs/sound/kcship${id}/${line}.mp3`).expected404Reason, 'special_voice_optional');
        }
    }
    const versionFor = line => voices.get(`/kcs/sound/kcship546/${getVoiceFilename(546, line)}.mp3`).version;
    assert.equal(versionFor(1), '?version=21');
    assert.equal(versionFor(2), '?version=9');
    assert.equal(versionFor(129), '?version=21');
    assert.equal(versionFor(53), '?version=21');
    const withFriends = buildManifest({ ...opts, includeFriendVoices: true }).items;
    assert.deepEqual(withFriends.filter(i => !voices.has(i.urlPath) && i.entityId === 546).map(i => Number(i.urlPath.match(/\/(\d+)\.mp3$/)[1])),
        [141, 241, 142, 242, 342, 143, 243, 343, 144, 244, 344, 145, 245, 146, 246, 147, 247, 148, 248]);
});

test('applies category and entity filters with deterministic pathname deduplication', () => {
    const filters = {
        ...options, start2: { api_data: start2 }, categories: new Set(['ship', 'voice', 'slot', 'plane', 'furniture']),
        shipIds: [951], equipIds: [589], furnitureIds: [230]
    };
    const { items, countsByCategory } = buildManifest(filters);
    assert.deepEqual(buildManifest(filters), { items, countsByCategory });
    assert.deepEqual(Object.keys(countsByCategory), ['ship', 'slot', 'plane', 'furniture', 'voice']);
    assert.equal(Object.values(countsByCategory).reduce((sum, count) => sum + count, 0), items.length);
    const ids = category => [...new Set(items.filter(i => i.category === category).map(i => i.entityId))];
    assert.deepEqual(ids('ship'), [951]);
    assert.deepEqual(ids('voice'), [951]);
    assert.deepEqual(ids('slot'), [589]);
    assert.deepEqual(ids('furniture').filter(id => id !== null), [230]);
    assert.deepEqual(items.filter(i => i.category === 'plane').map(i => i.urlPath), [`${R}/plane/063.png`, `${R}/plane/r063.png`]);
    assert.deepEqual(buildManifest({ ...filters, categories: ['plane'], equipIds: [1551] }).items.map(i => i.urlPath), [`${R}/plane/e021.png`]);
    const all = buildManifest(options);
    assert.deepEqual(Object.keys(all.countsByCategory), CATEGORIES);
    assert.equal(byPath(all.items).size, all.items.length);
    for (const item of all.items) {
        const url = new URL(item.url);
        assert.equal(url.search, item.version);
        assert.equal(url.pathname, item.urlPath);
    }
});

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const mainPath = sampleCache ? path.join(sampleCache, 'kcs2/js/main.js') : '';
const versionPath = sampleCache ? path.join(sampleCache, 'kcs2/version.json') : '';

test('combines real client rules and version queries with the path fixtures', {
    skip: (!mainPath || !fs.existsSync(mainPath) || !fs.existsSync(versionPath)) && 'Set KCCP_TEST_BASE_DIR to run against a real cache'
}, t => {
    const rules = extractRulesFromMainJs(fs.readFileSync(mainPath, 'utf8'));
    assert.equal(rules.extractedLive, true);
    const { items, countsByCategory } = buildManifest({ ...options, versions: readJson(versionPath), rules });
    const paths = assertHeadPaths(items);
    const cachedIndex = path.join(sampleCache, 'cached.json');
    if (fs.existsSync(cachedIndex)) {
        const cache = readJson(cachedIndex);
        for (const file of ['/kcs2/version.json', '/kcs2/img/title/02.png', `${R}/furniture/scripts/230_8071.json`]) {
            assert.equal(paths.get(file).version, cache[file].version, file);
        }
    }
    t.diagnostic(`Synthetic start2 with real client: ${JSON.stringify(countsByCategory)}`);
});

test('builds and counts the real start2 payload with real client rules when available', t => {
    if (!sampleStart2 || !fs.existsSync(sampleStart2) || !mainPath || !fs.existsSync(mainPath) || !fs.existsSync(versionPath)) {
        return t.skip('Set KCCP_TEST_START2_FILE and KCCP_TEST_BASE_DIR to run against real master data');
    }
    const data = normalizeStart2(readJson(sampleStart2));
    if (!data.api_mst_shipgraph?.length || !data.api_mst_slotitem?.length) {
        return t.skip('Provided start2 file does not contain master-data rows');
    }
    const rules = extractRulesFromMainJs(fs.readFileSync(mainPath, 'utf8'));
    assert.equal(rules.extractedLive, true);
    const { items, countsByCategory } = buildManifest({ ...options, start2: data, versions: readJson(versionPath), rules });
    assertHeadPaths(items);
    assert.equal(byPath(items).size, items.length);
    t.diagnostic(`Real start2: ${JSON.stringify(countsByCategory)}`);
});

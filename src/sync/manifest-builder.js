const assets = require('../proxy/preloader/assets.json');
const staticUrls = require('../proxy/preloader/urls.json');
const fallback = require('../proxy/preloader/extra-manifest.json');
const defaultEventCatalog = require('../proxy/preloader/event-catalog.json');

const CATEGORIES = Object.freeze([
    'core', 'gadget', 'static', 'ui', 'panels', 'world', 'map', 'useitem',
    'ship', 'slot', 'plane', 'furniture', 'titlecall', 'bgm', 'se', 'voice'
]);
const RESOURCES = '/kcs2/resources';
const GADGET_SCRIPTS = ['cda', 'const', 'content', 'global', 'inspection', 'login', 'options', 'payment'];
const GADGET_LIBRARIES = ['cookie', 'jquery.min', 'jss', 'rollover'];
const FRIENDLY_SHIP_TYPES = [
    'card', 'card_dmg', 'banner', 'banner_dmg', 'banner_g_dmg', 'banner2', 'banner2_dmg', 'banner2_g_dmg',
    'character_full', 'character_full_dmg', 'character_up', 'character_up_dmg',
    'power_up', 'power_up_dmg', 'remodel', 'remodel_dmg', 'supply_character', 'supply_character_dmg', 'album_status'
];
const ENEMY_SHIP_TYPES = ['banner', 'banner_g_dmg', 'banner3', 'banner3_g_dmg'];
const BREAK_SHIP_TYPES = ['banner_dmg_b', 'banner_g_dmg_b', 'banner3_dmg_b', 'banner3_g_dmg_b', 'banner3_dmg'];
const REMODEL_POST_TYPES = ['full_x2', 'text_class', 'text_name', 'silhouette'];
const DEAD_SEASONAL = new Set([5358, 5433, 5434, 5435, 5439, 5440, 5441, 5446]);
const VERIFIED_SEASONAL_DAMAGE = new Set(['6388:character_full_dmg']);
const SLOT_TYPES = ['card', 'card_t', 'item_character', 'item_on', 'item_up', 'remodel', 'statustop_item'];
const AIRUNIT_TYPES = ['airunit_fairy', 'airunit_banner', 'airunit_name'];
const MISSING_FURNITURE = new Set([8, 43, 62, 121, 131, 134, 150, 153, 163, 167, 169, 173, 177, 190, 191]);
const MISSING_USE_ITEMS = new Set([2, 10, 44, 50, 53, 76, 103]);
const EXTRA_USE_ITEM_CARD_ = new Set([
    49, 51, 52, 54, 57, 58, 59, 60, 64, 65, 68, 70, 71, 73, 74, 75, 77, 78,
    90, 91, 92, 94, 95, 96, 97, 98, 99, 100, 101, 102, 104, 105
]);
const REGULAR_MAP_EXPANSIONS = { '5-6': [18, 20, 36], '7-2': [10], '7-3': [9], '7-5': [14, 22] };
const REGULAR_EXTRA_GAUGES = { '5-6': [2, 3], '7-2': [2], '7-3': [2], '7-5': [2, 3] };
const TUTORIAL_VOICES = ['021', '022', '023_a', '024', '025', '026_a', '027', '028', '029', '030', '031', '032_a', '033', '034', '035'];
const MISSING_SE = new Set([119, 232, 233, 234, 236, 251, 259, 260, 261, 262, 263]);
const BASE_VOICE_LINES = [1, 25, 2, 3, 4, 28, 24, 8, 13, 9, 10, 26, 27, 11, 12, 5, 7, 14, 15, 16, 18, 17, 23, 19, 20, 21, 22];
const REPAIR_VOICE_SHIPS = new Set([56, 160, 224, 65, 194, 268, 114, 200, 290, 123, 142, 295, 126, 398, 127, 399, 135, 304, 136, 418, 496]);
const FRIEND_VOICE_LINES = [141, 241, 142, 242, 342, 143, 243, 343, 144, 244, 344, 145, 245, 146, 246, 147, 247, 148, 248];

// v3.1.5 SuffixUtil and voice filename tables from src/proxy/preload.js.
const resource = [6657, 5699, 3371, 8909, 7719, 6229, 5449, 8561, 2987, 5501, 3127, 9319, 4365, 9811, 9927, 2423, 3439, 1865, 5925, 4409, 5509, 1517, 9695, 9255, 5325, 3691, 5519, 6949, 5607, 9539, 4133, 7795, 5465, 2659, 6381, 6875, 4019, 9195, 5645, 2887, 1213, 1815, 8671, 3015, 3147, 2991, 7977, 7045, 1619, 7909, 4451, 6573, 4545, 8251, 5983, 2849, 7249, 7449, 9477, 5963, 2711, 9019, 7375, 2201, 5631, 4893, 7653, 3719, 8819, 5839, 1853, 9843, 9119, 7023, 5681, 2345, 9873, 6349, 9315, 3795, 9737, 4633, 4173, 7549, 7171, 6147, 4723, 5039, 2723, 7815, 6201, 5999, 5339, 4431, 2911, 4435, 3611, 4423, 9517, 3243];
const workingDiffs = [
    2475, 6547, 1471, 8691, 7847, 3595, 1767, 3311, 2507,
    9651, 5321, 4473, 7117, 5947, 9489, 2669, 8741, 6149,
    1301, 7297, 2975, 6413, 8391, 9705, 2243, 2091, 4231,
    3107, 9499, 4205, 6013, 3393, 6401, 6985, 3683, 9447,
    3287, 5181, 7587, 9353, 2135, 4947, 5405, 5223, 9457,
    5767, 9265, 8191, 3927, 3061, 2805, 3273, 7331
];
const key = type => type.split('').reduce((sum, char) => sum + char.charCodeAt(0), 0);
const pad = (id, size) => String(id).padStart(size, '0');
const versionQuery = version => version ? `?version=${version}` : '';
const changedVersion = version => String(version) === '1' ? '' : versionQuery(version);
const range = (first, last) => Array.from({ length: last - first + 1 }, (_, index) => first + index);
const positiveIds = ids => [...new Set(ids.map(Number).filter(id => id > 0))].sort((a, b) => a - b);

function getResourceSuffix(id, type) {
    const number = Number(id);
    return (17 * (number + 7) * resource[(key(type) + number * type.length) % 100] % 8973 + 1000).toString();
}

function getResourcePath(id, group, type, ext = 'png', filename = '') {
    const state = type.endsWith('_b') || type.endsWith('_d') ? type.slice(-2) : '';
    const directory = state ? type.slice(0, -2) : type;
    const hashType = group === 'furniture' && directory === 'movable/wd' ? 'furniture_movable_wd' : `${group}_${directory}`;
    const width = group === 'ship' || group === 'slot' ? 4 : 3;
    const assetKey = filename ? `_${filename}` : '';
    const extension = /^[._]/.test(ext) ? ext : `.${ext}`;
    return `${RESOURCES}/${group}/${directory}/${pad(id, width)}${state}_${getResourceSuffix(id, hashType)}${assetKey}${extension}`;
}

function getVoiceFilename(shipId, line) {
    return line <= 53 ? 100000 + 17 * (Number(shipId) + 7) * workingDiffs[line - 1] % 99173 : Number(line);
}

function normalizeStart2(start2) {
    return start2?.api_data ?? start2 ?? {};
}

function sharedAlbumSlot(graph, master, masters, shipGraphs, predecessors) {
    const bookNo = master.api_book_no;
    if (bookNo != null && Number(bookNo) === 0) return true;
    const sort = Number(master.api_sortno ?? graph.api_sortno);
    if (sort >= 1000 && predecessors.get(Number(master.api_id))?.some(pre => pre.api_getmes === '<br>')) return true;

    // Only infer a shared slot for a linked remodel with matching album or sort data.
    const nextId = Number(master.api_aftershipid);
    const next = masters.get(nextId);
    const nextGraph = shipGraphs.get(nextId);
    if (!next || !nextGraph?.api_boko_d || Number(nextGraph.api_sortno) === 0) return false;
    if (bookNo != null && next.api_book_no != null) return Number(bookNo) === Number(next.api_book_no);
    return sort > 0 && sort === Number(next.api_sortno ?? nextGraph.api_sortno);
}

function addShips(add, { graphs, masters, shipGraphs, rules, includeAbyssalArmorBreakD }) {
    const special = new Set(rules.specialCgShipIds || []);
    const remodelPre = new Set(rules.spRemodelShipIds || []);
    const remodelPost = new Set();
    const predecessors = new Map();
    for (const pre of masters.values()) {
        const postId = Number(pre.api_aftershipid);
        if (!(postId > 0)) continue;
        if (!predecessors.has(postId)) predecessors.set(postId, []);
        predecessors.get(postId).push(pre);
    }
    for (const preId of remodelPre) {
        const postId = Number(masters.get(preId)?.api_aftershipid);
        if (postId > 0) remodelPost.add(postId);
    }
    for (const graph of graphs) {
        const id = Number(graph.api_id);
        const { api_filename: filename, api_boko_d: friendly, api_battle_n: battle } = graph;
        if (friendly && Number(graph.api_sortno) === 0) continue;
        const version = changedVersion(graph.api_version?.[0]);
        const ship = (type, { ext = 'png', keyed = false, subtype = type, reason = null } = {}) => {
            if (!keyed || filename) add(getResourcePath(id, 'ship', type, ext, keyed ? filename : ''), subtype, id, version, reason);
        };

        if (!battle) {
            if (DEAD_SEASONAL.has(id)) continue;
            const album = rules.specificAlbumImageLists?.[id];
            const types = album?.typeList || ['card', 'character_full', 'character_up'];
            for (const type of types) ship(type);
            if (album?.hasTaiha) {
                for (const type of types) ship(`${type}_dmg`);
            } else if (!album) {
                for (const type of ['character_full_dmg', 'character_up_dmg']) {
                    const reason = VERIFIED_SEASONAL_DAMAGE.has(`${id}:${type}`) ? null : 'seasonal_dmg_optional';
                    ship(type, { reason });
                }
            }
            continue;
        }

        const master = masters.get(id);
        if (!master?.api_name) continue;
        const flagged = Number(graph.api_sp_flag) === 1;
        ship('full', { keyed: true });
        if (!friendly) {
            for (const type of ENEMY_SHIP_TYPES) ship(type);
            ship('banner_dmg', { reason: 'abyssal_dmg_optional' });
            if (flagged) for (const type of BREAK_SHIP_TYPES) ship(type);
            if (includeAbyssalArmorBreakD) {
                for (const type of ['banner_d', 'banner_g_dmg_d', 'full_d']) {
                    ship(type, { keyed: type === 'full_d', reason: 'optional_hasai_d' });
                }
            }
            continue;
        }

        for (const type of FRIENDLY_SHIP_TYPES) {
            const reason = type === 'album_status' && sharedAlbumSlot(graph, master, masters, shipGraphs, predecessors) ? 'shared_album_slot' : null;
            ship(type, { reason });
        }
        ship('full_dmg', { keyed: true });
        if (flagged) {
            for (const type of ['full_animation', 'full_animation_dmg']) {
                ship(type, { ext: '_data.json', keyed: true, subtype: `${type}_data` });
                ship(type, { ext: 'json', keyed: true });
                ship(type, { keyed: true });
            }
        }
        if (special.has(id)) {
            ship('special');
            ship('special_dmg', { reason: 'special_dmg_optional' });
        }
        if (remodelPre.has(id)) ship('sp_remodel/text_remodel_mes');
        if (remodelPost.has(id)) {
            for (const type of REMODEL_POST_TYPES) {
                ship(`sp_remodel/${type}`, { reason: type === 'silhouette' ? 'sp_remodel_optional' : null });
            }
            add(`${RESOURCES}/ship/sp_remodel/animation_key/${pad(id, 4)}_remodel.json`, 'animation_key', id, version);
        }
    }
}

function addVoices(add, { graphs, masters, rules, shipIds, includeFriendVoices }) {
    if (shipIds == null) {
        for (const file of TUTORIAL_VOICES) add(`${RESOURCES}/voice/tutorial/${file}.mp3`, 'tutorial');
    }
    const special = new Set(rules.specialCgShipIds || []);
    for (const graph of graphs) {
        const id = Number(graph.api_id);
        const { api_filename: filename } = graph;
        if (Number(graph.api_sortno) === 0 || !graph.api_battle_n || !graph.api_boko_d || !filename) continue;
        const master = masters.get(id);
        if (!master) continue;

        const lines = [...BASE_VOICE_LINES];
        const flags = Number(master.api_voicef || 0);
        if (flags & 1) lines.push(29);
        if (flags & 4) lines.push(129);
        if (flags & 2) lines.push(...range(30, 53));
        if (special.has(id)) lines.push(900, 901, 902, 903);
        if (id === 432 || id === 353) lines.push(917, 918);
        if (REPAIR_VOICE_SHIPS.has(id)) lines.push(6);
        if (includeFriendVoices) lines.push(...FRIEND_VOICE_LINES);

        for (const line of lines) {
            const version = changedVersion(graph.api_version?.[line === 2 || line === 3 ? 2 : 1]);
            const reason = line >= 901 && line <= 903 ? 'special_voice_optional' : null;
            add(`/kcs/sound/kc${filename}/${getVoiceFilename(id, line)}.mp3`, `line_${line}`, id, version, reason);
        }
    }
}

function offSeasonUiReason(category, file, eventConst, includeEvents) {
    if (includeEvents || !eventConst || !Object.keys(eventConst).length) return null;
    if (eventConst.AREA_ID === -1) {
        if (category === 'common' && /^common_(?:event|selectable_event_reward)\./.test(file)) return 'event_inactive';
        if (category === 'sally' && /^(?:event_maesetsu\/|sally_event|sally_strategymap)/.test(file)) return 'event_inactive';
        if (category === 'battle_result' && /^battle_result_(?:event_|landing_)/.test(file)) return 'event_inactive';
    }
    if (eventConst.HALLOWEEN === false && /(?:item_ilist|remodel)_pumpkin\./.test(file)) return 'event_inactive';
    if (eventConst.TERUTERU_BOZU === false && /item_ilist_teruterubozu\./.test(file)) return 'event_inactive';
    if (eventConst.SANMA === false && /battle_result_sanma_fes\./.test(file)) return 'event_inactive';
    return null;
}

const emitters = {
    core(add, { gameVersion }) {
        add('/gadget_html5/js/kcs_const.js', 'kcs_const');
        add('/kcs2/version.json', 'version', null, gameVersion ? `?${gameVersion}` : '');
        add('/kcs2/js/main.js', 'main', null, versionQuery(gameVersion));
    },
    gadget(add) {
        for (const name of GADGET_SCRIPTS) add(`/gadget_html5/js/kcs_${name}.js`, 'js');
        for (const name of GADGET_LIBRARIES) add(`/gadget_html5/script/${name}.js`, 'script');
    },
    static(add) {
        for (const url of staticUrls) add(`/${url}`, 'static');
    },
    ui(add, { versions, rules, includeEvents }) {
        for (const source of [assets, rules.uiAssets || {}]) {
            for (const [category, files] of Object.entries(source)) {
                const version = changedVersion(versions[category]);
                for (const file of files) {
                    add(`/kcs2/img/${category}/${file}`, category, null, version, offSeasonUiReason(category, file, rules.eventConst, includeEvents));
                }
            }
        }
        for (const file of ['bg_h.png', 'bg_y.png']) {
            add(`/kcs2/img/common/bg_map/${file}`, 'bg_map', null, changedVersion(versions.map));
        }
    },
    panels(add, { versions, rules, includeEvents }) {
        for (const panel of rules.panels || []) {
            const version = changedVersion(versions.resources?.[panel]);
            const reason = !includeEvents && !version ? 'panel_inactive' : null;
            add(`${RESOURCES}/${panel}/ship_image.json`, panel, null, version, reason);
        }
    },
    world(add, { hostname }) {
        const world = hostname.includes('.') ? hostname.split('.').map(part => ('00' + part).slice(-3)).join('_') : hostname;
        for (const size of ['t', 's', 'l']) add(`${RESOURCES}/world/${world}_${size}.png`, size);
    },
    map(add, { data, versions }) {
        for (const map of data.api_mst_mapinfo || []) {
            const { api_maparea_id: area, api_no: no } = map;
            const id = Number(area) * 10 + Number(no);
            const version = changedVersion(versions.resources?.map?.[id]);
            const directory = `${RESOURCES}/map/${pad(area, 3)}/${pad(no, 2)}`;
            for (const [ext, subtype] of [['.png', 'map'], ['_info.json', 'info'], ['_image.json', 'image_json'], ['_image.png', 'image_png']]) {
                add(directory + ext, subtype, id, version);
            }
            for (const spots of REGULAR_MAP_EXPANSIONS[`${area}-${no}`] || []) {
                add(`${directory}_info${spots}.json`, 'info_phase', id, version);
                add(`${directory}_image${spots}.json`, 'image_phase_json', id, version);
                add(`${directory}_image${spots}.png`, 'image_phase_png', id, version);
            }
            const gaugeCount = Math.max(Number(map.api_gauge_num || 0), ...(REGULAR_EXTRA_GAUGES[`${area}-${no}`] || [0]));
            if (map.api_required_defeat_count != null || map.api_max_maphp != null || gaugeCount > 0) {
                const stem = `${RESOURCES}/gauge/${pad(area, 3)}${pad(no, 2)}`;
                const extraE = Number(map.api_gauge_type_e) === 2;
                for (let n = 1; n <= Math.max(1, gaugeCount); n++) {
                    const key = n > 1 ? `${stem}_${n}` : stem;
                    add(`${key}.json`, 'gauge', id, version);
                    if (extraE) add(`${key}_e.json`, 'gauge', id, version);
                }
            }
        }
    },
    useitem(add, { data }) {
        for (const item of data.api_mst_useitem || []) {
            const id = Number(item.api_id);
            if (!item.api_name) continue;
            if (!MISSING_USE_ITEMS.has(id)) add(`${RESOURCES}/useitem/card/${pad(id, 3)}.png`, 'card', id);
            if ((id < 49 && id !== 10) || EXTRA_USE_ITEM_CARD_.has(id)) add(`${RESOURCES}/useitem/card_/${pad(id, 3)}.png`, 'card_', id);
        }
    },
    ship: addShips,
    slot(add, { equips, rules }) {
        const extras = new Set(rules.addImageSlotIds || []);
        const excluded = new Set((rules.excludeSlotResources || []).map(({ type, mst_id }) => `${mst_id}:${type}`));
        for (const equip of equips) {
            const id = Number(equip.api_id);
            const version = changedVersion(equip.api_version);
            const types = id < 1500 ? [...SLOT_TYPES] : [];
            if (id < 1500 && Number(equip.api_type?.[4]) > 0) types.push(...AIRUNIT_TYPES);
            if (extras.has(id)) types.push('item_up2', 'item_on2');
            for (const type of types) {
                if (!excluded.has(`${id}:${type}`)) add(getResourcePath(id, 'slot', type), type, id, version);
            }
        }
    },
    plane(add, { equips, equipIds }) {
        const friendly = [], enemy = equipIds == null ? range(1, 17) : [];
        for (const equip of equips) {
            (Number(equip.api_id) < 1500 ? friendly : enemy).push(equip.api_type?.[4]);
        }
        for (const id of positiveIds(friendly)) {
            add(`${RESOURCES}/plane/${pad(id, 3)}.png`, 'friendly', id);
            add(`${RESOURCES}/plane/r${pad(id, 3)}.png`, 'friendly_rotated', id);
        }
        for (const id of positiveIds(enemy)) add(`${RESOURCES}/plane/e${pad(id, 3)}.png`, 'abyssal', id);
    },
    furniture(add, { data, furniture, rules }) {
        const maxOutside = Math.max(8, ...(data.api_mst_furniture || []).map(item => Number(item.api_outside_id || 0)));
        // Backgrounds belong to the shared outside catalog, independent of the furniture ID filter.
        for (let i = 0; i <= maxOutside; i++) {
            for (let j = 1; j <= 5; j++) add(`${RESOURCES}/furniture/outside/window_bg_${i}-${j}.png`, 'outside');
        }
        const wdIds = new Set(rules.furnitureExtraWdIds || []);
        for (const item of furniture) {
            const id = Number(item.api_id);
            const version = changedVersion(item.api_version);
            if (Number(item.api_active_flag) === 1) {
                for (const [type, ext] of [['scripts', 'json'], ['movable', 'json'], ['movable', 'png'], ['thumbnail', 'png']]) {
                    add(getResourcePath(id, 'furniture', type, ext), type, id, version);
                }
                if (wdIds.has(id)) add(getResourcePath(id, 'furniture', 'movable/wd', 'json'), 'movable_wd', id, version);
            } else if (!MISSING_FURNITURE.has(id)) {
                add(getResourcePath(id, 'furniture', 'normal'), 'normal', id, version);
            }
        }
    },
    titlecall(add, { rules }) {
        for (const [series, max] of Object.entries(rules.titlecallMax || {})) {
            for (let id = 1; id <= max; id++) {
                const subtype = `titlecall_${series}`;
                add(`${RESOURCES}/voice/${subtype}/${pad(id, 3)}.mp3`, subtype, id);
            }
        }
    },
    bgm(add, { data }) {
        const battle = range(1, 187).filter(id => id !== 24);
        for (const map of data.api_mst_mapbgm || []) {
            battle.push(map.api_moving_bgm, ...(map.api_map_bgm || []), ...(map.api_boss_bgm || []));
        }
        const port = [...range(101, 143), ...range(201, 249), ...(data.api_mst_bgm || []).map(track => track.api_id)];
        add(getResourcePath(0, 'bgm', 'port', 'mp3'), 'port', 0);
        for (const [type, ids] of [['battle', battle], ['port', port], ['fanfare', range(1, 5)]]) {
            for (const id of positiveIds(ids)) add(getResourcePath(id, 'bgm', type, 'mp3'), type, id);
        }
    },
    se(add) {
        for (const id of [...range(101, 120), ...range(201, 266), ...range(301, 336)]) {
            if (!MISSING_SE.has(id)) add(`${RESOURCES}/se/${id}.mp3`, 'se', id);
        }
    },
    voice: addVoices
};

function selectEntities(rows = [], ids) {
    if (ids == null) return rows;
    const selected = new Set(ids.map(Number));
    return rows.filter(row => selected.has(Number(row.api_id)));
}

function buildManifest({
    serverOrigin = 'https://w15p.kancolle-server.com', gadgetOrigin = 'https://w00g.kancolle-server.com',
    gameVersion, versions = {}, start2, rules = fallback, categories = CATEGORIES, shipIds, equipIds, furnitureIds,
    includeFriendVoices = false, includeAbyssalArmorBreakD = false,
    includeEvents = false, includeHistoricalCg = false, eventCatalog = defaultEventCatalog
} = {}) {
    const server = new URL(serverOrigin);
    const gadget = new URL(gadgetOrigin);
    const data = normalizeStart2(start2);
    const allGraphs = data.api_mst_shipgraph || [];
    const context = {
        gameVersion, versions, data, rules, hostname: server.hostname, shipIds, equipIds, includeFriendVoices, includeAbyssalArmorBreakD, includeEvents,
        masters: new Map((data.api_mst_ship || []).map(row => [Number(row.api_id), row])),
        shipGraphs: new Map(allGraphs.map(row => [Number(row.api_id), row])),
        graphs: selectEntities(allGraphs, shipIds),
        equips: selectEntities(data.api_mst_slotitem, equipIds),
        furniture: selectEntities(data.api_mst_furniture, furnitureIds)
    };
    const selected = new Set(categories);
    const shipIdSet = shipIds == null ? null : new Set(shipIds.map(Number));
    const entityFiltered = { ship: shipIds != null, voice: shipIds != null, slot: equipIds != null, plane: equipIds != null, furniture: furnitureIds != null };
    const seen = new Set();
    const items = [], countsByCategory = {};
    for (const category of CATEGORIES) {
        if (!selected.has(category)) continue;
        countsByCategory[category] = 0;
        const add = (urlPath, subtype, entityId = null, version = '', expected404Reason = null) => {
            if (seen.has(urlPath)) return;
            seen.add(urlPath);
            const origin = urlPath.startsWith('/gadget_html5/') ? gadget.origin : server.origin;
            items.push({ url: origin + urlPath + version, urlPath, version, category, subtype, entityId, expected404Reason });
            countsByCategory[category]++;
        };
        emitters[category](add, context);
        if (includeEvents && !entityFiltered[category]) {
            for (const urlPath of eventCatalog?.event?.[category] || []) add(urlPath, 'event_archive');
        }
        if (includeHistoricalCg && category === 'ship') {
            for (const urlPath of eventCatalog?.historicalCg || []) {
                const match = urlPath.match(/\/(\d{4})_/);
                const id = match ? Number(match[1]) : null;
                if (shipIdSet && !shipIdSet.has(id)) continue;
                add(urlPath, 'historical_cg', id);
            }
        }
    }
    return { items, countsByCategory };
}

module.exports = { buildManifest, getResourceSuffix, getResourcePath, getVoiceFilename, normalizeStart2, CATEGORIES };

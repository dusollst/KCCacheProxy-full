const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { decodeMainJs, extractRulesFromMainJs } = require('../src/sync/mainjs-extract');

const realMain = process.env.KCCP_TEST_MAIN_JS || '';
const latestMain = process.env.KCCP_TEST_LATEST_MAIN_JS || '';
const assetsPath = path.join(__dirname, '../src/proxy/preloader/assets.json');
const assets = require(assetsPath);
const fallback = require('../src/proxy/preloader/extra-manifest.json');
const missingUi = rules => Object.entries(rules.uiAssets).flatMap(([category, files]) =>
    files.filter(file => !assets[category]?.includes(file)).map(file => `${category}/${file}`));

test('extracts the real obfuscated client rules without relying on fallback data', {
    skip: (!realMain || !fs.existsSync(realMain)) && 'Set KCCP_TEST_MAIN_JS to run against a real main.js'
}, t => {
    // The original assets.json has no fallback rule fields.
    const rules = extractRulesFromMainJs(fs.readFileSync(realMain, 'utf8'), { fallbackPath: assetsPath });
    const delta = missingUi(rules);
    t.diagnostic(JSON.stringify({ elapsedMs: rules.elapsedMs, uiCategories: Object.keys(rules.uiAssets).length,
        uiFiles: Object.values(rules.uiAssets).flat().length, missingUiFiles: delta.length,
        specialCgShips: rules.specialCgShipIds.length, spRemodelShips: rules.spRemodelShipIds.length,
        addImageSlots: rules.addImageSlotIds.length, excludedResources: rules.excludeSlotResources.length,
        specificAlbumLists: Object.keys(rules.specificAlbumImageLists).length, furnitureWd: rules.furnitureExtraWdIds.length }));
    assert.equal(rules.extractedLive, true);
    assert.deepEqual(rules.warnings, []);
    assert.ok(rules.elapsedMs < 4000, `extraction took ${rules.elapsedMs} ms`);
    assert.deepEqual(rules.addImageSlotIds, [525, 526]);
    assert.deepEqual(rules.excludeSlotResources, [{ type: 'item_character', mst_id: 42 }, { type: 'item_up', mst_id: 496 }]);
    assert.ok(rules.spRemodelShipIds.length >= 56);
    for (const id of [541, 546, 571, 572, 573, 576, 577, 591, 592, 593, 601, 911, 913, 916, 918, 954, 969, 1496]) {
        assert.ok(rules.specialCgShipIds.includes(id), `missing Cutin ship ${id}`);
    }
    assert.ok(Object.keys(rules.specificAlbumImageLists).length >= 38);
    assert.deepEqual(rules.specificAlbumImageLists[5026], { typeList: ['character_up', 'character_full'], hasTaiha: false });
    assert.equal(rules.specificAlbumImageLists[5256].hasTaiha, true);
    assert.deepEqual(rules.furnitureExtraWdIds, [230]);
    assert.ok(delta.length >= 20);
    assert.ok(delta.includes('common/common_selectable_event_reward.json'));
    assert.ok(delta.includes('tutorial/tutorial_main.json'));
    assert.ok(delta.every(file => missingUi(fallback).includes(file)), 'fallback covers the live UI delta');
    for (const key of ['specialCgShipIds', 'spRemodelShipIds', 'addImageSlotIds',
        'excludeSlotResources', 'specificAlbumImageLists', 'furnitureExtraWdIds']) {
        assert.deepEqual(rules[key], fallback[key]);
    }
});

function miniBundle(target = 42, { hoisted = false } = {}) {
    const encode = value => Buffer.from(value).toString('base64').replace(/[a-z]/gi,
        char => char === char.toUpperCase() ? char.toLowerCase() : char.toUpperCase());
    const values = ['other', '8', '12', '雪"'].map(encode);
    const table = `function words(){const values=${JSON.stringify(values)};words=function(){return values;};return words();}`;
    const decoder = `function decode(a,b){a=a-0x20;const values=words();
            const alphabet='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=';
            const bytes=atob(values[a].replace(/[A-Za-z]/g,c=>c===c.toUpperCase()?c.toLowerCase():c.toUpperCase()));
            return decodeURIComponent(Array.from(bytes,c=>'%'+c.charCodeAt(0).toString(16).padStart(2,'0')).join(''));}`;
    const rotator = `(function(get,target){const alias=decode,items=get();while(true){
            const checksum=(-parseInt(alias(0x20))/2+parseInt(alias(33))*(0x3+1))-2;
            if(checksum===target)break;else items.push(items.shift());}}(words,${target}));`;
    const app = 'var first=decode; const second=first; const message=second(0x22); const count=decode(33);';
    return (hoisted ? [rotator, app, decoder, table] : [table, decoder, rotator, app]).join('\n');
}

test('rotates the synthetic table, decodes UTF-8 and replaces direct and aliased calls', () => {
    const result = decodeMainJs(miniBundle());
    assert.equal(result.wasObfuscated, true);
    assert.equal(result.decodedOk, true);
    assert.deepEqual(result.warnings, []);
    assert.equal(result.offset, 0x20);
    assert.equal(result.stringCount, 4);
    assert.equal(typeof result.rotation, 'number');
    assert.ok(result.decoded.includes(`const message=${JSON.stringify('雪"')}; const count="12";`));
});

test('decodes the rotator at the head and the hoisted decoder and table at the tail', () => {
    const result = decodeMainJs(miniBundle(42, { hoisted: true }));
    assert.equal(result.wasObfuscated, true);
    assert.equal(result.decodedOk, true);
    assert.deepEqual(result.warnings, []);
    assert.ok(result.decoded.includes(`const message=${JSON.stringify('\u96ea"')}; const count="12";`));
});

test('extracts live rules from an optional 6.3.8.0+ main.js sample', {
    skip: (!latestMain || !fs.existsSync(latestMain)) && 'Set KCCP_TEST_LATEST_MAIN_JS to run against a latest main.js'
}, t => {
    const rules = extractRulesFromMainJs(fs.readFileSync(latestMain, 'utf8'), { fallbackPath: assetsPath });
    t.diagnostic(`6.3.8.0 decode and extraction ${rules.elapsedMs} ms`);
    assert.deepEqual(rules.warnings, []);
    assert.equal(rules.extractedLive, true);
    assert.ok(rules.elapsedMs < 2000, `extraction took ${rules.elapsedMs} ms`);
});

test('returns verified fallback rules on a failed rotation, unknown header or unrelated JS', () => {
    const failed = miniBundle(999);
    const unknown = miniBundle().replace('a=a-0x20', 'a=Number(a)-0x20');
    for (const source of [failed, unknown]) {
        const result = decodeMainJs(source);
        assert.equal(result.wasObfuscated, true);
        assert.equal(result.decodedOk, false);
        assert.equal(result.decoded, source);
        assert.ok(result.warnings.length > 0);
    }
    for (const source of [failed, unknown, 'const unrelated = true;']) {
        const result = extractRulesFromMainJs(source);
        assert.equal(result.extractedLive, false);
        assert.ok(result.warnings.length > 0);
        for (const key of Object.keys(fallback)) assert.deepEqual(result[key], fallback[key]);
    }
});

test('extracts plain JS and merges live rules into the verified supplement', () => {
    const plain = `function getLabels(){const labels=['one','two'];return labels;}
        const ui=new UIImageLoader('new_ui'); ui.add('card.jpg')['add']('banner.json');
        new UIImageLoader('new_ui')["add"]('seal.png'); const icon='img/new_ui/direct.png';
        const ADD_IMAGE_SLOTS=[0x211,526]; const EXCLUDE_RES=[{type:'item_on',mst_id:0x2b}];
        function getShipClassTypeSpRemodelText(id){switch(id){case 1100:return 'class';default:return '';}}
        function getSpecificAlbumImageLoadList(id){switch(id){case 9001:case 9002:
            return {typeList:['card'],hasTaiha:true};default:return null;}}
        class CutinNew{load(){loader.add(1199,false,'special');}}
        if(info.spec_extra_load_type) furniture.addExtra(231,'normal');`;
    assert.deepEqual(decodeMainJs(plain), { decoded: plain, wasObfuscated: false, decodedOk: true, warnings: [] });
    const result = extractRulesFromMainJs(plain);
    assert.equal(result.extractedLive, true);
    assert.deepEqual(result.uiAssets.new_ui, ['banner.json', 'card.jpg', 'direct.png', 'seal.png']);
    assert.deepEqual(result.addImageSlotIds, [525, 526, 529]);
    assert.ok(result.excludeSlotResources.some(entry => entry.type === 'item_on' && entry.mst_id === 43));
    assert.ok(result.specialCgShipIds.includes(1199));
    assert.ok(result.spRemodelShipIds.includes(1100));
    assert.deepEqual(result.specificAlbumImageLists[9002], { typeList: ['card'], hasTaiha: true });
    assert.deepEqual(result.furnitureExtraWdIds, [230, 231]);
    assert.deepEqual(result.titlecallMax, { '1': 103, '2': 64 });
    assert.deepEqual(result.panels, ['friendly_panel', 'setsubun_panel']);
});

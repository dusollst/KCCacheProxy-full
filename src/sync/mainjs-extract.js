const fs = require('fs');
const path = require('path');

const FALLBACK = path.join(__dirname, '../proxy/preloader/extra-manifest.json');
const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=';
const NUMBER = /(?:0x[\da-fA-F]+|\d+)/.source;
const ID = /[A-Za-z_$][\w$]*/.source;
const FILE = /[\w./-]+\.(?:json|png|jpg)/.source;
const pattern = (source, flags) => new RegExp(source, flags);
const member = name => String.raw`(?:\b${name}\b|\[\s*\(?\s*['"]${name}['"]\s*\)?\s*\])`;
const numbers = source => Array.from(source.matchAll(pattern(NUMBER, 'g')), match => Number(match[0]));
const unique = values => [...new Set(values)];
const sortedIds = values => unique(values).sort((a, b) => a - b);

function decoderAliases(code, decoder) {
    const bindings = new Map();
    for (const [, alias, target] of code.matchAll(pattern(String.raw`(?:^|[\s,;{])(${ID})\s*=\s*(${ID})\s*(?=[;,}]|$)`, 'g'))) {
        if (!bindings.has(target)) bindings.set(target, []);
        bindings.get(target).push(alias);
    }
    const names = new Set([decoder]);
    for (const name of names) for (const alias of bindings.get(name) || []) names.add(alias);
    return names;
}

function compileChecksum(expression, aliases) {
    const tokens = expression.match(/0x[\da-fA-F]+|\d+|[A-Za-z_$][\w$]*|[^\s]/g);
    let cursor = 0;
    const requireToken = token => {
        if (tokens[cursor++] !== token) throw new Error('Unsupported rotation expression');
    };
    const number = token => {
        if (!/^(?:0x[\da-fA-F]+|\d+)$/.test(token)) throw new Error('Expected a rotation number');
        return Number(token);
    };
    const atom = () => {
        const token = tokens[cursor++];
        if (token === '-') { const operand = atom(); return read => -operand(read); }
        if (token === '(') { const inner = sum(); requireToken(')'); return inner; }
        if (token !== 'parseInt') { const value = number(token); return () => value; }
        requireToken('(');
        if (!aliases.has(tokens[cursor++])) throw new Error('Unknown rotation decoder alias');
        requireToken('(');
        const index = number(tokens[cursor++]);
        requireToken(')');
        requireToken(')');
        return read => parseInt(read(index));
    };
    const chain = (next, operators) => {
        let left = next();
        while (Object.hasOwn(operators, tokens[cursor])) {
            const operation = operators[tokens[cursor++]];
            const a = left, b = next();
            left = read => operation(a(read), b(read));
        }
        return left;
    };
    const sum = () => chain(() => chain(atom, { '*': (a, b) => a * b, '/': (a, b) => a / b }),
        { '+': (a, b) => a + b, '-': (a, b) => a - b });
    const checksum = sum();
    if (cursor !== tokens.length) throw new Error('Trailing tokens in rotation expression');
    return checksum;
}

function decodeMainJs(rawCode) {
    const tablePattern = String.raw`function\s+(${ID})\s*\(\s*\)\s*\{\s*const\s+${ID}\s*=\s*\[\s*((?:['"][A-Za-z\d+/=]*['"]\s*,?\s*)+)\]\s*;`;
    const headTable = rawCode.slice(0, 512 * 1024).match(pattern(String.raw`^\s*${tablePattern}`));
    const tailOffset = Math.max(0, rawCode.length - 512 * 1024);
    const table = headTable || rawCode.slice(tailOffset).match(pattern(tablePattern));
    const tableStart = (headTable ? 0 : tailOffset) + (table?.index ?? 0);
    const tableEnd = tableStart + (table?.[0].length ?? 0);
    const windows = table ? [rawCode.slice(0, 8192), headTable ? rawCode.slice(tableEnd, tableEnd + 8192)
        : rawCode.slice(Math.max(0, tableStart - 8192), tableStart)] : [];
    const obfuscatedStart = /^\s*function\s+_0x[\da-f]+\s*\(\s*\)\s*\{\s*(?:const|let|var)\s+\w+\s*=\s*\[/;
    if (!windows.some(source => source.includes('decodeURIComponent')) && !rawCode.includes(ALPHABET) && !obfuscatedStart.test(rawCode)) {
        return { decoded: rawCode, wasObfuscated: false, decodedOk: true, warnings: [] };
    }

    try {
        const decoderPattern = pattern(String.raw`function\s+(${ID})\s*\(\s*(${ID})\s*,\s*${ID}\s*\)\s*\{\s*\2\s*=\s*\2\s*-\s*(${NUMBER})\s*;\s*(?:const|let|var)\s+${ID}\s*=\s*(${ID})\s*\(\s*\)`, 'g');
        const decoder = windows.flatMap(source => [...source.matchAll(decoderPattern)])
            .find(match => match[4] === table[1] && match.input.slice(match.index).includes(ALPHABET)
                && match.input.slice(match.index).includes('decodeURIComponent'));
        if (!decoder) throw new Error('Unrecognized string-table decoder');
        const rotorPattern = pattern(String.raw`\(\s*function\s*\(\s*${ID}\s*,\s*(${ID})\s*\)\s*\{([\s\S]*?)\}\s*\)?\s*\(\s*(${ID})\s*,\s*(${NUMBER})\s*\)`, 'g');
        const rotor = windows.flatMap(source => [...source.matchAll(rotorPattern)]).find(match => match[3] === table[1]);
        const check = rotor?.[2].match(pattern(String.raw`\bconst\s+(${ID})\s*=\s*([^;]+);\s*if\s*\(\s*\1\s*===\s*(${ID}|${NUMBER})\s*\)\s*\{?\s*break\b`));
        if (!check || (check[3] !== rotor[1] && Number(check[3]) !== Number(rotor[4]))) throw new Error('Unrecognized string-table rotator');

        const aliases = decoderAliases(rawCode.slice(0, tableStart) + rawCode.slice(tableEnd), decoder[1]);
        const checksum = compileChecksum(check[2], aliases);
        const strings = Array.from(table[2].matchAll(/['"]([A-Za-z\d+/=]*)['"]/g), ([, encoded]) => {
            const standard = encoded.replace(/[A-Za-z]/g, c => c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase());
            return decodeURIComponent(Buffer.from(standard, 'base64').toString('hex').replace(/../g, '%$&'));
        });
        const offset = Number(decoder[3]);
        let rotation = 0;
        // A moving origin is equivalent to shift/push without copying the table.
        const read = index => {
            const slot = Number(index) - offset;
            return slot >= 0 && slot < strings.length ? strings[(slot + rotation) % strings.length] : undefined;
        };
        while (rotation < strings.length && checksum(read) !== Number(rotor[4])) rotation++;
        if (rotation === strings.length) throw new Error('String-table rotation did not match the checksum');
        const decoded = rawCode.replace(pattern(String.raw`(?<![\w$.])(${ID})\s*\(\s*(${NUMBER})\s*\)`, 'g'),
            (call, name, index) => aliases.has(name) ? JSON.stringify(read(index)) ?? call : call);
        return { decoded, wasObfuscated: true, decodedOk: true, warnings: [], offset, stringCount: strings.length, rotation };
    } catch (err) {
        return { decoded: rawCode, wasObfuscated: true, decodedOk: false, warnings: [`main.js: ${err.message}`] };
    }
}

function extractUi(code, modules) {
    const assets = {};
    const add = (category, file) => (assets[category] ??= []).push(file);
    const loader = pattern(String.raw`(?:(${ID})\s*=\s*)?(?:\bnew\s+)?(?:${ID}\s*\.?\s*)?${member('UIImageLoader')}\s*\(\s*['"]([\w-]+)['"]\s*\)`, 'g');
    const addCall = String.raw`\s*\.?\s*${member('add')}\s*\([^()]*\)`;
    const file = pattern(String.raw`${member('add')}\s*\(\s*['"](${FILE})['"]\s*(?=[,)])`, 'g');
    for (const module of modules.filter(source => source.includes('UIImageLoader'))) {
        for (const match of module.matchAll(loader)) {
            const [, binding, category] = match;
            const receiver = binding ? String.raw`(?:^|(?<![\w$.])${binding})` : '^';
            const chains = pattern(String.raw`${receiver}((?:${addCall})+)`, 'g');
            for (const [, calls] of module.slice(match.index + match[0].length).matchAll(chains)) {
                for (const [, name] of calls.matchAll(file)) add(category, name);
            }
        }
    }
    for (const [, category, name] of code.matchAll(pattern(String.raw`['"](?:\/?kcs2\/)?img\/([\w-]+)\/(${FILE})['"]`, 'g'))) add(category, name);
    for (const module of modules.filter(source => source.includes('img/sally/event_maesetsu'))) {
        for (const [, name] of module.matchAll(/['"]\/(\d+_[0-9a-f]+\.png)['"]/gi)) add('sally', `event_maesetsu/${name}`);
    }
    // Tutorial uses PIXI's loader and a module-local img/ directory.
    for (const module of modules.filter(source => source.includes('tutorial_main.json'))) {
        const folder = module.match(/['"]img\/([\w-]+)['"]/);
        if (!folder) continue;
        for (const [, name] of module.matchAll(pattern(String.raw`['"](${FILE})['"]`, 'g'))) add(folder[1], name);
    }
    return assets;
}

const caseIds = source => Array.from(source.matchAll(pattern(String.raw`\bcase\s+(${NUMBER})\s*:`, 'g')), match => Number(match[1]));

function extractSpecialCg(modules) {
    const ids = [];
    for (const module of modules.filter(source => /\bCutin\w+/.test(source) && /['"]special['"]/.test(source))) {
        // These Cutins load "special" for the same ships named in their animation switches.
        if (/\bCutin(?:ColoradoAttack|NelsonTouch|SSAttack|YamatoAttack|ZRK)\b/.test(module)) ids.push(...caseIds(module));
        const calls = pattern(String.raw`${member('add')}\s*\(\s*(${NUMBER}|${ID})\s*,[^,;]*,\s*['"]special['"]`, 'g');
        for (const [, id] of module.matchAll(calls)) {
            if (/^\d/.test(id)) ids.push(Number(id));
            else {
                const checks = pattern(String.raw`(${NUMBER})\s*[!=]==?\s*${id}\b|\b${id}\s*[!=]==?\s*(${NUMBER})`, 'g');
                for (const [, left, right] of module.matchAll(checks)) ids.push(Number(left || right));
            }
        }
        const attacker = pattern(String.raw`(${NUMBER})\s*===?\s*this\["_attackers"\]\[[^\]]+\]\["mst_id"\][^;?:]{0,80}\?\s*${ID}${member('add')}\([^;?]{0,140},\s*['"]special['"]`, 'g');
        for (const [, id] of module.matchAll(attacker)) ids.push(Number(id));
    }
    return sortedIds(ids);
}

function switchCases(code, name) {
    const definition = String.raw`${member(name)}\s*(?:=\s*function\s*)?\([^{}]*?\)\s*\{[^{}]*?\bswitch\s*\([^{}]*?\)\s*\{`;
    return code.match(pattern(String.raw`${definition}([\s\S]*?)\bdefault\s*:`))?.[1] || '';
}

function extractEventConst(code) {
    const block = code.match(/["']EventConst["']\s*\]\s*=\s*void\s+0x0\s*,\s*function\s*\(\s*[\w$]+\s*\)\s*\{([\s\S]{0,600}?)\}/)
        || code.match(/\bEventConst\b[^{};]{0,120}\{([\s\S]{0,600}?)\}/);
    const source = block?.[1] || '';
    const flags = {};
    for (const [, name, value] of source.matchAll(/(?:\.|\[['"])(AREA_ID|FRIENDLY|KEIKAIJIN|HALLOWEEN|SANMA|SETSUBUN|TERUTERU_BOZU)(?:['"]\])?\s*=\s*(-?(?:0x[\da-fA-F]+|\d+)|!0x[01]|true|false)/g)) {
        flags[name] = value === 'true' || value === '!0x0' ? true
            : value === 'false' || value === '!0x1' ? false
            : value.startsWith('-') ? -Number(value.slice(1)) : Number(value);
    }
    return flags;
}

function extractLive(code) {
    const modules = code.split(/\},\s*0x[\da-f]+\s*\([\w$,\s]+\)\s*\{\s*['"]use strict['"]\s*;/g);
    const array = name => code.match(pattern(String.raw`${member(name)}\s*=\s*\[([^\]]*)\]`))?.[1] || '';
    const excludes = pattern(String.raw`\{\s*['"]?type['"]?\s*:\s*['"]([\w-]+)['"]\s*,\s*['"]?mst_id['"]?\s*:\s*(${NUMBER})\s*\}`, 'g');
    const albums = pattern(String.raw`((?:case\s+${NUMBER}\s*:\s*)+)return\s*\{\s*['"]?typeList['"]?\s*:\s*\[([^\]]*)\]\s*,\s*['"]?hasTaiha['"]?\s*:\s*(true|false|!0x[01])\s*\}`, 'g');
    const specificAlbumImageLists = {};
    for (const [, cases, types, flag] of switchCases(code, 'getSpecificAlbumImageLoadList').matchAll(albums)) {
        const typeList = Array.from(types.matchAll(/['"]([\w-]+)['"]/g), match => match[1]);
        for (const id of caseIds(cases)) specificAlbumImageLists[id] = { typeList, hasTaiha: flag === 'true' || flag === '!0x0' };
    }
    const furniture = pattern(String.raw`${member('spec_extra_load_type')}\s*&&\s*(${NUMBER})\s*===?\s*(${ID})\b[\s\S]{0,500}?${member('addExtra')}\s*\(\s*\2\b`, 'g');
    const directWd = pattern(String.raw`${member('addExtra')}\s*\(\s*(${NUMBER})\s*,`, 'g');
    return {
        uiAssets: extractUi(code, modules),
        specialCgShipIds: extractSpecialCg(modules),
        spRemodelShipIds: caseIds(switchCases(code, 'getShipClassTypeSpRemodelText')),
        addImageSlotIds: numbers(array('ADD_IMAGE_SLOTS')),
        excludeSlotResources: Array.from(array('EXCLUDE_RES').matchAll(excludes), ([, type, id]) => ({ type, mst_id: Number(id) })),
        specificAlbumImageLists,
        furnitureExtraWdIds: [...code.matchAll(furniture), ...code.matchAll(directWd)].map(match => Number(match[1]))
    };
}

function extractRulesFromMainJs(rawOrDecodedCode, { fallbackPath = FALLBACK } = {}) {
    const started = Date.now();
    const fallback = JSON.parse(fs.readFileSync(fallbackPath, 'utf8'));
    const { decoded, decodedOk, warnings } = decodeMainJs(rawOrDecodedCode);
    const live = decodedOk ? extractLive(decoded) : {};
    const eventConst = decodedOk ? extractEventConst(decoded) : {};
    const missing = Object.keys(live).filter(key => !Object.keys(live[key]).length);
    const extractedLive = Object.keys(live).length > missing.length;
    if (missing.length) warnings.push(`main.js rules missing: ${missing.join(', ')}; using fallback`);
    const list = key => [...(fallback[key] || []), ...(live[key] || [])];
    const uiAssets = {};
    for (const source of [fallback.uiAssets, live.uiAssets]) {
        for (const [category, files] of Object.entries(source || {})) uiAssets[category] = unique([...(uiAssets[category] || []), ...files]).sort();
    }
    const exclusions = list('excludeSlotResources').map(entry => [`${entry.type}:${entry.mst_id}`, entry]);
    return {
        uiAssets, specialCgShipIds: sortedIds(list('specialCgShipIds')),
        spRemodelShipIds: sortedIds(list('spRemodelShipIds')), addImageSlotIds: sortedIds(list('addImageSlotIds')),
        excludeSlotResources: [...new Map(exclusions).values()],
        specificAlbumImageLists: { ...fallback.specificAlbumImageLists, ...live.specificAlbumImageLists },
        furnitureExtraWdIds: sortedIds(list('furnitureExtraWdIds')),
        titlecallMax: fallback.titlecallMax || {}, panels: fallback.panels || [], eventConst,
        extractedLive, warnings, elapsedMs: Date.now() - started
    };
}

module.exports = { decodeMainJs, extractRulesFromMainJs };

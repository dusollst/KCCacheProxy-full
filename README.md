# KCCacheProxy-full (Full-Asset Incremental Sync & Audit Fork)

> **Upstream Attribution / 原项目致谢**  
> This repository is forked from **[Tibowl/KCCacheProxy](https://github.com/Tibowl/KCCacheProxy)** (`v3.1.5` / `master` `42276bb`, MIT License), created by **Tibo ([@Tibowl](https://github.com/Tibowl))** with contributions from **Chami ([@planetarian](https://github.com/planetarian))** and **[@HitomaruKonpaku](https://github.com/HitomaruKonpaku)**.  
> All original proxy, preloader, and patcher functionality remains intact; original documentation is preserved below.
>
> 本仓库 Fork 自 **[Tibowl/KCCacheProxy](https://github.com/Tibowl/KCCacheProxy)**（基于 `v3.1.5` / 上游 `master` `42276bb`，遵循原 MIT 协议），原作者为 **Tibo ([@Tibowl](https://github.com/Tibowl))**，主要贡献者包括 **Chami ([@planetarian](https://github.com/planetarian))** 与 **[@HitomaruKonpaku](https://github.com/HitomaruKonpaku)**。原版代理与预加载代码完整保留，以下为本分叉新增的改良说明。

---

## What's Improved in This Fork / 本分叉改良内容

The upstream `v3.1.5` preloader (`src/proxy/preload.js`) missed several newer KanColle asset classes and could not audit whether a local cache was complete or up-to-date against the latest game version. This fork adds a standalone, zero-extra-dependency Node.js module suite under `src/sync/` (~1,220 lines, Node built-ins only) to solve both problems without touching existing base caches.

原版 `v3.1.5` 预加载脚本在近年新舰娘/新改造和客户端机制上存在多类资源漏抓，且缺少“对照最新官服检查本地缓存是否全量”的能力。本分叉在 `src/sync/` 新增了纯 Node.js 内置模块实现的增量全量同步与完整性审计工具（约 1,220 行、零额外 npm 依赖）：

### 1. Closes 8 Completeness Gaps Over Upstream `v3.1.5` / 补齐原版 `v3.1.5` 的 8 类资源缺口
- **Special Attack / Cutin CGs (`ship/special` & `special_dmg`)**: Replaces the hardcoded 6-ship list in `v3.1.5` with dynamic extraction from `kcs2/js/main.js` (44+ Cutin ships, e.g. Yamato/Musashi K2, Kongo-class K2C, Maryland, Valiant, etc.) plus full `900..903` special voices.
  不再局限于原版硬编码的 6 艘舰娘，改为从真实 `main.js` 动态提取全部合击/特殊攻击舰娘（44+ 艘）及对应特殊语音。
- **Animated Port Ship CGs (`full_animation` & `full_animation_dmg`)**: Automatically fetches all 6 assets (`_data.json`, `.json`, `.png` for normal & damaged) for friendly ships with `api_sp_flag === 1` (e.g. Amatsukaze Kai Ni `951`).
  自动为 `api_sp_flag === 1` 的友舰补齐母港动态立绘 6 件套（`_data.json` / `.json` / `.png` 含中破）。
- **Abyssal Armor-Break CGs (`_b` suffix)**: Supports `api_sp_flag === 1` abyssal break graphs (`banner_dmg`, `banner_g_dmg`, `banner3_dmg`, `banner3_g_dmg` `_b` variants + non-`_b` `banner3_dmg`), plus abyssal `banner_dmg`.
  支持 `api_sp_flag === 1` 深海栖舰的 `_b` 破甲立绘变体及深海 `banner_dmg`。
- **Accurate `sp_remodel` Pre/Post-Remodel Mapping**: Extracts the exact `getShipClassTypeSpRemodelText` ship list from `main.js`, placing `text_remodel_mes` on pre-remodel IDs and `full_x2`/`text_class`/`text_name`/`silhouette`/`animation_key/<id>_remodel.json` on post-remodel (`api_aftershipid`) IDs — eliminating thousands of blind 404 probes while catching missing post-remodel files.
  从 `main.js` 精确提取特殊改造舰娘列表并区分改前/改后 ID 归属（含 `animation_key/<0000>_remodel.json`），消除数千条盲猜 404。
- **Equipment Extra Album Art & Aircraft Sprite Fix**: Adds `AlbumConst.ADD_IMAGE_SLOTS` (`item_up2` / `item_on2`, e.g. `525`/`526`), respects `SlotLoader.EXCLUDE_RES`, and fixes the `v3.1.5` `plane` bug (now iterates distinct `equip.api_type[4]` up to `63+` instead of erroneously using `equip.api_id < 38`).
  新增装备图鉴附加立绘 `item_up2`/`item_on2`、跳过已知不存在的 `EXCLUDE_RES`，并修正原版飞机贴图误用 `api_id` 字段的 Bug（完整覆盖至 `063+`）。
- **Furniture Outside Windows, `movable/wd/` & Multi-Frame Splits**: Dynamically expands `window_bg_0..max(api_outside_id)` × `1..5` (beyond the hardcoded `0..8` cap), adds `furniture/movable/wd/`, and expands `auto_split_num > 1` multi-frame splits & popup pictures via secondary JSON inspection.
  窗外背景动态扩展至实时最大 `api_outside_id`（突破原版 `0..8` 上限），新增 `movable/wd/` 与多帧拆分家具自动展开。
- **Updated UI Atlases, Panels, World Icons & Titlecalls**: Merges live `main.js` `UIImageLoader` discoveries + verified `src/proxy/preloader/extra-manifest.json` (22+ missing UI sheets, `friendly_panel`/`setsubun_panel` with `meta.image` expansion), fixes the `v3.1.5` `world` `padStart` 404 bug (`('00' + part).slice(-3)`), and updates `titlecall_1`/`titlecall_2` ranges (`103`/`64`).
  合并 `main.js` 实时提取的 UI 图集与静态补全表，修复 `world` 路径 404 Bug，扩展标题语音上限并对面板/图集/血条 JSON 做二级 PNG 展开。
- **Seasonal & Shared-Album Classification**: Handles `getSpecificAlbumImageLoadList` rules and cleanly classifies known optional 404s (e.g. secondary/aux remodel `album_status`, optional `special_dmg`) as `expected_404` without hiding real errors.
  按客户端规则处理限定立绘与次级改造共享图鉴槽位，清晰区分预期 404 与真实网络/HTTP 错误。
- **Phase-2 Multi-Phase Maps, HTML5 Events (`042..062`) & Historical CGs**: Always-on support for regular multi-phase maps (`5-6`, `7-2`, `7-3`, `7-5` expansion layers & `_2`/`_3` gauges), full `<area3><no2>[_<n>][_e]` gauge grammar + `img_l` light sheets, `ship/power_up{,_dmg}`, `map_fairy`, `bgm/port/000`, verified SE/useitem/tutorial sets, `EventConst` off-season audit gating, and `_info` map-chain validation. Opt-in `--include-events` adds the live-verified HTML5 Phase-2 event catalog (`042..062` maps/gauges/areas, event clear/intro UI, friendly/setsubun panels, event BGMs, and NPC/boss voices); `--include-historical-cg` adds verified historical seasonal `ship/full{,_dmg}` art.
  常驻补齐常规多阶段海域（`5-6` / `7-2` / `7-3` / `7-5` 扩图层与多血条）、完整血条语法与 `img_l` 亮图、`ship/power_up{,_dmg}`、`map_fairy`、`bgm/port/000`、精确教程/SE/道具表、`EventConst` 休季误报抑制与 `_info` 链校验；按需加 `--include-events` 可抓取官服在线的二期 HTML5 活动全套资源（`042..062` 海域/血条/活动 UI/面板/BGM/NPC 语音），加 `--include-historical-cg` 可一并归档历史限定旧立绘。

### 2. Zero-`eval` Static `main.js` Rule Extractor (`src/sync/mainjs-extract.js`)
- Decodes KanColle's obfuscated `kcs2/js/main.js` string table purely statically (no `eval`, `new Function`, or `vm`), supporting both head-positioned (`6.3.6.0`) and hoisted tail-positioned (`6.3.8.0+`) string tables in ~200 ms, with graceful fallback to `src/proxy/preloader/extra-manifest.json`.
  零 `eval` 静态还原官服 `main.js` 字符串表（兼容头/尾两种布局，耗时约 200 ms），解析异常时平滑降级到静态补全表。

### 3. Layered Read-Only Base + Delta Sync & Completeness Audit (`src/sync/`)
- **Read-only `--base` + writable `--target`**: Never mutates your existing base cache; writes only newly missing or version-upgraded assets + a standalone `cached.json` into `--target`, with hard path-protection checks (`--protect-dir` / `$KCCP_PROTECT_DIRS`, exit code `2` on violation).
- **`If-Modified-Since` (`304`) & Mode Controls**: `--latest` refreshes unversioned entrypoints (`kcs_const.js`, `version.json`, `main.js`) and catches bumped `?version=` assets; `--pin-base` locks onto base core versions and only fills missing gaps.
- **One-Command Completeness Audit (`--mode audit`)**: Zero-download, zero-write report showing exact `ok / missing / outdated / reval / opt404` counts per category and missing/outdated entity IDs.

### Quick Start / 快速使用

Requires **Node.js 18+** (tested on Node.js 24, no `npm install` needed for `src/sync/`):

```bash
# Show all CLI flags / 查看全部参数
node src/sync/cli.js --help

# 1. Read-only completeness audit against latest server (0 downloads, 0 writes)
#    零写入全量体检：查看本地基线相对最新官服缺了什么、哪几艘立绘升了版本
node src/sync/cli.js --mode audit --latest --base ./cache

# 2. Preview planned sync actions (dry-run) / 预览将要抓取的数量
node src/sync/cli.js --mode dry-run --latest --base ./cache --target ./cache-delta

# 3. Sync all non-voice assets into an independent delta folder
#    将缺失与升级的非语音资源增量同步到独立目录（不动 --base）
node src/sync/cli.js --mode sync --latest \
  --base ./cache \
  --target ./cache-delta \
  --categories core,gadget,static,ui,panels,world,map,useitem,ship,slot,plane,furniture,titlecall,bgm,se \
  --concurrency 6

# 4. Sync ship voices (add --include-friend-voices to include friend-fleet lines)
#    同步舰娘语音（如需友军语音可加 --include-friend-voices）
node src/sync/cli.js --mode sync --latest \
  --base ./cache \
  --target ./cache-delta \
  --categories voice \
  --concurrency 6

# 5. Optional: Sync verified Phase-2 HTML5 event archive (042..062) & historical seasonal CGs
#    可选：同步官服二期 HTML5 历届活动全套资源与历史限定旧立绘（支持 --report-json 输出逐文件 SHA-256）
node src/sync/cli.js --mode sync --pin-base \
  --base ./cache \
  --target ./cache-delta-events \
  --include-events --include-historical-cg \
  --concurrency 6 \
  --report-json ./delta-events-report.json

# 6. Re-audit merged base + delta / 合并复检（确认 missing=0 且 outdated=0）
node src/sync/cli.js --mode audit --latest --base ./cache --target ./cache-delta

# Run offline unit tests / 运行离线单测
npm run test:sync
```

**Environment Variables / 环境变量**:
- `KCCP_BASE_DIR`: Default read-only `--base` directory (fallback: `./cache`).
- `KCCP_PROTECT_DIRS`: Extra write-protected directories separated by OS path delimiter (`;` on Windows, `:` on POSIX).
- `KCCP_TEST_MAIN_JS` / `KCCP_TEST_LATEST_MAIN_JS` / `KCCP_TEST_BASE_DIR` / `KCCP_TEST_START2_FILE`: Optional paths for running real-client integration assertions inside `npm run test:sync`.

**Exit Codes / 退出码**: `0` = success (including `expected_404`), `1` = real sync/network error, `2` = invalid CLI arguments or protected-path guard triggered.

---

# KanColle Cache Proxy (Upstream README)

This is a local proxy meant to cache KC assets and bypass the gadget IP block. It can be preloaded from a cache dump (linked below). This will improve loading of assets on top of browser built-in cache.

## Installation and setup

See [Installation and setup](https://github.com/Tibowl/KCCacheProxy/wiki/Installation-and-setup) for more information. If you still have problems, try in Chrome with the extension linked there and if you still have, you can ask for help in the [reddit KC discord](https://discord.gg/RtSadWM).

## Docker usage

### Config

`hostname` must be `0.0.0.0`

```json
{
  "hostname": "0.0.0.0",
}
```

### Running

Download [docker-compose.yaml](./docker-compose.yaml) or copy below code

```yaml
---
services:
  kccp:
    container_name: kccp
    image: ghcr.io/hitomarukonpaku/kccacheproxy
    restart: unless-stopped
    ports:
      - 8080:8080
    volumes:
      - ./data:/data
      - ./cache:/cache
```

Open terminal in the same folder with above file then run

```bash
docker compose up -d
```

### Preload

```bash
docker run --rm -v "./cache:/cache" ghcr.io/hitomarukonpaku/kccacheproxy preload
```

### Update image version

```bash
docker pull ghcr.io/hitomarukonpaku/kccacheproxy
docker compose up -d
```

### English Patch

> [KanColle-English-Patch-KCCP](https://github.com/Oradimi/KanColle-English-Patch-KCCP)

---

Before running any below command, start `kccp` container

- Add

  ```bash
  docker exec -it kccp node src/kce add
  docker restart kccp
  ```

- Remove

  ```bash
  docker exec -it kccp node src/kce remove
  docker restart kccp
  ```

- Toggle on/off

  ```bash
  docker exec -it kccp node src/kce toggle
  docker restart kccp
  ```

## For developers

- Redirect using `config.serverIP`

  ```sh
  curl --location 'http://127.0.0.1:8001/kcs2/resources/ship/full/0147_2230_gmqsmiszmftf.png?version=21'
  ```

- Redirect using absolute url

  ```sh
  curl --location 'http://127.0.0.1:8001/https/w17k.kancolle-server.com/kcs2/resources/ship/full/0147_2230_gmqsmiszmftf.png?version=21'
  ```

- Redirect using `x-host` header

  ```sh
  curl --location 'http://127.0.0.1:8001/kcs2/resources/ship/full/0147_2230_gmqsmiszmftf.png?version=21' \
  --header 'x-host: w17k.kancolle-server.com'
  ```

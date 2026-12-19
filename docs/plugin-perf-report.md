# Cordis-Telegram P5.5 最终性能与部署产物报告

> 生成时间：2026-12-19（最终生产构建，HEAD 含 P5.5 300 插件 / 78 UI slots）
> 环境：Linux 5.15 x64（3.8 GiB RAM + 临时 2 GiB `/swapfile`，构建时已有约 228–249 MiB swap 使用），Node v24.24.0（`/root/.pots/node/bin`），Chromium 1259 headless（`/root/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome`）。
> 原始数据：构建日志（下文数字）、`docs/plugin-p5-perf-runtime.json`（运行时 3 次采样明细）、`docs/plugin-p5-shell-scan.json`（源码/目录规模）。复现命令：`NODE_OPTIONS=--max-old-space-size=2048 /usr/bin/time -v ./node_modules/.bin/vite build`、`node scripts/plugin-perf-bench.mjs`。

---

## 0. 一句话结论

- **空间**：仓库 789 MB（`src` 70 MB、`public` 138 MB、`node_modules` 400 MB、`.git` 75 MB、`dist` 100 MB / 1,277 文件）；`src/plugin` 158 文件 / 31,876 行。
- **构建**：`vite build` 墙钟 **73.89 s**（user 104.93 s / sys 13.39 s），峰值 RSS **2,711,220 KB ≈ 2.59 GiB**；`check-bundle-mangling` 通过（460 chunks）。
- **部署产物**：`dist` **101.1 MB**（101,093,187 字节，1,277 文件），其中 JS 23.24 MB（469 文件，gzip 粗估 7.52 MB）、sourcemap 60.56 MB、其他 17.30 MB；`index.html` 34 KB。
- **运行时（冷缓存，3 次中位数）**：`?plugins=all`（300 插件/78 slots）FCP 1,568 ms / LCP 1,752 ms，传输 2,633.9 KB、解码 3,117.3 KB、JS 堆 20.80 MB、DOM 205 节点、长任务 3 个共 592 ms、宿主就绪 1,225 ms；`?plugins=0` FCP 964 ms / LCP 1,128 ms、传输 1,287.9 KB、解码 1,781.3 KB、JS 堆 8.42 MB、DOM 164、长任务 2 个共 172 ms；禁用 6 个代表插件（294 插件）与全开体积相同、堆 19.95 MB、长任务 2 个共 542 ms。
- **结论**：300 插件全开相对原版路径多约 **1.35 MB 传输 / 1.34 MB 解码 JS / 12.38 MB JS 堆 / 41 DOM 节点 / 1 个长任务 + 约 420 ms 长任务耗时 / 宿主就绪约 1.2 s**；插件全部打进公共 chunk，单插件禁用几乎不减少下载体积，后续若要降首屏成本需要按区域/插件拆懒加载 chunk 并裁剪默认插件。

---

## 1. 项目占空间

测量：`du -sh`（磁盘占用）/ `du -sb`（字节）、`wc -l`、`find dist -type f`。

| 路径 | `du -sh` | 说明 |
|---|---:|---|
| 仓库总计 | **789 MB** | `tweb/` 下含 `node_modules`、`public`、`dist`、`.git` |
| `src/` | 70 MB | 源码（不含 `src/plugin` 1.6 MB） |
| `src/plugin/` | **1.6 MB** / 158 文件 / **31,876 行**（TS/TSX） | 插件化代码（kernel、services、domains、plugins、ui、tweb、runtime、ecosystem、sdk） |
| `src/components/` | 18 MB（1,479 TS/TSX 文件 / 346,533 行） | 上游 UI 宿主 + 插件接入点 |
| `src/lib/` | 11 MB（其中 `appManagers` 273 文件 / 60,308 行） | 上游 manager/lib |
| `src/helpers/` | 3.0 MB（590 文件 / 33,498 行） | 上游 helper |
| `public/` | **138 MB** | 上游静态资源/旧文件 |
| `node_modules/` | **400 MB** | 依赖 |
| `.git/` | **75 MB** | 仓库历史 |
| `dist/`（最终构建） | **100 MB**（du）/ 101,093,187 字节（约 96.4 MiB） | 1,277 文件，**不入 git（ `.gitignore` 已忽略）** |
| `docs/` | 1.1 MB | 文档与 E2E 截图 |
| `examples/` | 44 KB | 外部插件示例（word-count / message-card） |
| workspace（上级） | 3.9 GB | 含其他项目/仓库 |

`dist` 体积构成：JS 23.24 MB（469 文件，gzip 约 7.52 MB）、`.map` **60.56 MB**、HTML/CSS/字体/wasm/图片等 17.30 MB；最大单文件 `dist-CD-no-p1.js` 2.89 MB、`index.worker-*.js` 1.88 MB / 0.93 MB、`app3-*.js` 0.92 MB。

---

## 2. 构建消耗（最终生产构建）

命令与条件：`NODE_OPTIONS=--max-old-space-size=2048 /usr/bin/time -v ./node_modules/.bin/vite build`；本机 3.8 GiB RAM + 临时 2 GiB `/swapfile`（`swapon` 已启用，构建前已用约 228–249 MiB）。构建后按约定恢复 `src/lib/settingsSearch/generated.ts`。

| 指标 | 数值 |
|---|---:|
| 墙钟 (real) | **1:13.89（73.89 s）**（构建器自报 `built in 1m 11s`） |
| User CPU | 104.93 s |
| System CPU | 13.39 s |
| CPU 利用率 | 160% |
| 峰值常驻内存 (Max RSS) | **2,711,220 KB ≈ 2.59 GiB** |
| 构建产物 | 成功；`check-bundle-mangling`：**checked 460 chunks, no miscompiled defaults and no lost string literals** |
| 构建插件耗时（构建器自报） | solid transform 32.5 s (34%)、asset-import-meta-url 9.3 s、import-analysis 6.8 s、settings-search-index 4.2 s、boot-chunk 3.1 s |

> 说明：最大内存接近 2.6 GiB，超过物理内存 3.8 GiB 的一部分由 2 GiB swap 兜底，因此本机/CI 建议保持 `NODE_OPTIONS=--max-old-space-size=4096`（CI 已设置）与足够内存；`vite build` 约 1–1.5 分钟。

---

## 3. 部署产物大小

- 静态部署目录：`dist/`，**101,093,187 字节 ≈ 101.1 MB（96.4 MiB）**，**1,277 个文件**（最终构建后 `du -sh dist` = 100 MB）。
- 入口与核心：`index.html` **34 KB**；最大业务 JS `dist-CD-no-p1.js` 2.89 MB；Worker/runtime `index.worker-*.js` 1.88 MB + 0.93 MB、`snapshot-worker` 0.76 MB、`worker` 0.75 MB、sandbox bundle 2×0.69 MB。
- JS 合计 23.24 MB（469 文件；gzip 粗估 7.52 MB）；sourcemap 60.56 MB（可删 map 将 dist 降至约 40 MB）；其余 HTML/CSS/字体/wasm/图片等 17.30 MB。
- `?plugins=0` 不下载插件内核 chunk（`src/index.ts` 动态 import 仅在启用插件时加载）；但内置插件代码仍打进公共/UI chunk（见 §4 传输体积对比），并非每插件独立按需下载。
- 本次按要求**未重新部署 Vercel**（由主 agent 后续部署）；上表为可部署产物大小。

---

## 4. 运行时消耗（本地生产 dist 静态服务 + Chromium headless）

方法：`scripts/plugin-perf-bench.mjs` 本地静态服务 `dist/`，Chromium 1259 headless（`--no-sandbox --disable-dev-shm-usage --disable-gpu --enable-precise-memory-info`），**每个场景新建 browser context + new page（冷缓存）**，每场景 3 次取中位数；等待 `load` 后固定 1.5 s 采样；`?plugins=all` / `?plugins=0` / `?plugins=-6`（禁用 `ui.bubble.reply`、`ui.popup.body.stars`、`ui.mediaEditor.tab.crop`、`renderer.quote`、`ui.rtmp.action.copyUrl`、`svc.telemetry`）。原始 3 次样本见 `docs/plugin-p5-perf-runtime.json`。

| 指标（中位数） | `?plugins=all`（300 插件 / 78 slots） | `?plugins=0`（无内核） | `?plugins=-6`（294 插件 / 78 slots） |
|---|---:|---:|---:|
| 插件 active / slot 数 | 300 / 78 | 0 / 0 | 294 / 78 |
| 宿主就绪（`window.__twebPlugins` 获知，ms） | **1,225** | —（无内核） | 1,179 |
| DOMContentLoaded (ms) | 364 | 349 | 303 |
| load event (ms) | 502 | 375 | 431 |
| FCP (ms) | **1,568** | 964 | 1,424 |
| LCP (ms) | **1,752** | 1,128 | 1,620 |
| 传输（transfer，KB） | **2,633.9** | 1,287.9 | 2,633.9 |
| 解码（decodedBody，KB） | **3,117.3** | 1,781.3 | 3,117.3 |
| JS 堆（usedJSHeap，MB） | **20.80** | 8.42 | 19.95 |
| DOM 节点数 | **205** | 164 | 204 |
| 长任务个数 / 总耗时 (ms) | **3 / 592** | 2 / 172 | 2 / 542 |
| 3 次样本范围（FCP / LCP / 长任务 ms） | 1464–1572 / 1672–1828 / 579–597 | 960–1104 / 1092–1224 / 124–204 | 1352–1504 / 1528–1732 / 538–557 |

**对比结论**：

1. **全开 vs 原版（`?plugins=0`）**：传输 +1,346.0 KB（约 2.04×）、解码 JS +1,336.0 KB、JS 堆 +12.38 MB、DOM +41 节点、长任务 +1 个且总耗时 +420 ms（约 3.4×）；FCP 晚约 604 ms、LCP 晚约 624 ms；插件宿主就绪约 **1.23 s**（300 插件全部注册/装配耗时包含在内）。开销主要来自内核+全部内置插件代码和 slot 贡献注册，而不是 78 个 slot 的 DOM（未登录页只渲染少量壳）。
2. **禁用 6 个插件 vs 全开**：插件数 300→294，但传输/解码字节完全一致（**单插件禁用不减少下载**，所有插件在构建期打进同一/公共 chunk）；JS 堆仅少约 0.85 MB、长任务少 1 个（592→542 ms），宿主就绪略快约 46 ms。这证明当前是「构建期全量打包 + 运行期可启停」而非按需懒加载。
3. **与原版基线对比（`workspace/telegram-hack/deployment-perf-log.md`，P4b 49 插件线上）**：当时 49 插件全开 vs 全关约 +1.5 MB 解码 JS / +95 KB 传输 / +3.5 MB 堆；现在 300 插件全开在本地静态服务下传输约 2.63 MB、解码 3.12 MB、堆约 20.8 MB（P4b 线上测得堆 13.7 MB，环境/采样等待不同，仅作量级参考）。功能插件数约 6×，JS 堆增长到约 2.5×，主要体积仍是上游 app 基础包（原版 `?plugins=0` 已 1.29 MB 传输 / 1.78 MB 解码）。

---

## 5. 结论与建议

- **可接受**：本地生产构建 + 300 插件全开冷缓存 FCP ~1.6 s / LCP ~1.8 s、JS 堆 ~21 MB、长任务总计 ~0.6 s，无 page/console error（E2E 0 error）；`?plugins=0` 仍保留原版路径（不加载内核，传输/堆降低约一半）。
- **主要成本**：① `dist` 100 MB 中 60.6 MB 是 sourcemap（部署可关闭/删除，体积可降到 ~40 MB）；② 全部内置插件代码随主包加载，单插件禁用不减小传输；③ 宿主装配 300 插件约 1.2 s 就绪。
- **建议**：
  1. 生产部署关闭 sourcemap（`build.sourcemap=false` 或部署前清理 `*.map`），或至少上传后剔除 map；
  2. 将 P5.3–P5.5 的声明式 UI 插件（尤其 `ui.*` 配置型插件）按 slot/bundle 拆为按需 chunk 或用一个声明式插件目录 JSON 生成，避免 230 个 UI 插件全部进入主 chunk；
  3. 默认 profile 可考虑按需启用大区域（例如 dev/低价值区域默认关闭），同时保留 `standard` 全开；
  4. 线上部署后用真实登录态/网络复测 FCP/LCP/LCP 与长任务（本次无登录、本地静态服务冷缓存，数值用于回归基线而非线上 SLA）。
- **限制**：未测线上 Vercel CDN、热缓存、真实聊天消息渲染路径；`?plugins=0` 无内核所以在无内容物绘制前需等 app 初始化（本地采样等待 1.5 s 后才有 FCP/LCP）；每次新 context 保证冷 HTTP 缓存，但同一 Chromium 进程共享部分缓存与 JIT 预热，3 次取中位数降低波动。

---

## 6. 线上 Vercel 部署复测（2026-12-19 09:30 UTC，commit 526bcca）

- 部署：`vercel deploy dist --prod --project cordis-telegram`，dist 141 MB（补齐 `public/assets`、`changelogs`、favicon/字体等静态资源；vite 配置 `copyPublicDir:false`，部署前必须手动复制这些资源），静态文件 1277+（含资源）；线上 https://cordis-telegram.vercel.app/ 首页 200、字体 200，首页引用 bundle `index-BEebB3je.js` 与本地一致。
- 生产 Chromium headless 验证：首页 200，`?plugins=all` 300 active / 78 slots，0 pageerror / 0 console error。
- 线上冷缓存单次采样（新 page，等待 6s，Chromium --enable-precise-memory-info；与第 4 节本地中位数环境不同，量级参考）：
  - `?plugins=all`：DCL 1357ms、load 1531ms、FCP 3744ms、LCP 3824ms、资源 77、传输 772KB（encoded 1701KB / decoded 3937KB）、JS 堆 21.9MB、DOM 211、长任务 3 个共 513ms、300 active/78 slots。
  - `?plugins=0`：DCL 1560ms、load 1782ms、FCP 3464ms、LCP 3512ms、资源 43、传输 396KB（encoded 1371KB / decoded 2612KB）、JS 堆 10.0MB、DOM 170、长任务 3 个共 205ms、无插件宿主。
- 结论：线上可正常加载 300 插件；全开相对全关约 +376KB 传输、+1.3MB 解码、+11.9MB 堆、+308ms 长任务，功能量 6× 而运行成本增幅可控。FCP/LCP 受首次访问冷连接/字体加载影响偏大，后续可优化首屏懒加载与 sourcemap 剔除。

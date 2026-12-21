# P6-A｜云端生产构建产物基线

这是 **`831bf7d451d11baac6194ca4e9dd87d9a89d13e0`** 的实测快照，不是 P6 裁剪验收。使用 GitHub Actions [Plugin CI #50700631705](https://github.com/zhouyunsheng31/Cordis-Telegram/actions/runs/50700631705)（`plugin-kernel`、第 1 次、成功）上传的 [`cordis-telegram-dist`](https://github.com/zhouyunsheng31/Cordis-Telegram/actions/runs/50700631705/artifacts/17396495735)，是 CI 补齐 `public` 之后的 `dist/`，**不是本机 dist，也不是裸 Vite 构建**。源文件证据只读同一 Git 提交，不读工作树改动。ZIP 58,754,531 B，实际核对 SHA-256 `33fdcd25670c908ad3cace5b3005ff8bc2f9b7c05d11422274338a61cf54cfc0`；GitHub 标记 2026-12-28 00:26:02 UTC 过期。解包后 5,308 文件、137,391,906 B（.js 478 / 23,510,817 B，.mjs 3 / 2,350,687 B，.map 468 / 61,503,854 B）。以下都是文件原始字节，不是下载字节、压缩字节或首屏时长。

## 入口、boot 和 preload

| 项 | HTML 模块入口 `index-BKSC6QN5.js` | 插件启动 `boot-Ws-8b8eS.js` |
|---|---:|---:|
| 自身 | 453,484 B | 658,739 B |
| 直接静态引用 | 1 / 1,135 B | 28 / 1,189,597 B |
| 静态传递闭包（除自身，按文件去重） | 1 / 1,135 B | 35 / 1,313,513 B |
| 当前文件的字面量动态目标 | 20 / 2,794,618 B | 8 / 592,159 B |
| 静态闭包上遇到的第一层动态目标 | 20 / 2,794,618 B | 29 / 3,938,121 B |
| 图中递归可达的静态＋动态目标，扣除全静态闭包 | 445 / 16,490,705 B | 411 / 14,973,072 B |
| `__vite__mapDeps` 表槽 / 调用 | 152 / 15 | 33 / 12 |
| 各自所有 preload 调用的去重并集 | 152 / 7,722,656 B | 33 / 1,704,884 B |

`index.html` 为 34,437 B；HTML 自身声明 1 个 `modulepreload`（`rolldown-runtime-CdcDxHOQ.js`，1,135 B，同入口静态依赖，不重复加总），另有直接 stylesheet 1 个（756,911 B）。三个内联 `<script>` 实际内容分别为 793 B（`bootTheme.inline.ts`）、4,741 B（HTML 自带）、14,339 B（`reader.inline.ts`），合计 19,873 B，包含在 HTML 字节内；另有 1,253 B 内联 `<style>`。

入口的 boot 动态调用对应 `__vite__mapDeps` **35 项 / 1,518,768 B（全是 JS，含 boot 本体）**。减去入口静态闭包的重叠是 **34 项 / 1,517,633 B**，正好等于 boot 静态闭包（含 boot）减去入口静态闭包。boot 的 28 个直接静态依赖包括入口自身；因此不能直接把表中入口和 boot 字节相加当独占费用。最大的非 boot 依赖 `getWornGiftSlug-BQ9PJTf1.js` 为 566,619 B；map 报 20 个源，其中 15 个 `appManagers/utils`，并有 `src/lib/mtproto/schema.ts`。这是一条从插件加载带上旧宿主共享代码的产物证据，不是该 helper 独占 566,619 B。

扫描 481 个 JS/MJS 文件均可解析；全图有 334 个 preload 调用、3 个非字面量 `import()`，无未解析的本地字面量 ESM / preload 目标。`loadTemml` 有一处没有嵌套 `import()` 的 CSS-only preload 仍单列；另有 2 个外部 `node:fs` 字面量分支，不当作本地文件缺失。100 项限制只适用于源码配置的 JS host preload 过滤条件；不能用表槽个数推断运行时同时请求多少文件。静态、动态、预加载是三种不同的图边，不代表任何一条浏览器实际执行的路由。

## 样式、worker、SW

- **CSS**：111 个文件 / 1,586,901 B，0 个 CSS map。HTML 直接链接的 `index-CbeGW9t6.css` 为 **756,911 B**，入口各动态 preload 另列去重 CSS 18 个 / 264,149 B。源树 `style.scss` 有 129 条 `@use`；`src/components` 有 262 个 CSS/SCSS 文件，`src/plugin` 有 0 个实体 CSS/SCSS 文件。仍实测 8 份 TS/TSX 样式字面量，合计 **31,567 B**：A2UI 24,622、Markdown 2,267、LaTeX 502、语法高亮 565、Instant View 620、占位 333、引用 187，7 份全文见于 boot；Plugin Center 的 2,471 B 字面量见于 `pluginCenterLauncher-DwUy1Rtz.js`，不算进 boot。源字面量计数不是完整 CSS-in-JS 枚举，也不是整个 JS chunk 的独占字节。
- **Worker-like**：按 JS/MJS 文件名登记 25 个 / **7,977,034 B**，包括 SW、2 个 worklet、PDF `.mjs` worker（1,327,591 B，无 map）和 `worker-pool` 辅助块候选，不等同于 25 个浏览器 worker 实例。注明名为 worker 的两个 WASM 共 472,190 B，未计入 JS 小计。主 worker 的 396 B stub 直接动态加载 `index.worker-BSxfA6wc.js`；该 chunk 1,883,177 B、455 map 源，含 `src/lib/rootScope.ts` 和 206 个 `appManagers` 源（146 个 utils）。另一个 971,698 B 的 `index.worker-Beo4uXE6.js` 有 123 个源，其中 75 个 `appManagers`、无 `rootScope.ts`。外部插件的 `worker-Dc08ioKn.js` 70,501 B，11 个源中 6 个在 `src/plugin/`。入口有 `waveWorker.min.js`、`decoderWorker.min.js` 两处字面量构造目标不在这份 artifact；不能由此断言其运行分支一定会执行。另有变量/间接构造、blob 或嵌入文本等，不能以产物文件名证明 worker 全覆盖。
- **Service Worker**：`sw-CQ2PWWIk.js` 244,561 B，map 111 源，产物含固定缓存名 `cachedAssets`。`src/lib/serviceWorker/index.service.ts` 的普通静态资源规则是生产、非 Safari、同源、命中指定扩展名后才进入运行时 cache-first；engine frame 有单独路由。`install` 路径未见构建期预缓存清单，`activate` 删除固定缓存；不是构建哈希版本的资源列表。注册点、跳过开关、命中和写入的源码位置见 JSON。未启动浏览器，未观察注册/接管、cache keys、旧缓存升级或离线行为。

## public 对账与构建生成物

`copyPublicDir: false`；以 `831bf7d` 的 `public/` Git blob 对实际 artifact 路径和字节。CI 复制树与根层候选均完整匹配，但「同名同字节」本身不证明由复制产生，根层尤其可能由 Vite 先发出、CI 再跳过。

| 类别 | 跟踪文件 / B | 成品同名同字节 / B | 备注 |
|---|---:|---:|---|
| `public/` 合计 | 5,220 / 133,340,240 | — | 包括历史构建 |
| `assets/` | 3,974 / 34,555,030 | 3,974 / 34,555,030 | CI 整树复制 |
| `changelogs/` | 31 / 28,215 | 31 / 28,215 | CI 整树复制 |
| 根层未被扩展名过滤 | 234 / 13,769,190 | 234 / 13,769,190 | 已存在就不复制 |
| 根层被过滤（js/map/css/mjs/index.html） | 973 / 84,935,030 | 266 / 33,782,674 | 2 同名异字节；705 不在产物；266 不能算复制 |
| 其他目录 | 8 / 52,775 | 8 / 52,775 | `pdfjs-licenses/`；非 CI `cp` 范围，Vite 有专门的 license 输出插件 |

- `scripts/widget-sandbox-plugin.mjs` 配置三个 esbuild 虚拟 ID：`sandbox-bundle`、`renderer-bundle`、`frame-bundle`。实物中两个 `_virtual_sandbox-bundle-*.js` 共 1,387,395 B，无 sibling map；另外记录 map 可见的 renderer、frame 宿主消费块，**不是**两个虚拟字符串的独占体积。esbuild 的输入清单未随 artifact 发布。
- `scripts/settings-search-plugin.mjs` 触发 `src/scripts/generate_settings_search.js`；`src/lib/settingsSearch/generated.ts` 出现在 `registry-BJEe2VNT.js` map 中（整块 79,098 B）。`scripts/inline-scripts-plugin.ts` 的两个入口由源 HTML `data-inline` 确认，产物按 HTML 标签次序对应；内部 esbuild 输入清单未随 artifact 发布。
- `vite.config.ts` 中还登记 `workerCodeCachePlugin`（主 worker stub）、`bootChunkPlugin`（分块）及 preload 上限；这些生成边界不能仅靠产品 TS 的静态 import 图看全。

## 产物与所有权账本对账

以下稳定分母直接来自 artifact 和冻结 Git 树，与账本 owner 名称无关（仅 JS/MJS，不把 CSS 或 map 文件重复算作 JS）：

| 路径证据 | 文件 / B |
|---|---:|
| 有可用 map、至少一个 Git 跟踪源键 | 457 / 17,854,448 |
| 有 map、无 Git 跟踪源键 | 11 / 4,098,375 |
| 无可用 map | 13 / 3,908,681 |

以 [P6-A 归属账本](plugin-p6-a-files.json) 的 `files ∪ gateFiles` 按路径 join，338 块 / 6,223,502 B 得到 1 个已知 owner，119 块 / 11,630,946 B 得到多个，**24 块 / 8,007,056 B 没有 owner 路径证据**。后者正是上表后两类：例如有外部依赖 source label 的 HLS 块和虚拟 external shim 不具有 Git 源键；没有 map 的 PDF `.mjs` 文件、两个 sandbox 虚拟块、worker stub 和 Rolldown runtime 只能以文件名或生成器线索登记，不能补造 owner。CSS 111 块均无 CSS map，另列，不把 HTML `stylesheet` 链接当作源码归属。

已匹配的类别按块去重、跨类别可重叠：`source` 423 块、`vendor` 39、`style` 28、`worker` 18、`plugin` 14、`kernel` 4、`shell` 2、`domain` 与 `generated` 各 1。入口的已知集合跨 shell/plugin/source/vendor；boot 跨 shell/kernel/plugin/domain/source；主 worker 与 SW 均跨 source/vendor/worker。账本仍含待迁移 owner，匹配不是验收；一块只找到一个已知 owner 也不证明它独占该块全部字节。逐块 owner 集可另导出，**不写进冻结基线 JSON**，以免迁移改账本导致同一 artifact 的基线变动。

## 复核与限制

用已安装的仓库 Vite `parseAst` 只解析产物，不导入或执行其代码。`artifact.graph.chunks` 存 JS/MJS 文件字节、可解析的本地静态/动态引用及 compact map 概况；入口与 boot 额外保存 preload 下标、逐调用目标和字节。468 个相邻 v3 maps 给出 4,037 个不同的规范化路径：入口 346 源（含 `rootScope.ts`、30 个 `appManagers`）、boot 144 源（其中 140 个插件、1 个 `appManagers/utils`）。**map 命名只证明存在指向该路径的映射，不能证明每个源的字节、唯一 owner、执行或裁掉后的缺席**。没有 CSS map、部分 JS 没有 map，内联/虚拟/生成 Worker 可以丢失输入；没有构建器输出的模块级 CSS/asset/worker 所属图。P6-B 的最小构建需补所有权与构建 manifest，并以物理删除、冷启动请求/求值、SW 更新验收；当前静态快照不能替代。

下载并解压上述 GitHub artifact 后（需要有权限；过期后需使用保留的同一 ZIP），在仓库根目录执行：

```sh
printf '%s  %s\n' 33fdcd25670c908ad3cace5b3005ff8bc2f9b7c05d11422274338a61cf54cfc0 /tmp/cordis-dist.zip | sha256sum -c -
unzip -q /tmp/cordis-dist.zip -d /tmp/cordis-dist
node -p 'JSON.stringify(require("./docs/plugin-p6-a-build-baseline.json").provenance)' >/tmp/p6-build-provenance.json
node scripts/p6-build-analyzer.mjs --dist /tmp/cordis-dist --ref 831bf7d \
  --provenance /tmp/p6-build-provenance.json --out /tmp/p6-build.json --check-local-edges
cmp docs/plugin-p6-a-build-baseline.json /tmp/p6-build.json
```

可另加 `--inventory-out <file>` 得到全产物 `{path, bytes, kind, sources, trackedSourceKeys, publicSource?}`。`sources` 保留规范化 map 名（可含 `?url`、依赖包或虚拟标识）；`trackedSourceKeys` 仅含同 Git 提交实际跟踪的路径（对能匹配的 `?url` 等后缀取原文件键），用于同归属账本按路径关联，不复制 owner。`publicSource` 仅表示符合复制条件、且成品同路径同 Git blob 字节的候选。加入 `--owner-ledger docs/plugin-p6-a-files.json --owner-out /tmp/p6-build-owners.json` 可另导出 JS/MJS 的已知 owner 集、类别、未匹配键及来源证据；账本提交必须与 `--ref` 相同。`--check-local-edges` 将 HTML 模块/预加载/stylesheet 缺目标、字面量本地 ESM/preload 缺目标、不可解析产物或不支持的 preload 形状视为失败；不是 P6 归属、Worker 或资产全引用门禁。

已验证：脚本语法、实际 ZIP 字节/摘要、实际产物 `--check-local-edges`、两次 JSON 逐字节一致；临时小 fixture 验证静态再导出、模板字面量动态导入、计算动态导入、忽略注释与字符串伪边，删除必要 CSS 后 HTML 和 preload 两条缺失均报告且非零退出。未执行本地构建、类型检查、浏览器或部署。

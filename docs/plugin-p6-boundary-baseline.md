# P6-A｜旧宿主依赖基线

冻结源码：`831bf7d451d11baac6194ca4e9dd87d9a89d13e0`。这是本批实际冻结点（含 A2UI M2/M3 并行变更），不是早期 P6 方案中的 `015def6`，也不是 P5.5 的正则报表。机器账本为 [`plugin-p6-boundary-baseline.json`](plugin-p6-boundary-baseline.json)。

**门禁通过表示旧债没有新增或扩大，不表示插件已经脱离旧宿主。** 即使 `src/plugin` 没有直引 `rootScope`，`boot.ts` 在纯静态引用图上仍能到达它；动态引用也有独立路径。

## 冻结结果

扫描 3,317 个源码文件、解析 32,468 条仓内导入或导出符号边。以下是引用次数；同一个文件、目标、语义下重复出现仍按次数入账。闭包行是模块级路径，不与直接引用加总比较。

| 项目 | 结果 |
|---|---:|
| `rootScope` 模块直连 | 442 值、10 类型；共 434 文件，其中 `components` 347 文件 |
| manager 模块直连 | 273 值、403 类型 |
| `appManagers` 支撑模块直连 | 285 值、9 类型 |
| `appManagers/utils` 直连 | 1,270 值、43 类型；其中 11 个插件文件引用 utils |
| manager 取代理模块直连（`getProxiedManagers` / `apiManagerProxy`） | 152 值、14 类型 |
| debug 模块直连 | 128 值 |
| `MOUNT_CLASS_TO` 定义、读写或整对象传递 | 155 次（其中顶层写入 90 次） |
| 实际热更新 guard 消费 | 1,059 次，303 文件；其中取 `rootScope` 69 次、41 文件 |
| 全局 `rootScope` 读取 | 2 次：`src/plugin/boot.ts`、`src/plugin/services/serviceUtils.ts` |
| `__twebPlugins` 调试全局 | 3 次写入/删除，均在 `src/plugin/boot.ts` |
| 兼容桥模块直连 / token 消费 | 24 / 1；直接消费为 A2UI 的 `ctx.get?.('app.rootScope')` |
| 插件源码 → 旧宿主终点（无动态边） | 3,178 对；46 个源、288 个终点 |
| 插件源码 → 旧宿主终点（含动态边） | 20,304 对；47 个源、432 个终点 |
| 插件到旧宿主路径上的唯一模块边（按成员分账的身份数） | 10,971（14,516） |

### 按源码区域：直连与 P5.5 正则对照

斜线前后为「文件 / 引用」，同一文件同时有值和类型边时，两列均计入；「文件总数」按区域去重。`appManagers` 合计包括 manager、支撑模块和 utils。P5.5 列为历史报告的 `rootScope / appManagers` 直接 import **文件数**，`—` 表示当时未列该区域，不能当作 0。

| 消费源 | P5.5 正则文件 | `rootScope` 文件总数 | 值：文件 / 引用 | 类型：文件 / 引用 | `appManagers` 文件总数 | 值：文件 / 引用 | 类型：文件 / 引用 | guard 读 `rootScope`：文件 / 引用 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `src/components` | 345 / 0 | 347 | 346 / 356 | 2 / 2 | 393 | 328 / 851 | 139 / 208 | 40 / 68 |
| `src/lib`（除 `appManagers`） | — | 40 | 39 / 42 | 1 / 1 | 60 | 42 / 150 | 33 / 90 | 1 / 1 |
| `src/lib/appManagers` | — | 15 | 10 / 11 | 5 / 5 | 165 | 151 / 589 | 45 / 128 | 0 / 0 |
| `src/stores` | — | 11 | 11 / 12 | 0 / 0 | 10 | 8 / 15 | 4 / 6 | 0 / 0 |
| `src/pages` | — | 2 | 2 / 2 | 0 / 0 | 2 | 2 / 3 | 0 / 0 | 0 / 0 |
| `src/helpers` | 16 / 0 | 16 | 15 / 16 | 1 / 2 | 20 | 16 / 29 | 10 / 15 | 0 / 0 |
| `src/plugin` | 0 / 0 | 0 | 0 / 0 | 0 / 0 | 11 | 11 / 191 | 2 / 2 | 0 / 0 |
| `src/index.ts` | — | 1 | 1 / 1 | 0 / 0 | 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| `src/hooks` | — | 2 | 2 / 2 | 0 / 0 | 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| `src/config` | — | 0 | 0 / 0 | 0 / 0 | 1 | 0 / 0 | 1 / 5 | 0 / 0 |
| 其他入口及 `src` 根文件 | — | 0 | 0 / 0 | 0 / 0 | 1 | 0 / 0 | 1 / 1 | 0 / 0 |
| **合计** | — | **434** | **426 / 442** | **9 / 10** | **663** | **558 / 1,828** | **235 / 455** | **41 / 69** |

[P5.5 正则](plugin-p5-shell-scan.md#4-直接引用扫描rootscope--appmanagers)对 `appManagers` 只查裸路径，漏掉 `@appManagers/...` 的 manager、类型和 utils 子路径。A 口径也发现 5 处动态 `rootScope` 加载（`wallet.ts`、`walletTonConnect.ts` 和 `mediaSpoiler.ts`），并把 guard 解构与模块引用分账：同一消费者可能两列都有，不能直接相加。插件仍是 0 个文件直接 import `rootScope`，但两处全局读取（见上表）、兼容桥 token 和下列传递路径均曾落在旧判定之外。两版基于不同提交，数字差异不能一概解释成漏报或新增。

### 插件闭包见证

两条 `boot.ts` 到同一个终点的实际见证：

- 静态：`plugin/boot.ts` → `plugin/plugins/index.ts` → `plugin/plugins/renderers/index.ts` → `plugin/plugins/renderers/codeHighlight.ts` → `lib/langPack.ts` → `lib/rootScope.ts`。
- 动态：`plugin/boot.ts` → `plugin/plugins/index.ts` → `plugin/services/appBridge.ts` → `plugin/services/serviceUtils.ts` → **`import()`** `lib/langPack.ts` → `lib/rootScope.ts`。

另有 `plugin/domains/fine/misc.ts` 动态引入 `appManagers/utils/gifts/updateStarGift.ts`，再到 `appGiftsManager` 及 manager 注册链。这种 utils 并不等于纯 helper；即便某个 utils 当前没有埋入宿主路径，其直连仍单独入账，不是批准名单。

## 扫描和 ratchet

- Node 24 + TypeScript **5.9.3** JS compiler API。使用语法树、模块解析和绑定器，不运行 `tsc`、全量类型诊断、emit 或构建。产品自己的 TS7 CLI 不能替代 JS API。
- 范围：`src/` 的 TS/JS（包括 TSX、JSX、模块后缀、worker 源码、仓内 vendor）和 `sw.ts`；排除 `src/tests/`、`src/scripts/`、独立子模块、生成的样式声明、`dist`、`node_modules`。类型声明可参与解析，但不作为运行时闭包的源或目标。使用 `tsconfig.json`（含 `extends`）的路径别名、相对路径和 `/src/` URL；Vite 查询后缀不改变源文件的归属。仓外包和非源码资源不进入此图。
- 静态 import、re-export（含 barrel）、`import = require()`、`import()`、无本地同名绑定的 `require()` 均入图；`import type`、内嵌 `type`、`export type` 与类型查询单独入账。没有写 `type` 的 import 按值语法保守分类，不猜 tree-shaking 或 TS 擦除效果。动态路径含 `import()` 或运行时 `require()`，不保证浏览器会延迟执行它。
- `window`、`self`、`globalThis`（包括可静态辨识的局部别名）、真实 `MOUNT_CLASS_TO` 和热更新 guard 访问按属性、读写、顶层/嵌套区分；支持属性/方括号、解构和常见 `Object` / `Reflect` 访问。guard 通过 TS 绑定解析真实 hook、provider、重导出和别名；参数与局部同名值不算。顶层指词法上的模块作用域（含静态类字段），不是对 IIFE 或运行控制流的求值承诺。兼容 token 使用明确的 `app.*` / `tg.*` 名单，查调用、方括号访问和 `inject` 声明，不把注释和普通字符串当消费者。
- 每个非声明文件 `src/plugin/**` 都作为潜在插件入口：这比逐个登记当前 manifest 更保守，尚未注册的插件模块也不能引入旧宿主。闭包终点包括 `rootScope`、非 utils 的 `appManagers`、代理模块、debug 模块、兼容桥，以及实际含旧全局/guard/token 消费的源文件。没有对 `contracts/` 或 `platform/` 的整目录豁免。两条搜索通道分别保存无动态边和含动态边的最短见证；另按成员记录路径上的模块边，防止在已知两点间新开一条路、或同一条边新增旧成员而数量不变。
- 每个身份是 `[规则, 源, 目标/属性/tag, 形式, 值或类型, 导入成员, 作用域]`。位置不参与身份（移动行号不误报），重复次数参与。`--check` 对每个身份分别比较容量：退一个旧边，不能换一个新边；同一文件里改成员、访问方式或类型/值也不能净额抵消。减少量单列为 `removed occurrences`。迁移 PR 复核后只应缩紧对应账本条目，避免以后重新引入；不要用当前分支输出重做初始基线。`--freeze` **只**读取上述固定 SHA 的 `git archive`，不读取脏源码，不是绕过门禁的更新命令。

这是源码架构门禁，不是 Vite 产物、实际执行或 Chrome 网络证据。不能解析的运行时构造路径、任意 JS 数据流、动态注册、构建注入、`import.meta.glob`、公共目录旧脚本、HTML/CSS 及 worker 资源注册由后续产物与入口门禁补充。没有把旧债全部消除、构建裁剪或登录回归判为已验。

### JSON 字段

`rows[i]` 为 `[identity, sites, pathId?]`。`identity` 的源始终为 `files` 下标；目标是模块时也为下标，是属性/token 时为字符串。`sites` 为 `[[line, column], …]`，从 1 开始。`paths[pathId] = [previousPathId, spanId]`，沿前缀回溯到 `-1`，反转后得到从插件入口到终点的路径。`spans[spanId] = [fromFileId, line, column, form, toFileId]`。共用前缀避免在数万条闭包记录中重复路径文本；`--check` 会展开新问题的路径供人工定位。

## 复跑

```bash
# 若默认的 typescript 没有 JS compiler API，指向已准备的 5.9.3 包目录。
export P6_TYPESCRIPT_PATH=/absolute/path/to/typescript
node scripts/p6-boundary-scan.mjs --check
node --test scripts/p6-boundary-scan.test.mjs
# 可选：导出当前扫描结果，不动基线。
node scripts/p6-boundary-scan.mjs --json > /tmp/p6-boundary-current.json
```

`--check`：0 无新增/增长，1 有回归，2 扫描或配置错误。实测冻结源码输出：`P6 boundary PASS: 3317 files; 32468 local symbol edges; 41836 debt identities; 0 new/increased; 0 removed occurrences`。13 个独立测试通过，覆盖负例逐项失败、修复后通过、作用域影子、静态/动态传递路径、等量换债和同终点另开路径。本批只运行源码门禁与隔离 fixture，未运行生产构建或浏览器测试。

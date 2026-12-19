# Intelligent UI M1 客户端阶段

日期：2026-12-19　｜　仓库：`tweb`（fork `zhouyunsheng31/Cordis-Telegram`，分支 `plugin-kernel`，M0 `cb184f5` 之后）　｜　范围：A) 数字强转回归修复；B) M1 客户端核心（稳定挂载/草稿隔离、Ark UI for Solid 接入、数据绑定联动、验收场景）。未部署 Vercel、未接真实 Bot、未做自由 HTML 沙箱。

## 结论

- **A 回归修复已完成并独立提交**（`95c85f9`）：`inputMode` 只作为键盘提示，不再参与数字判定；数字字段只按「绑定原值是 JSON number」或「显式 `valueType:"number"`（兼容 `inputType:"number"`）」判定。字符串邮编/编号/`"007"` 即使 `inputMode:"numeric"` 也保持 string 并保留前导零；空值保持 `""`（绝不变成 0）；非法文本保留 string。M0 文档与测试已更新（新增邮编/编号/空值/显式数字回归）。
- **B M1 客户端核心已完成**：稳定挂载与增量合并、本地草稿与已提交快照分离、按 messageId+surfaceId（+peer/mid）会话持久化恢复；`@ark-ui/solid@5.40.3` 精确版本接入（Slider / NumberField / SegmentedControl 按子路径动态 lazy chunk）；原生 Solid 实现 BudgetSummary / Table / 动态 List 及原有 10 组件；实时本地数据绑定、本地 `pricePerUnit` 派生计算、复制配置宿主动作、带唯一 ID/版本/快照的结构化提交与去重；配置器与待办列表验收场景均通过自动化测试。
- **验证结果（本机，按要求在资源受限前完成）**：
  - 定向测试：`pluginIntelligentUIM0.test.tsx` 4/4 通过；`pluginIntelligentUIM1.test.tsx` 6/6 通过。
  - 全量插件测试：**26 文件 320/320 通过**（原 25 文件 314 + M1 6；136.69s）。
  - 全量 `tsc --noEmit`：**0 error**（exit 0）。
  - `vite build`：成功（构建器自报 1m 21s），`check-bundle-mangling.mjs dist`：**checked 468 chunks, no miscompiled defaults and no lost string literals**；构建后已恢复 `src/lib/settingsSearch/generated.ts`。
  - **真实 Chromium M1 E2E 未完成**：临时 Vite dev harness 在当前服务器资源紧张/要求停止构建后中止，已删除临时页面与入口，**没有伪造 `docs/plugin-intelligentui-m1-e2e.json/.png`**；M1 交互由 jsdom 真实渲染链测试验证（真实 `TwebPluginHost` + 300 内置插件 + `SolidMessageText` → `PluginMessageMount` → `a2ui` 插件）。M0 的 Chromium 证据仍保留在 `docs/plugin-intelligentui-m0-e2e.*`。

## A. `inputMode` 数字强转回归修复（commit `95c85f9`）

- 问题：M0 把 `inputMode: "numeric"` 当成数字字段判定条件，字符串邮编 `"02138"`、编号 `"007"`、分钟文本 `"10"` 被强转 number，前导零丢失；清空数字字段也容易误写成 0。
- 修复（`src/plugin/plugins/a2ui/numeric.ts`、`surface.ts`、`catalog.ts`）：
  - 新增 `isDeclaredNumericField(spec)`：仅 `valueType === "number"` 或 `inputType === "number"`。
  - 字段数字判定 = `typeof boundValue === 'number' || isDeclaredNumericField(spec)`；`inputMode` 只保留为 DOM `inputmode` 属性。
  - `coerceTextFieldValue(raw, numericIntent)`：合法十进制有限数 → number；空串 → `""`；非法文本 → 原字符串；清空数字字段得到 `""` 而非 0，之后重新输入数字仍是 number。
  - catalog `TextField` props 增加 `valueType: "string"|"number"?`，描述明确 `inputMode` 只是键盘提示。
- 测试（`src/tests/pluginIntelligentUIM0.test.tsx` 第 2 条更新并扩充）：`"02138"`、`"007"`、`"009"`、`"00123"` + `inputMode:"numeric"` 保持 string；`inputMode:"numeric"` 且绑定值为空串的字段保持 string；number 原值字段清空保持 `""`；显式 `valueType:"number"` 初始字符串归一化、清空/小数/非法文本行为。

## B. M1 客户端实现

### 1. 稳定挂载、增量合并与草稿隔离

- `MessageRendererOutput` 新增可选 `update(ctx) => boolean | void`（`src/plugin/types.ts`、`PluginMessageMount.tsx`）：同一 renderer 且同一消息节点时，`sourceRevision`/`text` 变化走原地更新，不 `replaceChildren`；返回 `false` 才回退整块重挂。`onLayout` 的 `renderMode` 为 `update`。
- `A2UISurface.applyParsed(parsed)`：
  - 含 `createSurface`：以新 payload 为新 base 快照，组件按 ID 增量复用（旧 DOM/组件节点按 ID 保留）。
  - 仅 `updateComponents` / `updateDataModel`：合并到现有 state；`updateComponents` 的组件 `version`/`revision` 单调递增，旧版本不会覆盖新版本。
  - 数据分三层：`baseDataModel`（最近服务端 payload）、`dataModel`（本地草稿）、`lastSubmittedModel`/`lastSubmission`（已提交快照与结构化提交记录）。新 payload 到达时用本地 `dirtyPaths` 覆盖 new base，保留未提交的输入/滑块/列表草稿。
- 旧 `loom.basic.v1` 渲染器改为按组件 ID 复用的 DOM reconciler（Column/Row/Card 按子 ID 顺序插入/移除 delta，TextField/Button/Text/Progress 原地更新），同消息更新时保留输入节点、焦点与滚动，不重建整棵树。
- 新 `intelligent.ui.v1` 渲染器以 Solid 按组件 ID 的响应式节点渲染：`SurfaceNode` 按 `id` 复用组件实例/DOM，properties 通过 revision signal 更新；部分 `updateComponents`、新增/删除组件均原地合并。
- 草稿持久化（`stateStore.ts`）：key 为 `tweb:intelligent-ui:v1:<account>:<bot>:<peer>:<mid>:<messageId>:<surfaceId>`（当前客户端填充 `messageId` 来自 `peerId:mid`，并带 `peerId`/`mid`；`accountId`/`botId` 是 `SurfaceScope` 可选槽位留给 M2）。优先 sessionStorage、失败时退回内存；保存 `draftModel`、`dirtyPaths`、`numericFields`、`submittedModel`、`lastSubmission`。消息滚动卸载/重挂后按同一 messageId+surfaceId 恢复，不同 messageId 即使 surfaceId 相同也互不串值。

### 2. 组件与 Ark UI for Solid 接入

- 依赖：`@ark-ui/solid@5.40.3`（精确版本，`package.json` devDependencies + `pnpm-lock.yaml`）。
- 主 chunk 不静态引入 Ark：`a2ui/surface.ts` 对 `intelligent.ui.v1` 通过 `import('./intelligent/solidSurface')` 动态加载 Solid 层；Solid 层再对 `./ark/slider`、`./ark/numberField`、`./ark/segmentedControl` 各自动态 import，仅在组件实际出现时加载对应子路径 chunk（Vite 构建产生独立 chunk，见下）。
- `vite.config.ts` 测试配置：`test.server.deps.inline: [/@ark-ui\/solid/, /@zag-js\//, /@solid-primitives\/keyed/]`。原因：Vitest 外部化这些依赖时它们解析到 pnpm 嵌套的 peer `solid-js@1.9.17`，与 tweb vendored Solid 1.9.9 形成两份 Solid，机器状态无法驱动 UI；inline 后走 Vite alias，测试与生产均使用同一 vendored Solid。生产 sourcemap 检查未发现 `node_modules/solid-js` 源码进入 dist。
- 组件清单：
  - 旧 `loom.basic.v1` 10 组件原样兼容：Column、Row、Card、Heading、Text、Badge、Button、TextField、Divider、Progress。
  - 新 `intelligent.ui.v1`（16 组件）：上述 10 个 + **Slider**（Ark UI Slider）、**SegmentedControl**（Ark UI SegmentGroup）、**NumberField**（Ark UI NumberInput，步进/精确输入）、**BudgetSummary**（原生 Solid，绑定输入/单价/预算条/超预算颜色+文字）、**Table**（原生 Solid 只读表格，单元格支持 `@path` 动态绑定）、**List**（动态待办列表，绑定数组、稳定 `id` key、增删/勾选/标题与日期/备注编辑、计数、空日期隐藏日期提示、`filter`/`hideDone` 条件显示）。
  - 样式全部为 `src/plugin/plugins/a2ui/index.ts` 内 `.iui-*` CSS + tweb token（`var(--primary-color, #3390ec)` 与 `currentColor`/半透明灰），未引入任何设计系统 CSS。
- Catalog 与模型摘要：`catalog.ts` 导出 `INTELLIGENT_UI_CATALOG`、`CATALOGS`、`getCatalogDefinition`、`isSupportedCatalog`、`isIntelligentCatalog`、`buildCatalogPromptSummary(catalogId)`；`a2ui` 服务暴露 `prompts`/`catalog`/`getCatalog`/`buildPromptSummary`。摘要由 catalog 自动生成，包含：信封格式（`createSurface`/`updateComponents`/`updateDataModel`/`deleteSurface`）、根组件须为 `root`、`{"@path":"/..."}` 绑定、本地交互不调模型、每个组件 props+描述、宿主复制动作格式。模型侧要点：Slider 负责范围/步长；SegmentedControl 负责少量互斥选择；NumberField 负责精确数字；BudgetSummary 绑定当前值与单价（`items[].unitPrice` 或 `pricePerUnit` map），本地函数 `pricePerUnit(qty, unitPrice)` 计算；Button 的 `event` 动作才提交，`host:"copy"` 由宿主本地复制。

### 3. 数据绑定实时联动与提交

- `A2UISurface.setDraftValue(path, value)`：任意控件本地输入同步写入 `dataModel`，标记 dirty，`recomputeDerived()` 重算派生值并通知 Solid surface（legacy 路径同步 incremental DOM），并持久化草稿。**拖动 Slider/改 NumberField/分段选择都不会调用 action、不会 `sendText`、不调用模型**。
- `BudgetSummary`：`computeBudgetSummary(spec, dataModel)` 读取绑定数量与单价，`total = sum(pricePerUnit(qty, unitPrice))`（四舍五入到分），`remaining = budget - total`，`over = max(0,total-budget)`，`isOver = total > budget`；`derivedPaths` 将 `total`/`remaining`/`over`/`overBudget` 写回 dataModel，Text/Table 等绑定这些路径实时更新。渲染同时给出颜色（`iui-budget--over` / 红条）与文字（`超出 ¥12`、`预算剩余 ¥28`、`预算刚好用完（剩余 ¥0）`）。
- 提交：`triggerAction(name, context, meta)` 使用当前最新 `dataModel` 生成 `submissionId`（`crypto.randomUUID` 优先，否则时间戳+序号+随机）、`version`（surface contentVersion）、`snapshot`（完整草稿快照）、`context`、`at`；同一 action + 相同 context 在 800ms 内去重，Button 在 pending 时显示 `busyText`（默认 `分析中…`）并禁用避免重复点击。
  - 仍按 M0 文本格式通过 `actions.sendText` 发送 `[A2UI:<surfaceId>] <name> <context-json>`，保持 M0 兼容。
  - 同时发出 `tweb/intelligent-ui-submission` / `session/intelligent-ui-submission` 事件，payload 的 `tweb/a2ui-action` 也带 `submissionId`/`version`/`snapshot`/`submission`；`a2ui` 服务提供 `listSubmissions(surfaceId?, messageId?)`、`getLastSubmission(...)`。`lastSubmittedModel` 与当前 `dataModel` 分离。
- 宿主动作：Button 的 `action.host === "copy"` 用最新 `context` + `template` 生成文本，优先 `navigator.clipboard.writeText`，失败退回 textarea/execCommand；发出 `tweb/intelligent-ui-host-action` / `session/intelligent-ui-host-action`，服务 `listHostEvents(...)`；`hostEvents` 记录文本，不发送聊天消息、不触发模型调用。

### 4. 验收场景结果（jsdom 真实渲染链，`pluginIntelligentUIM1.test.tsx` 6 条）

1. **配置器**（`intelligent.ui.v1`，Slider CPU 1–8 步长 1、SegmentedControl 内存 2/4/8/16、NumberField 存储 20–200 步长 20、预算 100，单价 CPU20/内存6/存储0.2）：
   - 初始 2 核/4G/40G = **¥72，剩余 ¥28**；Table 当前选择行 `2/4/72`。
   - CPU 2→4 核 = **¥112，超出 ¥12**（`over=12`、`remaining=-12`、红条/文字状态）。
   - 内存 4→2G = **¥100，预算刚好用完**（remaining 0、over 0、非超预算）。
   - NumberField 键盘步进 +20 → 存储 60 → ¥104 超 ¥4；-20 回 40 → ¥100；精确输入 60/40 同样实时联动。
   - 连续 20 次滑块移动（每次值都变化，最终回 4 核）→ **actions 0、sent 0**。
   - 复制配置 → host action 文本 `CPU 4 核 / 内存 2 GB / 存储 40 GB / 月费 ¥100 / 预算 ¥100`，sent 0。
   - 提交「帮我选」→ action context 为最新 `{cpu:4, memory:2, storage:40, budget:100, total:100, remaining:0, overBudget:false}`，含唯一 `submissionId`/`version`/`snapshot`，`actions.sendText` 文本为 M0 格式；重复点击被去重（actions/sent 仍 1）。
   - 提交后继续改滑块：draft `dataModel.cpu=5`，`lastSubmittedModel.cpu=4` 且快照 `derived.total=100`，已提交与草稿分离。
2. **待办动态列表**：初始 2 项/完成 1/未完成 1；t1 有日期提示、t2 日期为空不显示；清空 t1 日期提示消失且条目保留；勾选 t1 完成计数变 2/0；筛选「未完成」空状态、计数仍正确；切回全部；新增待办得到稳定 id `item-1`；删除 t2 后 t1、item-1 DOM 节点保持同一节点（稳定 key）；同一 surfaceId 另一条消息（不同 messageId）完全隔离；卸载再重挂恢复草稿（总 2/完成 1/未完成 1、item-1 存在、t2 已删、日期提示仍隐藏）。
3. **稳定更新与版本合并**：同消息 `sourceRevision/text` 更新（full `createSurface` 改标题/CPU 单价/新增组件/新 base 默认值）→ Slider/TextField/SegmentedControl/BudgetSummary DOM 节点保持同一引用、焦点留在输入框、已输入草稿保留、新增组件出现、派生总价按新单价重算（¥116）；随后仅 `updateComponents`（无 `createSurface`）更新 title 到 v3 并合并，旧版本 v2 被忽略。旧 `loom.basic.v1` 同消息更新同样保留输入节点/焦点/草稿并原样更新标题与新增组件。
4. **本地公式**：`pricePerUnit(4,20)=80`、`pricePerUnit(40,0.2)=8`；`pricePerUnit` map 与 `items[].unitPrice` 两种配置均通过 `computeBudgetSummary` 验证（总数/剩余/超出）。
5. **Catalog/服务元数据**：`catalogId=loom.basic.v1`、`intelligentCatalogId=intelligent.ui.v1`；`getCatalog` 未知返回 null；prompt summary 含全部新组件名、`@path` 绑定说明与 catalog id。
6. **旧版兼容**：M0 4 条测试全部通过（真实链渲染、修改提交、数值规则回归、消息隔离/降级/禁用启用）。

### 5. 构建体积（M1 生产构建，`vite build`）

- 构建产物：`dist` JS chunks **478 个**；`check-bundle-mangling` 检查 **468 chunks** 通过；主入口 `index-yDpbpXc-.js` **453,484 B / gzip 154,408 B**（源 map 确认未包含 `@ark-ui`/`intelligent` 模块源码）。
- Ark / Intelligent 动态 chunk（大小 / gzip -9）：

| chunk | bytes | gzip | 来源 |
|---|---:|---:|---|
| `solidSurface-DFbmBWMf.js` | 27,885 | 7,563 | Intelligent Solid 渲染层（动态 import） |
| `slider-Dv2qRKTk.js` | 22,436 | 7,424 | `@ark-ui/solid/slider` 子路径 |
| `numberField-CPV9coR5.js` | 36,109 | 11,251 | `@ark-ui/solid/number-input` 子路径 |
| `segmentedControl-CIU7tg3v.js` | 14,888 | 5,235 | `@ark-ui/solid/segment-group` 子路径 |
| `HOPBYFHD-Pjda6bLS.js` | 21,580 | 8,569 | Ark 内部共享 chunk（locale/environment） |
| `mutation-observer-BI9mH-3n.js` + `resize-observer-C2knNzux.js` + `memo-C7lyZSUT.js` | 2,485 | 1,453 | Ark 共享小 chunk |
| **合计** | **125,383** | **41,495** | 仅当消息使用 `intelligent.ui.v1`/对应组件时按需加载；旧 A2UI 与普通消息不加载 |

- 对比：M0 时无 Ark 依赖；新增全部按需 chunk gzip 约 **41.5 KB**（其中三个 Ark 控件子路径 + 共享 chunk 约 32.5 KB gzip）。未把 Ark 整包静态打入主入口。

## 遗留与 M2 建议

- **真实 Chromium M1 E2E 待补**：本轮临时 dev harness 在服务器资源受限/要求停止后中止，未生成 `docs/plugin-intelligentui-m1-e2e.json/.png`；后续资源恢复时可用参考 `pluginIntelligentUIM0` 的临时 harness 方式补做配置器/待办/稳定更新/重挂与剪贴板真实浏览器回放，并保留现有 M0 E2E 证据。
- **真实 Bot 端到端**：独立测试 Bot 身份/提示词/发送链路仍待星协调；M1 只完成客户端侧。
- **M2 Bot 适配器与提交协议**：当前仍用 M0 文本格式回传并附加结构化 submission 事件；M2 需要按 `submissionId` 去重、携带版本/预期 revision、支持原卡更新（SSE/WebSocket/HTTPS）、人可读提交摘要、断线恢复与同名控件多会话隔离（`accountId`/`botId` 槽位已在 `SurfaceScope`/state key 预留）。
- **草稿合并策略**：M1 对本地 `dirtyPaths` 一律保留（新 payload 不覆盖未提交编辑）；M2 应按 server revision/ack 清理已提交的 dirty path，并处理冲突提示/撤销。
- **M1-H 自由 HTML 沙箱**：独立 iframe、CSP/资源限制、尺寸/状态桥、异常恢复与离屏暂停未做；图表（Chart.js 按需）、排序/筛选表格（TanStack）、完整 A2UI 1.0 schema 校验/函数/日期/Tabs 等未做。
- **Ark/Solid 升级风险**：Ark 5.40.3 peer 支持 Solid 1.9，但 pnpm 会带一份嵌套 `solid-js@1.9.17` peer；测试必须保持 `test.server.deps.inline` 使 Ark/Zag 使用 vendored Solid。升级 Solid 2 / Ark 6 前需重新验证单 Solid、生产 sourcemap 与 chunk 体积。

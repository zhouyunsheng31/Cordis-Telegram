# tweb 插件化 P2a：UI slots 与内置 UI 插件

> 仓库：`zhouyunsheng31/tweb`（fork 自 `morethanwords/tweb`，GPL-3.0）
> 分支：`plugin-kernel`
> 状态：P2a 已于 2026-12-19 落地（UI slot 协议/注册表/权限/Solid 绑定 + 12 个内置可启停 UI 插件 + 19+2 条新测试）；P0/P1/P1.5 既有行为保持兼容。
> 前置文档：`docs/plugin-architecture.md`、`docs/plugin-p1-services.md`、`docs/plugin-p1.5-config-visibility.md`
> 后续：P2b 外部插件沙箱运行时（本阶段不做，但声明式 schema / host component / action 协议已为其预留边界）

---

## 0. 一句话结论

P2a 在 Cordis 4 插件内核上补上了 **UI slot 扩展点**与一批 **真实、可独立启停的 UI 插件**：

- 内核新增 `UISlotRegistry`（服务 token `uiSlots`，`trusted`）与外部安全贡献 API `uiContributions`（`external`）：支持 `first` / `list` / `tokens` 三类 slot、keyed 选择器、优先级 + order + 注册顺序排序、`when` 声明式条件、`null`（接管并隐藏）与 `undefined`（放弃）区分、失败隔离与可逆注销；
- 遵守 P1.5 可见性分级：**UI 插件默认 `external`**，只能拿到 `uiContributions` 声明式贡献 API 与 slot 数据；原生 `render` 回调只允许 `trusted` / `internal` 插件，external 插件注册原生回调会抛 `PluginVisibilityError`（新错误码 `VISIBILITY_UI_DENIED`）；
- 声明式 UI schema（`text` / `element` / `fragment` / `host`）纯 DOM 构建、标签与属性白名单、无 innerHTML、无 `on*` 事件属性；`element.action` 只派发 `session/ui-action` 事件（external 可见域），不执行插件代码；
- 12 个内置 UI 插件（全部 `visibility: 'external'`、`inject: ['uiContributions']`、manifest `contributes.ui` 声明式贡献）覆盖：气泡尾部时间/编辑导入徽标/浏览数/发送已读状态/回复数、富文本输入栏工具栏按钮、设置页语言/快捷键条目、设置侧栏帮助分区、主题 CSS 变量覆盖；
- 所有接入点默认回落原实现：**未加载内核（`?plugins=0`）或插件禁用/失败时，原 UI 代码路径不变**；插件启用时接管对应部件，配置 `show: false` / `hiddenKeys` 可隐藏，运行时启停热插拔（DOM 与 Solid 均响应）；
- 新测试 `pluginUI.test.tsx` 19 条 + `pluginUIToolbar.test.ts` 2 条；`bubbleImportedForward.test.ts` 增补 2 条真实 `MessageRender.setTime` / `ChatBubbles` 集成测试；复跑既有测试全部通过，合计 **138/138**；隔离 `tsc --noEmit` **0 error**。

---

## 1. 协议与注册表

### 1.1 核心类型（`src/plugin/ui/types.ts`）

```ts
type UISlotDefinition = {
  name: string;
  description: string;
  kind: 'first' | 'list' | 'tokens';
  keyed?: boolean;            // 需要按 key 选择（如 composer.toolbar / settings.page）
  visibility?: ServiceVisibility; // 默认 external（所有档位可贡献）
  contextFields?: string[];
};

type UISlotContribution = {
  id: string;                 // slot 内唯一
  slot: string;
  key?: string;               // keyed slot 必填
  pluginId?: string;
  priority?: number;          // 越大越先；默认 0
  order?: number;             // 同优先级越小越先；默认 0
  title?: string;
  when?: {equals?, notEquals?, exists?, truthy?}; // 声明式上下文匹配
  schema?: UISlotDeclarativeNode | null; // 声明式 schema；null = 接管并渲染为空
  render?: (ctx) => output;   // 原生回调；仅 trusted/internal
  pluginConfig?: PluginConfig; // 宿主为 manifest 贡献注入的已解析配置
};
```

`UISlotContexts` 为内置 slot 提供类型化上下文（`bubble.time` 的 `date/includeDate/editDate/editedPrimary/isHeader`、`composer.toolbar` 的 `key/buttons`、`theme.tokens` 的 `themeName/isNight/baseColors` 等）；通过 declaration merging 可扩展自定义 slot。`UISlotRegistry` 的 `registerContribution<Ctx>` / `resolveFirst<Ctx>` 保持 `slot -> context` 的类型约束。

### 1.2 解析语义与排序

- 排序：`priority` 降序 → `order` 升序 → 注册序号升序（稳定）。
- 匹配：keyed slot 要求 `contribution.key === ctx.key`；非 keyed slot 若 `ctx.key` 与贡献 `key` 同时存在则需相等；`when` 做声明式谓词匹配；原生贡献可额外声明 `match(ctx)`。
- `resolveFirst(slot, ctx)`：首个匹配贡献若 `render/schema` 返回 `undefined` 视为放弃（decline），继续尝试下一个；返回 `null` 视为**接管并隐藏**（阻止更低优先级贡献和原 UI 回落）；抛错/无效声明式节点/未知 host 组件 → 记录错误并继续尝试下一个（最终回落原实现）。
- `resolveAll(slot, ctx)`：`list` slot 按顺序收集所有非 `null`/非 `undefined` 的成功输出。
- `resolveKeyed(slot, ctx)`：每个 key 取排序最靠前的成功贡献（`null` 仍作为该 key 的“隐藏”获胜者），返回 `{byKey, order}`；`listKeys(slot)` 列出已声明 key。
- `resolveTokens(slot, ctx)`：`tokens` slot 按排序从高到低合并普通对象；同一 token 高优先级先占位，低优先级只补充缺失键；`show: false` 与非法值忽略。
- 通用配置：任何声明式贡献的 `pluginConfig.show === false` 都会返回 `null`（接管隐藏）；插件被禁用时贡献直接注销，因此是**回落原行为**而不是隐藏——二者语义明确区分。
- 生命周期：`registerContribution` 返回幂等 `disposer()`；每次变化通知 `subscribe` 监听器（宿主转发给 `subscribePluginHost`，驱动 UI 热更新）。

### 1.3 声明式 UI schema 与外部边界

`src/plugin/ui/declarative.ts` 只渲染以下节点，**不解析 HTML、不执行插件回调**：

| 节点 | 说明 |
|---|---|
| `{type:'text', text}` | 文本节点（textContent） |
| `{type:'element', tag?, className?, text?, title?, attrs?, children?, action?, payload?}` | 标签白名单：`span/div/i/b/em/strong/small/p/section/label/button/br`；属性白名单：`class/title/role/dir/tabindex/disabled/type/aria-*/data-*`，忽略 `on*`/`style` 等；`action` 点击只派发 `session/ui-action`（payload：`{slot, contributionId, pluginId, action, payload}`） |
| `{type:'fragment', children?}` | DocumentFragment |
| `{type:'host', component, props?}` | 调用槽上下文 `ctx.hostComponents[component](props, ctx, contribution)`；未知组件/异步返回抛错并走失败回落 |

**安全边界**：external 插件只能提交 schema/data（JSON 可表达），不接收内部上下文对象；`hostComponents` 由宿主在具体接入点提供（如 `time`、`timeBadge`、`views`、`sendingStatus`、`replies`、`toolbarButton`、`settingsRow`、`settingsHelpSection`、`themeTokens`），插件不能凭空调用宿主未暴露的组件。后续 P2b 外部运行时只需把这套协议原样搬到 Worker/QuickJS RPC，无需改 slot 协议。

### 1.4 manifest 声明贡献与程序化贡献

1. **manifest 声明（内置插件与未来外部插件共用）**：

```ts
manifest: {
  id: 'ui.bubble.time',
  visibility: 'external',
  inject: ['uiContributions'],
  defaultConfig: {show: true},
  contributes: {
    ui: [{
      slot: 'bubble.time',
      id: 'time',
      priority: 100,
      schema: {type: 'host', component: 'time'}
    }]
  }
}
```

宿主在插件 fiber 变为 active（`markActive`）时自动注册 `manifest.contributes.ui`，并按插件的**有效可见性**校验；声明中出现 `render` 回调会被拒绝并记错误日志；插件 disable / pending / failed / dispose / reload 时自动注销并重新注册（新配置生效）。`pluginConfig` 自动注入为该插件当时解析后的配置（`show`、`hiddenKeys`、`tokens` 等）。

2. **程序化注册（`uiContributions` / `uiSlots`）**：

- `ctx.get('uiContributions')` 在插件 apply 上下文被宿主代理为**按 pluginId 绑定的安全 API**（`PluginUIContributor`）：`register(contribution)`、`registerDeclarative(contribution)`、`list(slot?)`；注册的贡献自动打上 `pluginId`，在插件禁用/卸载时由宿主统一清理，无需手写 `ctx.effect`。
- external 插件通过 `uiContributions.register({render})` 注册原生回调 → 抛 `PluginVisibilityError`（`VISIBILITY_UI_DENIED`），只能 `registerDeclarative` 或仅 schema；`trusted/internal` 插件可注册原生回调。
- `uiSlots` 是原始内核注册表（服务可见性 `trusted`）：宿主集成/测试/trusted+ 插件可直接 `ctx.get('uiSlots')` 使用；external 插件在 manifest 中 `inject: ['uiSlots']` 会被 P1.5 计划阶段判定 `visibility-denied`。
- `host.getPluginApi(pluginId).ui` 暴露同一套按 pluginId 绑定的贡献 API；`host.getUISlots()` 返回注册表；`window.__twebPlugins` 新增 `slots()`、`slot(name?)`、`contributions(slot?)`、`uiContributor(pluginId)`。

### 1.5 可见性与服务/事件分级

| token / 事件 | 可见性 | 说明 |
|---|---|---|
| `uiContributions` | `external` | 插件安全贡献 API（按 pluginId 绑定，external 只允许声明式） |
| `uiSlots` | `trusted` | 原始 slot 注册表（原生 render、slot 定义） |
| `session/ui-action` | `external`（session 域） | 声明式 `element.action` 派发的动作事件 |

---

## 2. Slot 列表（13 个内置 slot）

| slot | kind | keyed | 上下文（宿主组件） | 接入点 | 回落行为 |
|---|---|---|---|---|---|
| `bubble.time` | first | — | `date/includeDate/editDate/editedPrimary/isHeader`（host `time`） | `messageRender.setTime`、`bubbles.makeBubblelessHeaderTime` | 原 `makeTimeOf(timeParts)` |
| `bubble.edited` | first | — | `kind: edited/updated/imported`（host `timeBadge`） | `messageRender.setTime` | 原 `makeEdited/makeUpdated/makeImported` |
| `bubble.views` | first | — | `views/forwards`（host `views`） | `messageRender.setTime`、`bubbles.makeBubblelessHeaderTime` | 原 `makePostViews` + `channelviews_filled` 图标 |
| `bubble.status` | first | — | `status: sending/sent/read/error`（host `sendingStatus`） | `bubbles.setBubbleSendingStatus` | 原 `SendingStatusIcon(status, 'time-sending-status')` |
| `bubble.replies` | first | — | `count`（host `replies`） | `bubbles.setBubbleRepliesCount` | 原 `.time-replies` span（数字 + reply 图标） |
| `bubble.parts` | list | — | `messageId/peerId/mid/isOut/isChannelPost/views/chatType` | `bubbles.renderMessage` 结束处（追加到 `.bubble-content`） | 无贡献时不插入任何节点 |
| `bubble.after` | list | — | 同上 | `bubbles.renderMessage` 结束处（追加到 `.bubble` 外层） | 无贡献时不插入任何节点 |
| `composer.toolbar` | first | ✓ | `key/buttons`（host `toolbarButton`） | `toolbarSlots.appendToolbarSlotButtons`（`richMessageInput/toolbar.ts`） | 原按钮节点（7 个：`ai/plus/list/table/link/code/math`） |
| `composer.toolbar.extra` | list | — | `buttons`（host `toolbarButton`） | 同上，追加在底部按钮之后 | 无贡献时不追加 |
| `sidebar.section` | first | ✓ | `key`（host `settingsHelpSection`） | `settings.tsx`（`key: 'help'`，额外 key 追加） | 原 FAQ / Ask a question `<Section>` |
| `sidebar.section.extra` | list | — | — | 预留（与 `sidebar.section` 额外 key 配合） | — |
| `settings.page` | first | ✓ | `key`（host `settingsRow`） | `settings.tsx`（`key: 'language' | 'shortcuts'`，额外 key 追加） | 原 Language / Keyboard shortcuts `<Row>` |
| `theme.tokens` | tokens | — | `themeName/isNight/baseColors`（host `themeTokens`） | `themeSlotTokens.applyThemeSlotTokens` ← `themeController.applyTheme` | 不写任何变量（原主题结果） |

> 说明：`composer.toolbar` 按 key 逐项解析（7 个键固定顺序循环），因此单个按钮插件被禁用时只回落该按钮；`settings.page` / `sidebar.section` 用 keyed 解析 + 原 JSX 回落：`byKey[key]` 不存在 → 回落原 `<Row>/<Section>`，存在且 `node === null` → 隐藏（配置 `show:false` 或 schema `null`），存在且有节点 → 渲染贡献；未在原始 key 集合中的新 key 通过 `entries` 追加。

---

## 3. 内置 UI 插件清单（12 个）

所有插件 manifest 均为 `visibility: 'external'`、`inject: ['uiContributions']`、`order: 120`、`tags: ['ui', 'ui-slot', ...]`，由 `src/plugin/plugins/ui/` 导出；全部默认启用以保证默认 UI 与原界面一致（`DEFAULT_PLUGIN_CONFIG` 自动追加行，`standard/web/experimental` 全开，`minimal` 显式禁用，`vanilla` 仅 app-bridge，新增 `ui` bundle 可单独启用这 12 个）。

| 插件 id | 名称 | 贡献 slot (key / id) | 默认配置 | 说明 / 禁用后回落 |
|---|---|---|---|---|
| `ui.bubble.time` | 气泡尾部时间 | `bubble.time` (`time`) | `{show: true}` | host `time` → `makeTimeOf`；`show:false` 隐藏时间文本 |
| `ui.bubble.edited` | 编辑/导入徽标 | `bubble.edited` (`badge`) | `{show: true}` | host `timeBadge` → `makeEdited/makeUpdated/makeImported` |
| `ui.bubble.views` | 频道帖浏览数 | `bubble.views` (`views`) | `{show: true}` | host `views` → `makePostViews` + 浏览图标 |
| `ui.bubble.status` | 发送/已读状态 | `bubble.status` (`status`) | `{show: true}` | host `sendingStatus` → `SendingStatusIcon`；`show:false` 不渲染图标 |
| `ui.bubble.replies` | 气泡回复数 | `bubble.replies` (`replies`) | `{show: true}` | host `replies` → `.time-replies` |
| `ui.composer.toolbar.formatting` | 输入栏格式按钮 | `composer.toolbar` key `plus/list/table` | `{show:true, hiddenKeys:[]}` | host `toolbarButton` 返回原按钮；`hiddenKeys` 隐藏指定按钮 |
| `ui.composer.toolbar.insert` | 输入栏插入按钮 | `composer.toolbar` key `link/code/math` | `{show:true, hiddenKeys:[]}` | 同上 |
| `ui.composer.toolbar.ai` | 输入栏 AI 按钮 | `composer.toolbar` key `ai` | `{show:true, hiddenKeys:[]}` | 同上 |
| `ui.settings.language` | 设置页语言条目 | `settings.page` key `language` | `{show: true}` | host `settingsRow` 渲染原 `<Row>`；禁用后原 JSX 行 |
| `ui.settings.shortcuts` | 设置页快捷键条目 | `settings.page` key `shortcuts` | `{show: true}` | 同上 |
| `ui.sidebar.section.help` | 设置侧栏帮助分区 | `sidebar.section` key `help` | `{show: true}` | host `settingsHelpSection` 渲染原 FAQ/Ask `<Section>` |
| `ui.theme.tokens` | 主题变量覆盖 | `theme.tokens` (`tokens`) | `{show:true, tokens:{}}` | host `themeTokens` 返回 `pluginConfig.tokens`；空对象默认不改主题；禁用后重新应用主题会移除此前写入的变量 |

配置示例：

```js
__twebPlugins.setConfig('ui.theme.tokens', {tokens: {'--primary-color': '#ff6699'}})
__twebPlugins.setConfig('ui.composer.toolbar.insert', {hiddenKeys: ['link', 'math']})
__twebPlugins.setConfig('ui.bubble.edited', {show: false})
__twebPlugins.disable('ui.bubble.views')      // 回落原 views 渲染
__twebPlugins.enable('ui.bubble.views')
```

---

## 4. 接入点与回落矩阵

| 文件 | 改动 | 回落条件 |
|---|---|---|
| `src/components/chat/messageRender.ts` | `setTime` 改为 `buildArgs(inner)` 工厂，时间/徽标/浏览数走 `resolveSlotFirstNode`；外层 `.time` 与内层 `.time-inner` 各构建一次，未命中插件时与原 DOM 完全一致 | 无活动宿主 / slot 无贡献 / 贡献 decline/error → 调用原 `makeTimeOf`/`makeEdited`/`makePostViews` 逻辑 |
| `src/components/chat/bubbles.ts` | `makeBubblelessHeaderTime`（时间/浏览数）、`setBubbleSendingStatus`（状态图标）、`setBubbleRepliesCount`（回复数）、`renderMessage` 末尾追加 `bubble.parts`（`.bubble-content`）与 `bubble.after`（`.bubble`） | 各点各自 fallback 原实现；`bubble.parts/after` 无贡献时不插入节点 |
| `src/components/richMessageInput/toolbarSlots.ts` + `toolbar.ts` | 抽出 `appendToolbarSlotButtons` 组装底部工具栏按钮：按 7 个 key 逐个 `resolveSlotFirstNode('composer.toolbar', ...)`，再 `appendSlotList('composer.toolbar.extra')` | `resolveFirst` 返回 `undefined` → append 原按钮；`null` → 隐藏（`hiddenKeys`） |
| `src/components/sidebarLeft/tabs/settings.tsx` | `createKeyedSlotAccessor('settings.page')` 接管 language/shortcuts 行（`Show` + 原 JSX fallback）并追加额外 key；`createKeyedSlotAccessor('sidebar.section')` 接管 help 分区并追加额外 key；宿主组件通过 `renderSolidSlotNode` 复用原 Solid `<Row>/<Section>` | `byKey[key]` 不存在（插件禁用/未装）→ 渲染原 JSX；`node === null` → 隐藏；额外 key 只渲染有节点的贡献 |
| `src/helpers/themeController.ts` + `src/plugin/tweb/themeSlotTokens.ts` | `applyTheme` 在结束（含 `messageColors` 为空提前返回分支）调用 `applyThemeSlotTokens`；按优先级合并 token 写入 `element.style`，用 WeakMap 记录上次写入键，禁用/重载后下一次应用主题自动移除 | 无宿主 / 无贡献 / `tokens` 为空 → 无操作；移除旧 token 只删本 slot 写过的键 |
| `src/plugin/tweb/uiSlotsBridge.ts` + `UISlotSolid.tsx` | 运行时桥：`resolveSlotFirstNode` / `resolveSlotKeyedNodes` / `appendSlotList` / `resolveSlotTokens`、输出归一化（Node/string/`{node,dispose}`）、Solid 热更新 accessor 与 `UISlotFirst`、`renderSolidSlotNode` | 无活动宿主时所有查询返回 `undefined`/空，不引入内核 chunk 到热路径（仅 runtime + type-only import） |

---

## 5. 启停方式与调试 API

- **配置树行**：`new TwebPluginHost({config: [{id: 'ui.bubble.edited', enabled: false}]})` 或 `localStorage['tweb.plugins.config']` / `window.__TWEB_PLUGIN_CONFIG__`；
- **URL**：`?plugins=-ui.bubble.views`（排除）、`?plugins=all,-ui.composer.toolbar.ai`、白名单 `?plugins=ui.bubble.time,ui.bubble.edited`；`?plugins=0` 仍完全不加载内核；
- **运行时**：`__twebPlugins.disable('ui.bubble.time')` / `enable` / `toggle` / `reload`；禁用后贡献注销、Solid/后续渲染立即回落原实现；启用后重新注册并热更新已挂载 Solid slot；
- **配置**：`__twebPlugins.setConfig(id, patch)`（如 `{show:false}`、`{hiddenKeys:[...]}`、`{tokens:{...}}`）会 reload 插件并重新挂载贡献；
- **profiles / bundles**：`minimal` 禁用 UI 插件；`standard/web/experimental` 全开；新增 `PLUGIN_BUNDLES.ui` 可单独启用 12 个 UI 插件；
- **调试**：`__twebPlugins.slots()`（slot 定义 + 贡献列表）、`.slot(name?)`、`.contributions(slot?)`、`.uiContributor(pluginId)`；`host.getUISlots()`、`host.getPluginApi(pluginId).ui`；日志前缀 `[tweb-plugins]` 记录无效声明式节点、未知 host 组件、原生回调越权等错误。

---

## 6. 测试与验证结果（2026-12-19）

命令（Node 24 在 `/root/.pots/node/bin`，直接使用 `./node_modules/.bin/vitest`）：

```bash
./node_modules/.bin/vitest run src/tests/pluginUI.test.tsx src/tests/pluginUIToolbar.test.ts \
  src/tests/pluginKernel.test.tsx src/tests/pluginServices.test.tsx src/tests/pluginP15.test.tsx \
  src/tests/solidMessageText.test.tsx src/tests/solidMessageBody.test.tsx \
  src/tests/bubbleImportedForward.test.ts
```

结果：

- `pluginUI.test.tsx`：**19/19 通过**
  - slot 目录/kinds/keyed 元数据；优先级+order+注册序排序与 disposer；重复/未知 slot/缺少 schema 校验；
  - `resolveFirst` 的 `null` 接管隐藏、`undefined` decline、`match`/`when`、抛错跳过与错误回调；keyed 按 key 解析与 `null` 获胜者；tokens 合并与 `show:false`；
  - 声明式 schema 安全渲染（标签白名单拒绝 `script`、`onclick/style` 被忽略、host 组件、`session/ui-action` 派发、非法节点错误隔离）；
  - 可见性权限：`uiContributions` external / `uiSlots` trusted、external 原生回调 `VISIBILITY_UI_DENIED`、external 注入 `uiSlots` 被计划拒绝、ctx 代理按 pluginId 绑定并自动清理程序化贡献、manifest 中 `render` 回调被拒绝并记日志；
  - 12 个内置插件加载与配置行、插件 manifest 贡献映射、调试 API `slots()/slot()/contributions()`；
  - 热插拔（disable→fallback→enable）、`show:false`（null 接管）、`hiddenKeys`、keyed 解析与失败回落（未知 host 组件跳过并回落内置贡献/原实现）；
  - manifest list 贡献排序 + `session/ui-action` 点击事件 + 禁用移除；
  - 依赖注入：UI 插件 `inject` 外部服务，provider 未激活时消费者 pending 且不贡献，provider 禁用/启用时贡献自动移除/恢复；`minimal` profile 禁用 UI 插件、`ui` bundle 启用；
  - Solid `UISlotFirst` 挂载/热更新/隐藏/回落恢复；`createKeyedSlotAccessor` keyed 热更新/null 隐藏/回落；Solid host 组件 `renderSolidSlotNode` 渲染与 dispose 清理；`applyThemeSlotTokens` 应用/配置/禁用移除/高优先级覆盖。
- `pluginUIToolbar.test.ts`：**2/2 通过**（`appendToolbarSlotButtons`：默认 7 按钮、`hiddenKeys` 隐藏、禁用插件回落原按钮；`composer.toolbar.extra` 优先级顺序追加）。
- `bubbleImportedForward.test.ts`：**4/4 通过**（原有 2 条 + 新增 2 条：真实 `MessageRender.setTime` 默认启用与 fallback DOM `outerHTML` 一致、`show:false` 隐藏、禁用回落；`ChatBubbles.setBubbleSendingStatus` / `setBubbleRepliesCount` 的接管/隐藏/回落）。
- `pluginKernel.test.tsx`：**24/24 通过**（内置 id 列表扩展了 12 个 UI 插件，其余语义不变）。
- `pluginServices.test.tsx`：**9/9 通过**（内置插件清单扩展；服务定义/依赖/兼容层不受影响）。
- `pluginP15.test.tsx`：**27/27 通过**（`ALL_BUILTIN_IDS` 扩展；可见性/配置计划/事件域全部保持）。
- `solidMessageText.test.tsx` + `solidMessageBody.test.tsx`：**53/53 通过**。
- 合计 **138/138 通过**。
- 隔离 `tsc --noEmit`（临时 tsconfig 仅包含 `src/plugin/**`、`src/tests/pluginUI.test.tsx`、`src/tests/pluginUIToolbar.test.ts`，对动态 import 的 `@lib/langPack`、`@helpers/math/loadTemml` 使用 `tmp/` 下临时类型 stub，已删除）：**0 error**；另一份含改动 UI 文件的集成 tsconfig 检查中，`messageRender.ts`/`bubbles.ts`/`toolbar.ts`/`toolbarSlots.ts`/`settings.tsx`/`themeController.ts` 均 **0 error**（剩余 41 条为该 sparse checkout 缺少 `src/vendor/widget-sandbox` 等既有模块导致的无关错误）。
- 全量 `tsc --noEmit` 仍未运行（本机约 3.8 GB 内存、全量项目过慢，且 sparse checkout 缺部分 vendor 文件）；改动到的 UI 接入文件已通过 esbuild 语法检查，其中 `messageRender.ts` + `bubbles.ts` + `toolbarSlots.ts` + `themeSlotTokens.ts` 有实际 vitest 集成执行覆盖，`settings.tsx` 的 `createKeyedSlotAccessor`/`renderSolidSlotNode` 用法由 `pluginUI.test.tsx` 的 keyed Solid 组件测试覆盖，留待 CI 全量类型检查。
- `oxlint` 仍与本机预览版 panic 不兼容，未作为门禁（与 P0/P1 记录相同）。

---

## 7. 已知边界与 P2b 交接

1. **不是 JS 沙箱**：UISlotRegistry 的 external 限制是内核级权限校验（声明式 schema/data、拒绝原生回调、`ctx.get('uiContributions')` 返回按 pluginId 绑定的 API），同一 Realm 内恶意代码仍可绕过；真正的隔离由 P2b 外部运行时（Worker + QuickJS / Host Adapter + Capability Broker）执行。
2. **声明式 schema 只覆盖安全子集**：通用标签/属性白名单 + 宿主 `host` 组件目录；没有任意 DOM 事件处理器、没有 style、没有网络/存储能力。`element.action` 目前仅派发 `session/ui-action`，后续 P2b 由 broker 转发并做权限/用户确认。
3. **`settings.tsx` 的迁移范围**：本次迁移 language/shortcuts 两条设置条目与 help 分区（示例了 keyed 替换 + 额外 key 追加 + Solid 节点挂载）；其余设置行/分区可按同样模板继续拆为独立插件（`settings.devices`、`sidebar.section.*` 等），无需改协议。
4. **`bubble.parts` / `bubble.after` / `sidebar.section.extra`**：已注册并接入通用列表解析（`bubble.parts/after` 在真实气泡渲染末尾追加；`composer.toolbar.extra` 已接入工具栏），本次未内置默认插件占用它们，留给后续/第三方声明式 UI；`sidebar.section.extra` 暂为预留（`sidebar.section` 的新 key 已可通过 `settings.tsx` 的 keyed 追加显示）。
5. **模板消息更新**：插件贡献的气泡元数据在消息重渲染时重新解析；正在进行中的流式更新（`updateSolidMessageBodyTime`）仍调用原 `MessageRender.setTime`，因此同样走 slot 解析（启用/禁用会随下一次时间更新生效）。`bubble.parts/after` 只在初次渲染时追加，后续增量更新不会重算它们。
6. **主题变量热移除边界**：`theme.tokens` 写入的变量在禁用/配置变更后于**下一次 `applyTheme`** 时移除（与主题切换同一时机）；不会主动触发一次主题重算。
7. **P2b 下一步**：外部插件 manifest（`contributes.ui` schema、permissions、storage namespace）+ Host Adapter 将 `schema`/`host` 节点和 `session/ui-action` 通过窄 RPC 传入；宿主仍负责 DOM 与组件目录，外部插件只发声明式数据。当前 `UISlotRegistry` 已验证 declarative-only 限制与 `PluginVisibilityError(VISIBILITY_UI_DENIED)` 错误路径，可直接复用。

---

## 8. 代码位置

| 路径 | 说明 |
|---|---|
| `src/plugin/ui/types.ts` | slot 协议类型、上下文类型（`UISlotContexts`）、声明式节点类型、13 个内置 slot 定义 |
| `src/plugin/ui/declarative.ts` | 声明式 schema 安全渲染（标签/属性白名单、textContent、host 组件、action 派发）、`when` 谓词 |
| `src/plugin/ui/slots.ts` | `UISlotRegistry`（注册/排序/keyed/tokens/失败隔离/订阅）、`PluginUIContributor` 类型、Cordis Context 增强 |
| `src/plugin/plugins/ui/` | `ids.ts`、`plugin.ts`、`bubble.ts`、`composer.ts`、`settings.ts`、`theme.ts`、`index.ts`（12 个内置 UI 插件） |
| `src/plugin/plugins/index.ts`、`config.ts`、`plan.ts` | 内置插件清单/默认配置行/`minimal` 禁用/`ui` bundle |
| `src/plugin/host.ts`、`hostLike.ts`、`visibility.ts`、`events.ts`、`domains.ts` | `uiSlots`/`uiContributions` 服务提供、按 pluginId 的 ctx 代理、manifest 贡献自动注册/清理、`getPluginApi().ui`、调试 API、`VISIBILITY_UI_DENIED`、`session/ui-action` |
| `src/plugin/tweb/uiSlotsBridge.ts` | 运行时桥（无 Cordis 依赖）：`resolveSlotFirstNode`/`resolveSlotKeyedNodes`/`appendSlotList`/`resolveSlotTokens`、输出归一化 |
| `src/plugin/tweb/UISlotSolid.tsx` | Solid 响应式 accessor、`UISlotFirst`、`renderSolidSlotNode` |
| `src/plugin/tweb/themeSlotTokens.ts` | 主题变量应用/移除与 WeakMap 记录 |
| `src/components/richMessageInput/toolbarSlots.ts` | 工具栏按钮 slot 组装（独立轻量模块供测试与 `toolbar.ts` 使用） |
| `src/components/chat/messageRender.ts`、`bubbles.ts` | 气泡尾部时间/徽标/浏览数/状态/回复数/响应列表 slot 接入与回落 |
| `src/components/sidebarLeft/tabs/settings.tsx` | 设置行与帮助分区 keyed slot 接入 + 原 JSX 回落 |
| `src/helpers/themeController.ts` | `applyTheme` 调用 `applyThemeSlotTokens` |
| `src/tests/pluginUI.test.tsx`、`pluginUIToolbar.test.ts` | 新增 16 + 2 条测试 |
| `src/tests/bubbleImportedForward.test.ts` | 增补 2 条真实 `MessageRender` / `ChatBubbles` 集成测试 |
| `docs/plugin-p2a-ui-slots.md` | 本文档 |

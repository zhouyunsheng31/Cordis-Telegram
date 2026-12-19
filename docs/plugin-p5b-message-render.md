# Cordis-Telegram P5.2（P5b）：消息渲染管线全覆盖（128 个内置插件 / 49 个 UI slot）

> 仓库：`zhouyunsheng31/Cordis-Telegram`（原 `zhouyunsheng31/tweb`，fork 自 `morethanwords/tweb`，GPL-3.0）
> 分支：`plugin-kernel`
> 状态：P5.2 已于 2026-12-19 落地（20 个消息气泡部件 UI 插件 + 4 个消息渲染器插件 + 22 个新 slot + `MessageRenderContext` 扩展；内置 active 插件由 104 增至 **128**；新增 `pluginP5b` 30 条 + `pluginP5bRenderers` 12 条，共 **42 条新测试**；17 个插件相关测试文件 **262/262** 通过；全量 `tsc --noEmit` 0 error；`vite build` 成功 + `check-bundle-mangling` 通过）
> 前置文档：`docs/plugin-architecture.md`、`docs/plugin-p5-plan.md`、`docs/plugin-p5a-finer-plugins.md`、`docs/plugin-p2a-ui-slots.md`、`docs/plugin-p4b-ecosystem.md`

---

## 0. 一句话结论

P5.2 把 `components/chat/bubbles.ts` / `messageRender.ts` / `bubbleParts/solidMessageBody.tsx` / `bubbleParts/solidMessageText` 的消息渲染管线按 DSH 粒度拆成**可独立启停、可配置、失败可回落**的真实插件：

1. **20 个新 UI slot + 20 个 external 声明式 UI 插件**（`src/plugin/plugins/ui/p5b.ts`）：回复头、转发头、发送者、头像、媒体、贴纸、圆形视频、投票、Bot 键盘、骰子、地理、网页预览、服务消息、回应条、礼物、富消息、日期分隔、定时重复徽标、评论页脚、置顶标记。所有接入点都在真实渲染路径上（`bubbles.ts` / `messageRender.ts` / `dateBubble.ts` 调用路径 / `solidMessageBody.tsx` / `solidMessageText` 上下文），默认全开时宿主组件显式委托原构建器，DOM 与原版一致；禁用/内核未加载/出错自动回落原实现；`show:false` 隐藏该部件。
2. **2 个新通用消息 slot**：`message.parts`（list，带 entities/media/richMessage/peer/mid 的富上下文）与 `message.shell`（first，整条消息外壳接管入口，默认无内置插件，未命中回落原 `renderMessage`）。
3. **4 个新消息渲染器插件**（`src/plugin/plugins/renderers/`）：`renderer.code-highlight`（复用 tweb Prism/`codeLanguages`，安全净化 + 长度/行数预算）、`renderer.instant-view`（`cached_page` 块预览，默认 `inlinePreview:false` 保持原 WebPageBox 行为）、`renderer.quote`（复用 `richQuote.ts` 归一化，优先级低于 markdown 不改变默认 Markdown 行为）、`renderer.placeholder`（可配置超大消息占位，默认不匹配）。
4. **`MessageRenderContext` 扩展**：只读字段 `entities` / `media` / `attachments` / `peer` / `richMessage` / `chatType` / `isOut` / `date` / `views`，由 `buildMessageRenderContext` 统一构造并传入 `match/render`；允许媒体/富消息在空文本时仍进入渲染器候选链（现有 markdown/latex/a2ui 对空文本自然 decline）。
5. **机器可统计覆盖**：`docs/plugin-p5-coverage.json`（46 行 P5.2 蓝图/扩展覆盖）+ `scripts/plugin-coverage.mjs`（校验插件/slot 引用、输出 active 插件/slot/服务计数与分组 coverage，支持 `--json`）。

内置 active 插件数：**128** = P5.1 的 104 + P5.2 UI 插件 20 + P5.2 渲染器插件 4。
UI slot 共 **49** = P2a 13 + P3b 7 + P5.1 7 + P5.2 22（20 个 bubble/date slot + `message.parts` + `message.shell`）。
消息渲染器插件共 **7** = `markdown` / `latex` / `a2ui` + 4 个 P5.2 渲染器插件。
领域服务 token 仍为 **46**（trusted）。

---

## 1. Part A：20 个消息气泡部件 slot 与插件

位置：`src/plugin/ui/types.ts`（slot 定义/上下文类型）、`src/plugin/plugins/ui/p5b.ts`（插件清单）、`src/plugin/plugins/ui/ids.ts` + `index.ts`（注册到 `UI_PLUGIN_IDS`/`UI_PLUGINS`）、`src/plugin/tweb/messagePartSlots.ts`（接入辅助）。

所有插件沿用 P2a/P5.1 的 `createUISlotPlugin`：`visibility:'external'`、`inject:['uiContributions']`、`order:120`、`tags` 含 `p5b`、manifest 声明式 `contributes.ui`（`{type:'host', component}`）、默认 `{show:true}`。

### 1.1 slot / 插件 / 接入点矩阵

| # | slot | 插件 id | host 组件 | 真实接入点（默认委托原实现，禁用回落） |
|---|---|---|---|---|
| 1 | `bubble.reply` | `ui.bubble.reply` | `reply` | `messageRender.ts` `MessageRender.setReply`：`show:false` 移除已有 `.reply` 并返回；自定义节点替换/追加；委托原引用构建（wrapReply/setReply 全流程） |
| 2 | `bubble.forward` | `ui.bubble.forward` | `forward` | `bubbles.ts` `renderMessage` 转发头分支（`isForward`）：默认委托原 nameDiv/标题/两行标题/`bubble-name-forwarded` 构建；`show:false` 隐藏转发头 |
| 3 | `bubble.media` | `ui.bubble.media` | `media` | `bubbles.ts` `renderMessage` 媒体 switch：照片/专辑（`messageMediaPhoto*`）、视频/GIF、普通文档/音频/语音（媒体 kind=document/audio/voice）、付费媒体/发票、共享联系人（mediaKind=contact）；默认委托原 wrapPhoto/wrapVideo/wrapAlbum/wrapDocument/renderSharedContact |
| 4 | `bubble.sticker` | `ui.bubble.sticker` | `sticker` | `bubbles.ts` 文档分支 `doc.sticker`：默认委托原 `wrapSticker` 流程；`show:false` 不渲染贴纸 |
| 5 | `bubble.roundVideo` | `ui.bubble.roundVideo` | `roundVideo` | `bubbles.ts` 圆形视频媒体分支 + 渲染末尾 `wrapRoundVideoBubble`：默认委托原 wrapVideo/转写切换；`show:false` 隐藏 |
| 6 | `bubble.poll` | `ui.bubble.poll` | `poll` | `bubbles.ts` `messageMediaPoll`：默认保留懒加载 `loadPollMessageContent()` + Solid `PollMessageContent`；自定义节点替代；`show:false` 隐藏 |
| 7 | `bubble.botKeyboard` | `ui.bubble.botKeyboard` | `botKeyboard` | `bubbles.ts` `replyInlineMarkup` 分支：默认委托原 `createInlineReplyMarkup`（Solid `ReplyMarkupLayout.Inline`）；`show:false` 隐藏 |
| 8 | `bubble.dice` | `ui.bubble.dice` | `dice` | `bubbles.ts` `messageMediaDice`：默认委托原 `wrapDice` + 结果 fake service 文案；`show:false` 隐藏 |
| 9 | `bubble.geo` | `ui.bubble.geo` | `geo` | `bubbles.ts` `messageMediaGeo/GeoLive/Venue`：默认委托原 `wrapGeo` 全流程（含 live 更新/过期回调）；`show:false` 隐藏 |
| 10 | `bubble.webpage` | `ui.bubble.webpage` | `webpage` | `bubbles.ts` `messageMediaWebPage` 与 `messageMediaGame` 分支：默认委托原 `WebPageBox`/Game 卡片完整逻辑；`show:false` 隐藏 |
| 11 | `bubble.service` | `ui.bubble.service` | `service` | `bubbles.ts` `isDrawnAsService` 分支：默认委托原全部服务消息动作/礼物/故事提及/自毁媒体；自定义节点替代；`show:false` 跳过服务消息渲染 |
| 12 | `bubble.reactions` | `ui.bubble.reactions` | `reactions` | `bubbles.ts` `appendReactionsElementToBubble`：默认委托原 `ReactionsElement` + `placeBubbleReactions`；自定义节点直接放置；`show:false` 隐藏 |
| 13 | `bubble.gift` | `ui.bubble.gift` | `gift` | `bubbles.ts` `messageActionStarGift` / `messageActionStarGiftUnique` 分支：默认委托原 `StarGiftBubble` 容器；自定义节点替代；`show:false` 隐藏 |
| 14 | `bubble.richMessage` | `ui.bubble.richMessage` | `richMessage` | `bubbles.ts` richMessage legacy/direct 分支 + `bubbleParts/solidMessageBody.tsx` 的 `RichMessageSlotHost`（Solid `createSlotFirstAccessor` + `renderSolidSlotNode` 热替换）；默认委托原 `RichMessageBubble`；`show:false` 隐藏 |
| 15 | `bubble.avatar` | `ui.bubble.avatar` | `avatar` | `bubbles.ts` 转发头头像 `avatarNew({size:20})`：默认委托原 avatarNew；`show:false` 不渲染头像 |
| 16 | `bubble.sender` | `ui.bubble.sender` | `sender` | `bubbles.ts` 发送者标题 `createTitle(...)`：默认委托原 `createTitle`/peerTitle；`show:false` 渲染空标题占位 |
| 17 | `date.separator` | `ui.date.separator` | `dateSeparator` | `bubbles.ts` `ChatBubbles.createDateBubble`：默认委托原 `createDateBubble`；`show:false` 返回 hidden 空日期条；自定义节点直接作为日期条 |
| 18 | `bubble.scheduledBadge` | `ui.bubble.scheduledBadge` | `scheduledBadge` | `messageRender.ts` `setTime` 的 `schedule_repeat_period` 徽标：默认委托原 `makeScheduleRepeatPeriod`（`time-repeat`）；`show:false` 隐藏；禁用回落 |
| 19 | `bubble.comments` | `ui.bubble.comments` | `comments` | `messageRender.ts` `MessageRender.renderReplies` 评论/回复页脚：默认委托原 `RepliesElement`；自定义节点追加；`show:false` 不追加 |
| 20 | `bubble.pinnedBadge` | `ui.bubble.pinnedBadge` | `pinnedBadge` | `messageRender.ts` `setTime` 的 pinned 图标 + `bubbles.ts` `setBubblePinned`：默认委托原 `pinnedchat_filled` `time-pinned` 图标；`show:false` 隐藏；禁用回落 |

### 1.2 两个通用消息 slot

| slot | kind | 接入点 | 说明 |
|---|---|---|---|
| `message.parts` | `list` | `bubbles.ts` `renderMessage` 末尾（`bubble.parts`/`bubble.after` 之后） | 富上下文列表部件：`message`, `messageId`, `peerId`, `mid`, `isOut`, `chatType`, `entities`, `media`, `richMessage`；无内置贡献，供第三方/trusted 声明式/原生插件追加 |
| `message.shell` | `first` | `bubbles.ts` `renderMessage` 开头 | 整条消息外壳接管入口：命中 `node` 直接作为气泡内容返回；`null` 隐藏整条消息；未命中/禁用回落原 `renderMessage`。默认无内置插件（运行时零开销） |

### 1.3 回落语义（所有新 slot 统一）

`src/plugin/tweb/messagePartSlots.ts`：

- `resolveBubblePartSlot(slot, component, ctx)`：
  - 无活动宿主 / 无匹配贡献 / 插件禁用 → `{mode:'fallback'}`，调用点走原实现；
  - 内置 host 组件被调用 → 标记 `delegate=true` 并返回占位 fragment → `{mode:'fallback'}`，调用点走原实现（默认全开 DOM 不变）；
  - 自定义声明式贡献返回节点 → `{mode:'node', node}`，调用点用插件节点替代；
  - `show:false` / `schema:null` → `{mode:'hidden'}`，调用点隐藏该部件；
  - 贡献 `render`/host 抛错 → `UISlotRegistry` 隔离并记录错误，继续尝试下一个贡献或回落原实现。
- `resolveBubblePartNode(slot, component, ctx, buildFallback)`：同步节点型部件（`date.separator`/`bubble.pinnedBadge`/`bubble.scheduledBadge`/`bubble.avatar`/`bubble.sender`/`bubble.comments`/`messageRender.setTime`）直接由 host 组件调用 `buildFallback()` 或由调用点调用，返回 `{node, fromSlot}`（`node:null` 表示 `show:false` 隐藏）。

### 1.4 上下文与插件配置

配置示例：

```js
__twebPlugins.disable('ui.bubble.poll')                          // 投票回落原懒加载 PollMessageContent
__twebPlugins.disable('ui.bubble.service')                       // 服务消息回落原分支
__twebPlugins.setConfig('ui.bubble.reactions', {show: false})    // 隐藏消息回应条
__twebPlugins.setConfig('ui.bubble.webpage', {show: false})      // 隐藏网页预览卡片
__twebPlugins.disable('ui.date.separator')                       // 日期分隔回落原 createDateBubble
```

URL：`?plugins=-ui.bubble.poll,-ui.bubble.reactions,-renderer.quote`；bundle `ui` 自动包含全部 74 个内置 UI 插件；`minimal` profile 禁用全部 UI 与渲染器插件；`renderers` bundle 启用 4 个 P5.2 渲染器插件。

---

## 2. Part B：4 个消息渲染器插件（`src/plugin/plugins/renderers/`）

全部 `visibility:'external'`、`inject:['messageRenderers']`、manifest 声明式注册到 `messageRenderers`，禁用/抛错/decline 自动回落链中的下一个渲染器或 tweb 原生 `wrapRichText`。

| 插件 id | 渲染器 id / 优先级 | 匹配条件 | 行为与安全 |
|---|---|---|---|
| `renderer.code-highlight` | `code-highlight` / 90 | 整个消息是单个 `messageEntityPre` 实体（可选 `fenced:true` 匹配单个 ``` 代码块） | 复用 `@/codeLanguages` 的 `CodeLanguageAliases` + `highlightCode`（Prism）；输出与 tweb 原生代码块相同的 `.quote-like.quote-like-border.code` / `.code-header` / `.code-content` / `code.code-code` DOM；Prism HTML 经 `sanitizeHighlightHtml` 仅保留 `span.prism-*`/文本，拒绝 script/img/event 属性；`maxCodeLength`(默认 20000) / `maxLines`(400) 预算超限仅显示纯文本；异步高亮替换失败时保留文本 |
| `renderer.instant-view` | `instant-view` / 70 | `config.inlinePreview === true` 且消息 media 为 `messageMediaWebPage` 且 `cached_page.blocks.length` | 默认 `inlinePreview:false` 不匹配（保持原 WebPageBox 行为）；开启后安全渲染 title/paragraph/header/quote/preformatted/code/list 等块的文本预览（`maxBlocks` 6 / `maxBlockChars` 400，全部 textContent，无 HTML 解析） |
| `renderer.quote` | `quote` / 55 | 整条消息被 `messageEntityBlockquote` 覆盖，或 Markdown `> ...` 引用块（`markdownQuotes` 默认 true） | 复用 `@lib/richQuote` 的 `normalizeRichQuoteFragment` 归一化，输出 `blockquote.quote.quote-block.quote-like...`；优先级 55 低于 markdown(60)，默认不改变 Markdown 引用块（由 markdown 渲染），markdown 禁用或实体引用块时接管；`maxChars` 默认 4000 超限 decline |
| `renderer.placeholder` | `placeholder` / 40 | 仅当配置 `maxChars > 0` 或 `maxLines > 0` 且文本超限 | 默认 0 不匹配（保持原行为）；开启后输出 `.tweb-placeholder-message` 有界预览（`previewChars` 280）+ 占位标记，`data-reason`/`data-total` 供样式/调试 |

渲染器优先级顺序（`host.listRenderers()`）：`a2ui(100)` → `code-highlight(90)` → `latex(80)` → `instant-view(70)` → `markdown(60)` → `quote(55)` → `placeholder(40)`。现有 `markdown` / `latex` / `a2ui` / 外部运行时渲染器链语义不变。

### 2.1 `MessageRenderContext` 扩展

`src/plugin/types.ts`：

```ts
readonly entities?: readonly any[];
readonly media?: any;
readonly attachments?: readonly any[];
readonly peer?: {readonly id?: any, readonly type?: string};
readonly richMessage?: any;
readonly chatType?: string;
readonly isOut?: boolean;
readonly date?: number;
readonly views?: number;
```

`src/plugin/tweb/messagePartSlots.ts` 的 `buildMessageRenderContext` 从 `message` 自动派生并复制 `entities`（只读快照）、`media`、`attachments`（`[media]`）、`peer`（`{id,type}`）、`richMessage`、`date`、`views`。`PluginMessageMount.tsx` 在 `createPluginMessageCandidate` 与 `PluginMessageMount` 中改用该函数构造上下文；媒体/富消息在空文本时也允许进入候选链（现有文本渲染器自然 decline），使 `renderer.instant-view` 等能匹配纯媒体消息。

---

## 3. 覆盖数据与脚本

- 覆盖表：`docs/plugin-p5-coverage.json`（P5.2 范围：`ui.chat.*` 24 条 + `renderer.*` 12 条 + P5.2 额外 slot/渲染器 10 条 = 46 行，每行含 `blueprintId/group/status/plugins/slots/services/note`）。
- 脚本：`scripts/plugin-coverage.mjs`（`--json` / `--strict`）读取源码真实清单（`UI_PLUGIN_IDS` 74、`EXTRA_RENDERER_PLUGIN_IDS` 4、域/细域服务插件、slot 定义）并校验覆盖表引用；输出：
  - built-in active plugins **128**（service plugins 46 / message renderers 7 / UI slot plugins 74）
  - UI slots **49**
  - coverage rows 46：ui.chat implemented 15 / merged 9；renderer implemented 5 / merged 7；p5b-extra implemented 9 / merged 1
  - 未分类/未知引用 = 0。
- 说明：这是 P5.2 消息渲染切片的机器统计；全蓝图 ≈300 条的完整覆盖表按 `docs/plugin-p5-plan.md` 在 P5.5 前补全（脚本已预留校验结构与 CI 门禁）。

---

## 4. 测试与验证

新增测试文件：

- `src/tests/pluginP5b.test.tsx`（**30 条**）：
  - slot/插件目录：49 个 slot、20 个新 slot 元数据、20 个 UI 插件 + manifest host 映射、默认配置行、active/visibility/inject；
  - 20 个插件逐项参数化测试（`test.each`）：启用 host 委托、`show:false` 隐藏、自定义声明式节点渲染输出、高优先级抛错隔离回落内建、禁用回落原实现、重新启用恢复；
  - `message.parts` list 追加与注销；`message.shell` 接管/隐藏/回落；
  - 真实接入：`MessageRender.setTime` 置顶/定时徽标（默认 vs 无内核 outerHTML 一致、隐藏、禁用恢复、自定义节点覆盖）；`ChatBubbles.createDateBubble`；`MessageRender.setReply` 隐藏/自定义/已有引用移除；`MessageRender.renderReplies` 隐藏/自定义；`ChatBubbles.appendReactionsElementToBubble` 隐藏/自定义；URL 排除与 `ui` bundle / `minimal` profile。
- `src/tests/pluginP5bRenderers.test.ts`（**12 条**）：
  - 4 个渲染器插件默认配置/注册表 id/优先级/active/external/inject；
  - `code-highlight` 匹配、DOM 结构、Prism HTML 净化（script/img/on* 去除、非法 class 过滤）、长度预算、`fenced` 开关、禁用回落；`sanitizeHighlightHtml` 单测；
  - `quote` 实体引用/Markdown 引用/折叠态/默认输给 markdown/markdown 禁用后接管/禁用回落/`maxChars`；
  - `placeholder` 默认 decline/配置后输出/行数限制/禁用回落；
  - `instant-view` 默认 opt-in/开启后安全块渲染/`maxBlocks` 截断/禁用回落；
  - `buildMessageRenderContext` 扩展字段与快照复制；`PluginMessageMount` 收到扩展上下文；现有 markdown/latex/a2ui 与新渲染器共存；`renderers` bundle 与 `minimal` 禁用。

回归（17 个文件，**262/262** 通过）：

```
vitest run \
  src/tests/pluginP5b.test.tsx src/tests/pluginP5bRenderers.test.ts \
  src/tests/pluginP5a.test.tsx src/tests/pluginP5aUI.test.tsx \
  src/tests/pluginKernel.test.tsx src/tests/pluginServices.test.tsx src/tests/pluginP15.test.tsx \
  src/tests/pluginUI.test.tsx src/tests/pluginUIToolbar.test.ts \
  src/tests/pluginExternalSdk.test.ts src/tests/pluginExternalRuntime.test.tsx \
  src/tests/pluginP3a.test.tsx src/tests/pluginP3b.test.tsx src/tests/pluginP4b.test.tsx \
  src/tests/solidMessageText.test.tsx src/tests/solidMessageBody.test.tsx src/tests/bubbleImportedForward.test.ts
```

结果：**17 files / 262 tests passed**（P5.1 基线 220 + P5.2 新增 42）。

同步更新的既有测试断言（只同步预期清单/优先级，不改原语义）：
- `pluginKernel.test.tsx` / `pluginServices.test.tsx` / `pluginP15.test.tsx`：`BUILTIN_PLUGINS` 预期 id 列表加入 4 个 `renderer.*` 与 20 个新 `ui.*`；
- `pluginKernel.test.tsx` / `pluginServices.test.tsx`：渲染器列表/优先级加入 `code-highlight(90)`、`instant-view(70)`、`quote(55)`、`placeholder(40)`（含 disable/enable latex 后的预期）。

类型检查与构建：
- 全量 `tsc --noEmit`（TS 7.0.2，`NODE_OPTIONS=--max-old-space-size=2048` + 2 GB swap）：**0 error**。
- `vite build`：成功（`copyPublicDir:false`，产物 `dist/`）；`node scripts/check-bundle-mangling.mjs dist`：通过。
- 真实 Chromium E2E：`scripts/plugin-e2e.mjs` 已扩展 P5.2 断言（128 个内置插件全部 active、UI slot 49、`rendererIds` 含 `code-highlight`/`quote`/`instant-view`/`placeholder`、`?plugins=-ui.bubble.poll,-ui.bubble.reactions,-renderer.quote` 正确禁用并注销 contributions），结果更新到 `docs/plugin-p4b-e2e-results.json`（`ok:true`、0 page error / 0 console error、插件中心 128 内置行 + 3 外部行）。尚未逐项截图对比新 slot 的视觉变化；建议 P5.5 增加默认 vs 禁用 vs `?plugins=0` 截图 diff。

---

## 5. 已知边界与遗留

1. **内置 UI 插件的 host 组件默认委托原构建器**：默认全开时 DOM 与原版逐字节一致（测试覆盖 `setTime`/`createDateBubble`），`show:false`/自定义节点改变行为；这是「默认一致 + 可启停 + 可接管」的设计选择，深度定制需要更高优先级贡献（当前仅 trusted/声明式外部贡献可接管；新 slot 尚未映射外部包权限，沿用 P5.1 默认拒绝策略）。
2. **`bubble.sender` / `bubble.avatar` / `bubble.forward` 等深层分支的完整外观组合**通过 slot 目录 + 通用参数化入口 + `setTime`/`date.separator`/`reply`/`comments`/`reactions` 真实入口测试验证；`renderMessage` 全链路（完整气泡 DOM）以原有 `solidMessageText`/`bubbleImportedForward` 等回归测试、生产构建与真实 Chromium E2E 基线验证；未为每条媒体分支单独写渲染全流程单测或视觉截图 diff（建议 P5.5 补）。
3. **`renderer.instant-view` 为 opt-in**：默认 `inlinePreview:false` 不改变原 WebPageBox；开启后会在文本区域渲染缓存页块预览，可能与原 WebPageBox 卡片同时出现（尚未接管网页气泡本身，`bubble.webpage` 才是完整替代入口）。
4. **`renderer.placeholder` 默认 0 上限不匹配**：这是安全兜底插件，开启配置后才生效；不改变正常消息。
5. **外部插件权限**：新 22 个 slot 未加入 `KNOWN_EXTERNAL_PERMISSIONS` slot 映射（外部沙箱包默认不能向这些 slot 贡献）；如需开放须按 P4b 窄能力流程逐项评审。
6. **`bubble.media` 覆盖照片/视频/文档/专辑/付费媒体/联系人；音乐/语音/普通文件通过文档分支的 `mediaKind`（audio/voice/document）纳入同一 slot**，独立 `bubble.music/voice/file/contact` 未单列插件（在覆盖表中按 `ui.chat.bubble-media`/`ui.chat.bubble-voice` 统计）。
7. **`renderMessage` 中 `message.shell` 接管返回路径**：跳过 `contexts` 注册/middleware 清理等后续逻辑（与早期 return 的宿主一致）；自定义 shell 插件需自行管理节点生命周期（当前仅作为扩展点，无内置插件）。
8. **覆盖表目前是 P5.2 切片（46 行）**，不是全蓝图 ≈300 条；`scripts/plugin-coverage.mjs` 的 `--strict` 只针对当前范围内的未引用警告，P5.5 需补齐全蓝图行并提升 CI 门禁。

---

## 6. 代码位置

| 路径 | 说明 |
|---|---|
| `src/plugin/types.ts` | `MessageRenderContext` 扩展字段 |
| `src/plugin/ui/types.ts` | 22 个新 slot 定义与上下文类型（20 bubble/date + message.parts/message.shell） |
| `src/plugin/tweb/messagePartSlots.ts` | `resolveBubblePartSlot` / `resolveBubblePartNode` / `buildMessageRenderContext` |
| `src/plugin/tweb/PluginMessageMount.tsx` | 渲染器候选与挂载使用扩展上下文；允许媒体/富消息空文本候选 |
| `src/plugin/plugins/ui/p5b.ts` | 20 个 UI 部件插件（`BUBBLE_PART_HOST_PLUGINS` / `P5B_UI_PLUGINS`） |
| `src/plugin/plugins/ui/ids.ts`、`index.ts` | 74 个 UI 插件 id 排序与接入 |
| `src/plugin/plugins/renderers/{codeHighlight,instantView,quote,placeholder,ids,index}.ts` | 4 个渲染器插件 + 导出 |
| `src/plugin/plugins/index.ts`、`config.ts`、`plan.ts` | `RENDERER_PLUGINS` 接入 `BUILTIN_PLUGINS`、默认配置行、`renderers` bundle 与 `minimal` 禁用 |
| `src/components/chat/messageRender.ts` | `setReply`/`setTime` pinned+scheduledBadge/`renderReplies` 接入 |
| `src/components/chat/bubbles.ts` | 20 个 slot 的真实接入点（媒体/贴纸/roundVideo/poll/botKeyboard/dice/geo/webpage/service/reactions/gift/richMessage/forward/avatar/sender/pinned/date separator）；`message.shell` / `message.parts`；`createDateBubble`/`setBubblePinned`/`appendReactionsElementToBubble` |
| `src/components/chat/bubbleParts/solidMessageBody.tsx` | `RichMessageSlotHost`（Solid 热替换 + `renderSolidSlotNode`） |
| `src/tests/pluginP5b.test.tsx`、`pluginP5bRenderers.test.ts` | 30 + 12 条新测试 |
| `docs/plugin-p5-coverage.json`、`scripts/plugin-coverage.mjs`、`docs/plugin-p5-coverage.md` | 机器可统计覆盖数据与报告脚本 |
| `docs/plugin-p5-plan.md`、`docs/plugin-architecture.md`、`README.md`、`.github/workflows/plugin-ci.yml` | 计划/索引/README/CI 更新 |
| `docs/plugin-p5b-message-render.md` | 本文档 |

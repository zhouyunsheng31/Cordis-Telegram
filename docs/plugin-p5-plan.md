# Cordis-Telegram P5：完成插件化总计划、验收标准与剩余清单

> 仓库：`zhouyunsheng31/Cordis-Telegram`（原 `zhouyunsheng31/tweb`，fork 自 `morethanwords/tweb`，GPL-3.0）
> 分支：`plugin-kernel`
> 制定：2026-12-19（方妍定为 P5「完成插件化」；本文件为 P5 总计划，**P5.1–P5.5 全部完成**：300 内置 active 插件 / 78 UI slot / 300 行全蓝图覆盖 0 警告；线上 Vercel 重新部署由主 agent 执行）
> 相关文档：`docs/plugin-architecture.md`（≈300 插件蓝图）、`docs/plugin-p5a-finer-plugins.md`（P5.1 交付）、`docs/plugin-p5c-ui-areas.md`（P5.3 交付）、`docs/plugin-p5d-ui-remaining.md`（P5.4 交付）、`docs/plugin-p5-coverage.md`（全蓝图覆盖）、`docs/plugin-p5-external-sdk.md`（SDK/安全）、`docs/plugin-p5-shell-scan.md`（壳/残留扫描）、`docs/plugin-perf-report.md`（最终性能）、P0–P4b 各阶段文档

---

## 0. P5 总目标与基线

**总目标：完成 Cordis-Telegram 的插件化**——把蓝图（`docs/plugin-architecture.md` §3：16 内核 + 114 领域服务 + 170 UI ≈ 300 插件）逐项落成可独立启停、可配置、可重载、失败可回落的真实 Cordis 插件；业务代码收缩为最小启动壳；外部插件 SDK/权限/安全完成验收；最终全量类型检查、构建、测试与真实浏览器 E2E 全绿并重新部署上线。

**P5.5 完成时最终基线（2026-12-19）：**

| 指标 | 数值 |
|---|---|
| 内置 active 插件 | **300**（`app-bridge` 1 + 领域服务 62 + 消息渲染器 7 + UI **230**；P5.5 新增 16 服务 + 15 UI = 31） |
| 领域服务 token | **62**（P1 9 + P3a 9 + P5.1 28 + P5.5 16；全部 trusted） |
| UI slot | **78**（P2a 13 + P3b 7 + P5.1 7 + P5.2 22 + P5.3 6 + P5.4 18 + P5.5 5）；UI 插件 230 |
| 消息渲染器插件 | **7**（markdown / latex / a2ui / code-highlight / instant-view / quote / placeholder） |
| 全蓝图覆盖表 | `docs/plugin-p5-coverage.json` **300 行**（kernel 16 + domain 114 + UI 170）：implemented **176** / merged **117** / dropped **7**；`scripts/plugin-coverage.mjs --strict` **0 errors / 0 warnings**（每行文件证据存在、引用插件均为内置 active、78 slots / 62 tokens / 300 plugins 全部被覆盖行引用） |
| 外部 SDK/安全 | `docs/plugin-p5-external-sdk.md`：2 个示例包可用；78 slot 审计表（20 legacy/P3b 映射开放，58 个 P5 新 slot 全部 `null` 默认拒绝；收窄旧 `bubble.*` 过宽映射）；新增 `pluginP5eSecurity` 4 条回归 |
| 启动壳/残留扫描 | `docs/plugin-p5-shell-scan.md/json`：`src/plugin` 158 文件 / 31,876 行；壳文件 867 行（含 src/index.ts 663 行，超 500 预算，如实记录）；`src/plugin` 外业务/宿主 59.1 万行；345 组件文件直接 import `rootScope`（插件边界 0）；覆盖 35/280 组件目录 |
| 性能 | `docs/plugin-perf-report.md`：build real 73.89s / user 104.93s / sys 13.39s / maxRSS 2.59GiB；dist 101.1MB / 1,277 文件（JS 23.24MB、map 60.56MB）；冷缓存 all FCP 1568ms / LCP 1752ms / 传输 2633.9KB / 解码 3117.3KB / heap 20.8MB / DOM 205 / 长任务 3 个 592ms / 宿主就绪 1225ms；off FCP 964 / LCP 1128 / 传输 1287.9 / 解码 1781.3 / heap 8.42 / DOM 164 / 长任务 2 个 172ms |
| 测试 | 插件相关 **24** 个测试文件 **310/310** 通过（既有 21 文件 282 + P5e 19 + P5eUI 5 + P5eSecurity 4） |
| 类型/构建/E2E | 全量 `tsc --noEmit` **0 error**；`vite build` 成功 + `check-bundle-mangling` 通过（460 chunks）；真实 Chromium E2E 通过（300 active / 78 slots / P5.5 5 slot 与 15 插件 / URL 过滤 P5.3/P5.4/P5.5 / `?plugins=0` / 0 page/console error），结果与截图更新在 `docs/plugin-p4b-e2e-results.json`、`docs/plugin-p4b-e2e-*.png` |
| CI | `.github/workflows/plugin-ci.yml` 更新为 24 个测试文件 + `plugin-coverage.mjs --strict` + `plugin-shell-scan.mjs`（插件边界门禁）+ build/bundle check |
| 上线 | **待主 agent 重新部署 Vercel**（本批按 brief 不做部署） |

**P5.4 完成时基线（2026-12-19，历史）：**

| 指标 | 数值 |
|---|---|
| 内置 active 插件 | **269**（`app-bridge` 1 + P1 `svc.*` 9 + 领域 37 + 渲染器 7 + UI **215**；P5.4 新增 UI 72：18 个新 keyed slot 的 67 个插件 + 既有 `popup.body` 新增 5 个 key） |
| 领域服务 token | **46**（P1 9 + P3a 9 + P5.1 28；全部 trusted） |
| UI slot | **73**（P2a 13 + P3b 7 + P5.1 7 + P5.2 22 + P5.3 6 + P5.4 18）；内置 UI 插件 215（P2a 12 + P3b 15 + P5.1 27 + P5.2 20 + P5.3 69 + P5.4 72） |
| 消息渲染器插件 | **7**（`markdown` / `latex` / `a2ui` / `renderer.code-highlight` / `renderer.instant-view` / `renderer.quote` / `renderer.placeholder`） |
| 消息渲染扩展点 | 20 个 `bubble.*`/`date.separator` 部件 slot + `message.parts` / `message.shell`；`MessageRenderContext` 扩展 entities/media/attachments/peer/richMessage 等只读字段 |
| P5.3 UI 大区域 | **6 个新 keyed slot / 69 个 external 声明式插件**：`sidebar.tab`（19 设置/侧栏子页）、`popup.body`（13 弹窗主体）、`composer.attachMenu`（13 附件菜单项）、`mediaViewer.toolbar`（8 媒体查看器按钮）、`emoticons.tabContent`（3 面板内容）、`chat.contextMenu.item`（13 消息上下文菜单项） |
| P5.4 剩余 UI 区域 | **18 个新 keyed slot / 72 个 external 声明式插件**：媒体编辑器（tabs 5 + topbar 4）、PDF 查看器 4、故事查看器菜单 6、通话控件 6、群通话控件 4、钱包（menu 5 + section 3）、mediaPeek 类型 4、锁屏 2、成员标签 2、文件夹标签 2、聊天提示卡片 3、论坛/社群菜单 4、新闻 5、Premium 区块 2、资料页字段 3、富消息顶栏 3、`popup.body` 新增 5；辅助桥 `p5dIntegrations.ts` + `P5dSlotHost.tsx` |
| 外部运行时 | P2b/P4b 已落地：QuickJS Worker 沙箱、Capability Broker、IndexedDB 持久化、Ed25519 签名索引、插件中心、E2E 脚本 |
| 测试 | 插件相关 21 个测试文件 **282/282** 通过（既有 19 文件 271 + P5.4 新增 `pluginP5d` 9 + `pluginP5dUI` 2 = 11） |
| 类型检查 | 全量 `tsc --noEmit`（TS 7.0.2）**0 error** |
| 构建 | `vite build` 成功（`copyPublicDir:false`，产物 `dist/`）+ `check-bundle-mangling` 通过（460 chunks） |
| 覆盖表/脚本 | `docs/plugin-p5-coverage.json` **73 行**（P5.2 46 + P5.3 `p5c-ui` 8 + P5.4 `p5d-ui` 19；overall implemented 57 / merged 16 / dropped 0）；`scripts/plugin-coverage.mjs --strict` 通过（0 警告） |
| 蓝图覆盖 | 内核 16：内建/已实现 10+；领域 114：46 个服务 token（约 60% 语义覆盖，helper 级）；UI 170：73 slot / **215 插件**（插件数约 126%，slot 约 43%） |

> P5.3 历史基线：内置 active 197 / slot 55 / UI 插件 143 / 渲染器 7 / 19 个测试文件 271 条，覆盖表 54 行，详见 `docs/plugin-p5c-ui-areas.md`。
> P5.2 历史基线：内置 active 128 / slot 49 / UI 插件 74 / 渲染器 7 / 17 个测试文件 262 条，覆盖表 46 行（P5.2 切片），详见 `docs/plugin-p5b-message-render.md`。
> P5.1 历史基线：内置 active 104 / slot 27 / 渲染器 3 / 15 个测试文件 220 条，详见 `docs/plugin-p5a-finer-plugins.md`。

---

## 1. 蓝图覆盖口径与验收标准

### 1.1 覆盖口径：逐项实现或明确合并/剔除

蓝图 §3 的每一条（内核 16、领域服务 114、UI 170，共约 300）都必须在覆盖清单中有一个**明确状态**，不允许悬空：

- **implemented**：映射到一个或多个真实插件 id / 服务 token / UI slot（内置或外部示例），列在 `src/plugin/plugins/index.ts` 或 slot 定义中；
- **merged**：合并进某个现有插件/服务/slot（写明合并到哪个 id 与原因，例如纯类型定义 `def.*` 不单列插件、`ui.theme.emojis` 并入主题变量插件、`renderer.text` 由原生回落承担）；
- **dropped**：剔除（写明原因，例如上游已移除的功能、仅 dev sandbox 且默认不进生产、不可独立启停的纯常量模块）。

**禁止空壳或重复包装**：每个插件必须满足 (a) manifest + 明确 id/visibility/inject/provides 或 contributes；(b) 真实行为（不可是空 `apply` 或只转发的重复包装）；(c) 通过配置树/URL/`__twebPlugins` 可独立启停、重载、改配置；(d) 停用/出错时有合理回落（原实现或安全默认）；(e) 有对应测试覆盖启停/回落/核心行为。

**覆盖清单必须机器可统计**：
- 在 P5.2 前新增覆盖表（建议 `docs/plugin-p5-coverage.md` 或 JSON/TS 模块 `src/plugin/coverage.ts`），每行：`blueprintId, group, status(implemented|merged|dropped), plugins[], slots[], services[], note`；
- 新增脚本 `scripts/plugin-coverage.mjs`：读取 `BUILTIN_PLUGINS`/`UI_PLUGIN_IDS`/`BUILTIN_UI_SLOT_DEFINITIONS`/服务定义与覆盖表，输出：各分组 implemented/merged/dropped 数量、覆盖率、未分类条目、活跃插件数、slot 数、服务 token 数；支持 `--json` 与 CI 非零退出；
- CI 门禁：无未分类条目；`implemented + merged + dropped === 蓝图总数`；active 插件数量与覆盖表一致。

### 1.2 业务代码只剩最小启动壳

P5.5 验收要求（建议用脚本统计，纳入 coverage/CI）：
- `src/index.ts`、`src/plugin/boot.ts`、页面/路由入口只保留启动内核、加载插件、挂载根组件的壳；
- 原 `src/components/**` 中的业务分支通过 **slot/service/renderer 插件** 接管或回落，新增业务逻辑不得直接写死在组件里；
- `src/lib/appManagers/**`、`src/helpers/**` 的业务实现由 `svc.*` 插件/服务定义桥接消费；组件不再直接 import `rootScope`/`appManagers`（用 oxlint 规则或 import 扫描统计，目标：白名单外 0 处直接引用，或在覆盖表中逐项 merged/dropped）；
- 入口壳代码行数预算 + 直接引用扫描结果写入 P5.5 报告。

### 1.3 P5.5 总验收清单（全绿才可上线）

| 验收项 | 标准 | 证明 |
|---|---|---|
| 蓝图覆盖 | ≈300 条逐项 implemented/merged/dropped，机器统计 0 未分类；active 插件达到 P5 目标（内置 + 外部示例） | `scripts/plugin-coverage.mjs` 输出 + CI |
| 行为一致 | 默认全开与原版界面/行为一致；`?plugins=0` 完全走原版；各插件禁用/出错有回落 | 单元/集成测试 + 浏览器 E2E 截图对比（默认 vs `?plugins=0` vs 单插件禁用） |
| 类型检查 | 全量 `tsc --noEmit` 0 error | CI 日志 |
| 构建 | `vite build` 成功 + `node scripts/check-bundle-mangling.mjs dist` 通过 | CI/本机日志 |
| 测试 | 插件相关测试全绿 + 全量 vitest 全绿（至少覆盖插件套件 + 原有回归） | vitest 输出/报告 |
| 真实浏览器 E2E | Chromium（`scripts/plugin-e2e.mjs` 扩展：内核启动、插件列表、启停/重载、配置、UI slot 显隐/回落、插件中心、外部包装载/授权/执行/持久化、外部 UI 权限、签名索引、`?plugins=0`，0 pageerror/console error | E2E 结果 JSON + 截图存入 `docs/` |
| 外部 SDK/安全 | SDK v1 文档/示例；默认拒绝权限模型；沙箱逃逸/XSS/DoS/权限撤销测试；新 slot 权限（如开放）逐项评审 | 安全测试 + 评审记录 |
| 文档 | architecture / P5 各阶段 / coverage / README / CHANGELOG 更新 | 文档 diff |
| 上线 | 重新部署到目标环境并线上冒烟验证（加载、内核、`?plugins=0` 回退、核心聊天路径） | 部署记录 + 冒烟结果 |

---

## 2. 阶段划分

### P5.1 基础与领域服务全覆盖（本批，已完成 ✅）

- **28 个细粒度领域服务插件（trusted）**：`svc.docs`（`file.docs`）、`svc.photos`（`file.photos`）、`svc.web-files`（`file.web`）、`svc.downloads`（`file.downloads`）、`svc.uploads`（`file.uploads`）、`svc.chat-rights`（`chat.rights`）、`svc.communities`（`chat.communities`）、`svc.message-utils`（`msg.utils`）、`svc.reactions`（`msg.reactions`）、`svc.polls`（`msg.polls`）、`svc.rich-message`（`msg.rich`）、`svc.translation`（`msg.translation`）、`svc.privacy`（`privacy.rules`）、`svc.gifts`（`gift.utils`）、`svc.bots`（`bots.util`）、`svc.inline-bots`（`inline.bots`）、`svc.attach-menu`（`attach.menu`）、`svc.news`（`news.core`）、`svc.payments`（`pay.util`）、`svc.text-utils`（`text.utils`）、`svc.emoji-text`（`emoji.text`）、`svc.theme-utils`（`theme.utils`）、`svc.shortcuts`（`ui.shortcuts`）、`svc.settings-search`（`settings.search`）、`svc.peers`（`peer.utils`）、`svc.dialogs`（`dialog.utils`）、`svc.users-util`（`user.utils`）、`svc.search-index`（`search.index`）。全部复用 tweb 真实 helper + 缓存/队列/去重/并发/持久化/事件/安全降级；`fine-domains` bundle + `minimal` 禁用。
- **提前拆出的 27 个 UI 部件插件（external 声明式）**：7 个新 slot（`dialog.badges`、`sidebar.header.actions`、`sidebar.newChatButton`、`settings.versionButton`、`profile.closeButton`、`popup.title`、`composer.actionButtons`）+ 扩展现有 slot（`chat.topbar.tools` 新增 back/call/groupCall/groupCallMenu；`settings.page` 新增 devices）；27 个插件：会话列表 10 徽标、侧栏头部 5 操作 + 新建按钮、设置 devices/版本按钮、资料关闭按钮、弹窗标题、输入栏 emoji/gift/scheduled/replyMarkup、顶栏 back/call/groupCall 组。默认一致、禁用/出错回落、`show:false` 隐藏。
- **测试/验证**：新增 `pluginP5a.test.tsx`（13）+ `pluginP5aUI.test.tsx`（6）；15 个插件相关测试文件 **220/220** 通过；全量 `tsc --noEmit` **0 error**；`vite build` 成功；文档 `docs/plugin-p5a-finer-plugins.md` + 本文件；architecture/README 更新。
- 细节与代码位置见 `docs/plugin-p5a-finer-plugins.md`。

### P5.2 消息渲染管线全覆盖（已完成 ✅）

结果（2026-12-19 落地，详见 `docs/plugin-p5b-message-render.md`、`docs/plugin-p5-coverage.md`）：20 个 `bubble.*`/`date.separator` UI 插件 + 4 个 `renderer.*` 插件（active 104→128；slot 27→49）；20 个新部件 slot + `message.parts`/`message.shell` 全部接入 `bubbles.ts`/`messageRender.ts`/`solidMessageBody.tsx`，默认全开委托原构建器（DOM 一致）、禁用/出错回落、`show:false` 隐藏、自定义贡献替代；`MessageRenderContext` 扩展只读字段；机器可统计覆盖脚本 `scripts/plugin-coverage.mjs` + `docs/plugin-p5-coverage.json`（P5.2 切片 46 行，0 未分类）；新增 `pluginP5b` 30 + `pluginP5bRenderers` 12 = 42 条测试，17 个插件相关测试文件 262/262 通过；全量 tsc 0 error、vite build + bundle check 通过；真实 Chromium E2E（`scripts/plugin-e2e.mjs` 扩展 P5.2 内置插件/slot URL 过滤检查）通过 0 error；`renderers` bundle；CI 更新。

原始任务清单（保留供追溯）：

目标：把消息渲染子管线全部拆成插件（对应蓝图 `ui.chat.bubble-*` 约 24 个 + `renderer.*` 12 个），接入 `bubbles.ts` / `messageRender.ts` / `solidMessageText` 时保持默认回落原实现。

任务清单：
1. **渲染上下文扩展**：`MessageRenderContext` 增加 entities/media/attachments/peer/mid/richMessage 等只读字段（兼容现有 renderer），并新增 `message.parts` / `message.shell` 插件钩子或在 UI slot 侧提供 `bubble.part` keyed slot。
2. **新 slot + 内置 UI 插件**（每个都可独立启停/回落）：
   - 回复/转发头：`bubble.reply`（`wrapReply` / `MessageRender.setReply`）、`bubble.forward`（转发来源头部）
   - 媒体/贴纸/圆形视频：`bubble.media`（照片/文档/专辑）、`bubble.sticker`、`bubble.roundVideo`
   - 投票：`bubble.poll`（`bubbleParts/pollMessageContent`，懒加载保持原样）
   - 交互部件：`bubble.botKeyboard`（`replyMarkupLayout` / `replyKeyboard`）、`bubble.dice`（`bubbleParts/dice`）、`bubble.geo`（`wrapGeo` / `makeGoogleMapsUrl`）
   - 网页预览：`bubble.webpage`（`WebPageBox` / `renderWebPagePreview`）
   - 服务消息：`bubble.service`（`bubbles/service.tsx` + `serviceMediaBubble`）
   - 回应/礼物/富消息：`bubble.reactions`（`components/chat/reactions.ts` 接入）、`bubble.gift`（`starGift`）、`bubble.richMessage`（`richMessage.tsx`）
   - 发送者/时间/分隔线等已有 slot 的细化：`bubble.avatar`、`bubble.sender`、`date.separator`、`bubble.scheduledBadge`、`bubble.comments`、`bubble.pinnedBadge`
3. **Renderer 插件**：`renderer.code-highlight`（Prism 包装、语言识别与安全预算）、`renderer.instant-view`（富文本/Instant View 块渲染）、`renderer.quote`（富引用 `richQuote.ts`）、`renderer.placeholder` 等；纯文本接口无法承载的媒体/投票改为上面的 UI slot 插件，并在覆盖表标 `merged`。
4. **接入原则**：先按 slot 暴露原 DOM 构建器（host 组件返回原节点）→ 默认全开行为不变 → 禁用回落 → 补单测（每个部件启停/回落/核心行为）+ 浏览器 E2E 截图对比。
5. **完成标志**：蓝图消息渲染相关条目全部 implemented/merged；`bubbles.ts` 中对应分支改为走 slot 插件；测试 ≥ 40 条新增；E2E 覆盖默认/禁用/`?plugins=0`。

### P5.3 UI 区域全覆盖（已完成 ✅）

结果（2026-12-19 落地，详见 `docs/plugin-p5c-ui-areas.md`、`docs/plugin-p5-coverage.md`）：新增 **6 个 keyed UI slot**（`sidebar.tab` / `popup.body` / `composer.attachMenu` / `mediaViewer.toolbar` / `emoticons.tabContent` / `chat.contextMenu.item`）与 **69 个 external 声明式 UI 区域插件**：19 个设置/侧栏子页、13 个弹窗主体、13 个输入栏附件菜单项、8 个媒体查看器工具栏按钮、3 个表情/贴纸/GIF 面板内容容器、13 个消息上下文菜单操作项。真实接入 `scaffoldSolidJSTab.tsx`、`popups/indexTsx.tsx`（`PopupElement.popupKey` + `PopupElement.Body`）、`chat/input.ts`、`mediaViewer/base.ts`、`emoticonsDropdown/index.ts`、`chat/contextMenu.ts`，辅助桥 `src/plugin/tweb/p5cIntegrations.ts`；默认全开委托原实现（原 DOM/菜单对象不变）、禁用/未加载/出错回落原 UI、`show:false` 隐藏；`renderSolidSlotNode` 支持多根片段。active 128→**197**，UI slot 49→**55**；新增 `pluginP5c`（6）+ `pluginP5cUI`（3）= 9 条测试，19 文件 **271/271** 通过；全量 `tsc --noEmit` 0 error；`vite build` + bundle check 通过；`plugin-coverage.mjs --strict` 通过（54 行，含 `p5c-ui` 8 行）；真实 Chromium E2E 验证 197 active / 55 slots / 69 个 P5.3 插件 / 6 个新 slot / P5c URL 禁用贡献回收，0 page error（结果在 `docs/plugin-p4b-e2e-results.json`）。

原始任务清单（保留供追溯）：

### P5.3 UI 区域覆盖（原始计划/参考）

目标：覆盖蓝图 170 个 UI 插件余下区域（当前 27 slot / 54 内置 UI 插件，约 32%）。

优先顺序与方法：
1. **设置页与弹窗体系**（`sidebarLeft/tabs/*` 183 文件、`popups/*` 287 文件）：
   - 设置子页按 tab 拆为 `ui.settings.tab.*`（general/privacy/notifications/data/language/experimental/activeSessions/2fa/passkeys/business*/chatFolders/editFolder…）；
   - 弹窗按 `ui.popups.*`（confirm/prompt/menu/forward/delete/report/share/invite/qr/2FA/passcode/settings/privacy/notifications/stickers/attach-menu-bot/bot-command/payment/gift/stars/wallet/peer/profile/edit…）拆为按需懒加载插件；
2. **媒体与查看器**：`ui.media.viewer`（工具栏按钮逐个 keyed slot：download/rotate/zoom/close/delete/forward/copy/edit/menu）、`ui.media.editor`、`ui.media.pdf`、`ui.media.peek`、`ui.media.audio-player`、`ui.media.voice`；
3. **输入/附件**：`ui.composer.attach-menu`（附件菜单项 keyed slot）、语音录制/视频录制、AI 编辑/发送飞行、回复预览栏、draft/send 队列、自动补全（commands/mentions/inline）；
4. **表情/贴纸面板**：`ui.emoticons.panel`（emoji/stickers/gifs 内容面板）、搜索、分类、tone picker；
5. **侧栏/资料/故事/通话/商业化**：`sidebarRight` tabs 与 profile 字段、`stories` viewer/ring/editor、`calls/groupCall/conference/rtmp` UI、`wallet/stars/stargifts/premium/payments`、`communities/forumTab/folderTags/memberTag/news/chatTips`、`wrappers` 常用包装器（peerTitle/avatar/webPage/emojiStatus 等）；
6. **通知条/聊天顶栏其余**：`chat.topbar.title/avatar/plates`、`chatToast`、`pinnedMessage`、`joinChat`、`noForwardsInfo`、`archiveBanner`、`settingsSearch` 等；
7. **dev/sandbox 插件**（`popupSandbox/bubbleSandbox/widgetSandbox/iconLibrary`）：`ui.dev.*` 在覆盖表标 `implemented`（默认按 profile 禁用）或 `dropped`（仅 dev 工具）。
- 原则：大面板 UI 插件走**懒加载 chunk**；每个新 slot 先做 host 桥接回落，再加默认启用的声明式插件（默认一致）；新 slot 对外部包默认关闭（未映射权限）。

### P5.4 剩余 UI 区域插件化（已完成 ✅）

结果（2026-12-19 落地，详见 `docs/plugin-p5d-ui-remaining.md`、`docs/plugin-p5-coverage.md`）：新增 **18 个 keyed UI slot** 与 **72 个 external 声明式 UI 插件**（含既有 `popup.body` 新增 5 个弹窗主体）；覆盖媒体编辑器 tabs/topbar、PDF 查看器工具、故事查看器菜单、1v1 通话与群通话控件、钱包主屏菜单/区块、mediaPeek 类型开关、密码锁屏操作、成员标签、文件夹标签、空聊天提示卡片、社群/论坛菜单、新闻入口/帖子菜单、Premium 内部区块、资料页字段、富消息编辑器顶栏；真实接入对应组件（默认全开委托原实现、禁用/出错回落原 UI、`show:false` 隐藏；新 slot 不向外部包开放权限）；辅助桥 `src/plugin/tweb/p5dIntegrations.ts` + `P5dSlotHost.tsx`。active 197→**269**，slot 55→**73**；新增 `pluginP5d`（9）+ `pluginP5dUI`（2）= 11 条测试，21 文件 **282/282** 通过；全量 `tsc --noEmit` 0 error；`vite build` + bundle check 通过；`plugin-coverage.mjs --strict` 通过（73 行，`p5d-ui` 19 行，0 警告）；真实 Chromium E2E 验证 269 active / 73 slots / 18 新 slot / 72 新插件 / P5d URL 禁用 19 个插件后 250 active 且各 slot 贡献减 1，0 page/console error（结果在 `docs/plugin-p4b-e2e-results.json`）。

### P5.5 外部 SDK / 示例 / 文档与安全验收（原 P5.4 计划，顺延）

1. **SDK v1**：外部 SDK 稳定 API（版本承诺、类型、错误码），更新 `docs/plugin-p2b-external-runtime.md` / `sdk/external/*`；提供脚手架/打包示例。
2. **示例扩展**：在 `examples/external-plugins/` 增加 3–5 个覆盖消息渲染器、声明式 UI slot、工具栏命令、KV 配额、事件订阅的示例包；外部包 E2E。
3. **新 slot 权限映射（可选，逐项评审）**：仅对通过安全评审的 slot 按 P4b 流程新增 `ui.slot:*` 权限（默认拒绝、撤销即失效、schema 校验）；不开放 host 组件/回调/网络/消息发送。
4. **安全验收**：沙箱逃逸/XSS/原型污染/资源耗尽/超大 schema/超时 OOM 崩溃/权限撤销/签名伪造/索引回滚/恶意包更新失败回滚测试；GPL 与 Telegram ToS 审查记录。
5. **性能预算**：内核 chunk 体积门禁、`?plugins=0` 不下载内核、首屏/消息渲染基准（无插件 vs 全开 vs 单插件）、renderer 候选缓存与 slot 解析缓存、懒加载预算。
6. **文档**：外部开发指南、权限目录、示例说明、常见坑、版本/迁移说明。

### P5.6 总验收 + 上线（原 P5.5 计划，顺延为 P5.5 合并后的最终验收）

1. 生成覆盖清单与 `scripts/plugin-coverage.mjs` 报告：蓝图 ≈300 条全部 implemented/merged/dropped，未分类 0；active 插件计数与覆盖表一致；
2. 全量 `tsc --noEmit` 0 error；`vite build` 成功 + bundle mangling 检查；插件套件 + 全量 vitest 全绿；Chromium E2E 全场景（默认/`?plugins=0`/单插件禁用/外部包/权限/持久化/签名索引）0 error；
3. 默认全开与原版行为一致性验收（截图 diff + 冒烟脚本）；`?plugins=0` 回退验收；
4. 业务代码最小启动壳验收（壳行数预算、直接引用扫描）；
5. 重新部署/发布到目标环境并线上冒烟；发布说明、CHANGELOG、P5 总结报告（含覆盖数字、遗留项、回滚方案）。

---

## 3. 本批（P5.1）已完成清单

**新增插件（55 个）：**

- 领域服务（28，trusted）：`svc.docs`、`svc.photos`、`svc.web-files`、`svc.downloads`、`svc.uploads`、`svc.chat-rights`、`svc.communities`、`svc.message-utils`、`svc.reactions`、`svc.polls`、`svc.rich-message`、`svc.translation`、`svc.privacy`、`svc.gifts`、`svc.bots`、`svc.inline-bots`、`svc.attach-menu`、`svc.news`、`svc.payments`、`svc.text-utils`、`svc.emoji-text`、`svc.theme-utils`、`svc.shortcuts`、`svc.settings-search`、`svc.peers`、`svc.dialogs`、`svc.users-util`、`svc.search-index`（token：`file.docs`、`file.photos`、`file.web`、`file.downloads`、`file.uploads`、`chat.rights`、`chat.communities`、`msg.utils`、`msg.reactions`、`msg.polls`、`msg.rich`、`msg.translation`、`privacy.rules`、`gift.utils`、`bots.util`、`inline.bots`、`attach.menu`、`news.core`、`pay.util`、`text.utils`、`emoji.text`、`theme.utils`、`ui.shortcuts`、`settings.search`、`peer.utils`、`dialog.utils`、`user.utils`、`search.index`）。
- UI 插件（27，external 声明式）：`ui.composer.button.{emoji,gift,scheduled,replyMarkup}`、`ui.dialog.badge.{unread,unreadAvatar,mentions,reactions,pollVotes,gram,botApp,muted,pinnedTime,pinnedSortable}`、`ui.popups.title`、`ui.profile.closeButton`、`ui.settings.devices`、`ui.settings.versionButton`、`ui.sidebar.action.{tools,update,emojiStatus,lock,newsToggle}`、`ui.sidebar.newChatButton`、`ui.chat.topbar.{back,call,groupCall}`。
- 新 slot（7）：`dialog.badges`、`sidebar.header.actions`、`sidebar.newChatButton`、`settings.versionButton`、`profile.closeButton`、`popup.title`、`composer.actionButtons`；扩展 `chat.topbar.tools`（back/call/groupCall/groupCallMenu）、`settings.page`（devices）。
- 接入文件：`dialogElement.ts`、`settings.tsx`、`topbar.ts`、`sidebarLeft/index.ts`、`sharedMedia.tsx`、`popups/indexTsx.tsx`、`chat/input.ts`（全部保留原实现为 fallback，可空守卫）。
- 测试/验证：新增 19 条测试；15 文件 220/220 绿；全量 tsc 0 error；`vite build` 成功。
- 文档：`docs/plugin-p5a-finer-plugins.md`、`docs/plugin-p5-plan.md`、architecture/README 更新。

---

## 4. 剩余未拆清单（供后续批次接着做）

> 说明：以下按当前仓库实际目录与蓝图 §3 归组；P5.1 后剩余主要集中在「消息渲染/大 UI 面板/重型 manager（api/calls/payments/stores）/内核 i18n/worker/telemetry」。

### 4.1 内核 / 基础（蓝图 16）

| 蓝图条目 | 现状 | 后续动作 |
|---|---|---|
| `core.plugin-host` / `core.services` / `core.events` / `core.config` / `core.flags` / `core.plugin-loader` / `core.debug-api` / `core.message-renderers` | ✅ 内建（host/config/plugin 内核，非独立 active 插件） | 覆盖表标 `implemented (kernel built-in)`；可选包一层 manifest |
| `core.app-bridge` | ✅ 独立 internal 插件 | 完成 |
| `core.i18n` | 部分：`app.lang` 桥接（P1）；`appLangPackManager` 未拆 | 新增 `svc.langpack`（`lang.pack` 服务）与文案事件、动态 key 校验；语言包缓存/回退 |
| `core.theme-tokens` | 部分：`ui.theme.tokens` slot + `app.theme` 桥接；`appThemesManager` 未拆 | 新增 `svc.themes`（主题列表/当前主题/暗色切换/CSS 变量生成） |
| `core.storage` | 部分：`svc.storage`（localStorage/sessionStorage）；IndexedDB/cache 抽象未拆 | 新增 `svc.storages.indexeddb` / `svc.storages.cache` / `svc.storages.runtime`（`CacheStorageController`、`commonStateStorage`、`stateStorage`、`encryptedStorageLayer`、`storage.ts`） |
| `core.worker-bridge` | 未拆 | `svc.worker.port`（`mainWorker`、`superMessagePort`、`setWorkerProxy`、`cryptoWorker`/serviceWorker 端口） |
| `core.telemetry-logging` | 部分：内核日志环形缓冲；结构化日志/埋点未拆 | `svc.telemetry`（`logger`、`readMetricsTracker`、统计开关） |
| `core.hot-reload-devtools` | 部分：`import.meta.hot` 既有；slot/renderer 检查器未拆 | 后续 dev 插件（`ui.dev.*`、slot inspector） |
| `core.permissions-sandbox` | ✅ P2b/P4b | 完成；P5.4 安全验收 |

### 4.2 领域服务（蓝图 114；已 46 个 token，剩余按蓝图分组）

| 蓝图组 | 已实现（P5.1 后） | 未拆条目 / 对应源文件 |
|---|---|---|
| API / MTProto / 网络（11） | 仅 `app.network`/`app.files` facade | `svc.api.core`、`svc.api.methods`、`svc.api.updates`、`svc.net.transport`、`svc.net.dc-config`、`svc.net.time`、`svc.auth.authorizer`、`svc.crypto.password`、`svc.crypto.worker`、`svc.files.transfer`、`svc.worker.port` — `apiManager.ts`、`apiManagerMethods.ts`、`apiUpdatesManager.ts`、`networkerFactory.ts`、`apiFileManager.ts`、`src/lib/mtproto/*`(25)、`src/lib/crypto/*`(22)、`src/lib/mainWorker/*`(8)、`passwordManager.ts` |
| 账号/认证/验证码/状态（9） | `svc.account`(facade)、`svc.state`、`svc.settings`、`svc.storage` | `svc.account.slots`、`svc.auth.login`、`svc.auth.seamless`、`svc.passcode`、`svc.tabs`、`svc.storages`、`svc.managers.factory` — `appSeamlessLoginManager.ts`、`appTabsManager.ts`、`appStoragesManager.ts`、`utils/account`(2)、`utils/state`(2)、`utils/storages`(2)、`src/lib/accounts`(16)、`src/lib/passcode`(6)、`src/lib/storages`(9) |
| 消息核心/IDs/草稿/反应/投票/翻译/流式/搜索/定时/回复（16） | `svc.messages`(facade)、`svc.drafts`、`svc.message-utils`、`svc.reactions`、`svc.polls`、`svc.translation`、`svc.rich-message`、`svc.search` | `svc.messages.ids`、`svc.messages.streaming`、`svc.messages.scheduled`、`svc.messages.replies`、`svc.messages.pins`、`svc.messages.media`、`svc.messages.forwards`、`svc.messages.edit`、`svc.messages.rich-model`、`svc.messages.rich-render` — `appMessagesIdsManager.ts`、`utils/messageId`(5)、`utils/messages` 剩余（`streamedMessageDrafts`、`messageDeletions`、`ownedStore`、`paidMessagesQueue`、`localTranscriptions`、`getUnreadReactions`、`getGroupedText`、`filterMessagesByInputFilter`、`createHistoryStorage` 等）、`utils/richMessage` 剩余（`toInputRichMessage`/`validateRichMessage` 已有封装，但仍可拆 `rich-render` UI 侧） |
| 聊天/社群/频道/邀请/用户名（7） | `svc.chats`(facade)、`svc.chat-rights`、`svc.communities`、`svc.filters` | `svc.chats.participants`、`svc.chats.invites`、`svc.usernames`、`svc.channels` — `appChatInvitesManager.ts`、`appUsernamesManager.ts`、`utils/chats` 剩余、`utils/communities` 剩余 |
| 用户/联系人/Peers/资料/机器人/商业/附件/Widget（10） | `svc.users`(facade)、`svc.contacts`、`svc.peers`、`svc.users-util`、`svc.bots`、`svc.inline-bots`、`svc.attach-menu` | `svc.profiles`、`svc.business`、`svc.widgets`、`svc.peer-settings`、`svc.avatars` — `appProfileManager.ts`、`appBusinessManager.ts`、`appWidgetsManager.ts`、`appAvatarsManager.ts`、`utils/users`(剩余)、`utils/peers` 剩余（`emojiStatusExpiry`、`getPeerPhoto`、`isSuspiciousPeer` 等已部分封装） |
| 故事/新闻（5） | `svc.stories`、`svc.news` | `svc.stories.viewer-state`、`svc.stories.albums`、`svc.stories.stealth` — `utils/stories` 剩余（`insertStory`、`cacheType`、`repostInfo`、`storySettings`）、`src/lib/stories` 辅助 |
| 文件/文档/图片/WebDocs/网页/上传下载/音乐/转写（12） | `svc.files`(facade)、`svc.media`、`svc.docs`、`svc.photos`、`svc.web-files`、`svc.downloads`、`svc.uploads` | `svc.files.webdocs`、`svc.files.webpages`、`svc.files.avatars`、`svc.files.audio`、`svc.files.transcription`、`svc.files.music`、`svc.files.ref-cache` — `appDocsManager.ts`、`appPhotosManager.ts`、`appWebDocsManager.ts`、`appWebPagesManager.ts`、`appSavedMusicManager.ts`、`appTranscriptionModelsManager.ts`、`utils/docs` 剩余、`utils/photos` 剩余、`utils/download`(2)、`utils/webFiles`(2)、`utils/webDocs`(2)、`src/lib/files`(8)、`src/lib/webp`(4) |
| 贴纸/Emoji/GIF/自定义 Emoji（6） | `svc.stickers` | `svc.stickers.search`、`svc.stickers.favorites`、`svc.emoji`、`svc.custom-emoji`、`svc.gifs` — `appEmojiManager.ts`、`appGifsManager.ts`、`utils/stickers` 剩余、`src/lib/customEmoji`(7)、`src/lib/lottie`(7) |
| 通话/群通话/RTMP/会议（7） | `svc.calls`（状态机/日志/偏好） | `svc.calls.media`、`svc.calls.connections`、`svc.group-calls.core`、`svc.group-calls.participants`、`svc.rtmp`、`svc.conference` — `appGroupCallsManager.ts`、`utils/calls`、`src/lib/calls`(135)、`src/lib/rtmp`(8)、`src/lib/mediaPlayer`(7)、`src/lib/hls`(13) |
| 通知/推送（3） | `svc.notifications` | `svc.notifications.push`、`svc.notifications.settings` — `pushSingleManager.ts`、`src/lib/notifications`(1)、`src/lib/webPushApiManager.ts` |
| 设置/AppConfig/主题/语言包/推广/统计（6） | `svc.settings`(facade)、`svc.theme-utils`、`svc.settings-search` | `svc.config.app`、`svc.langpack`、`svc.themes`、`svc.promo`、`svc.statistics` — `appLangPackManager.ts`、`appThemesManager.ts`、`appPromoManager.ts`、`appStatisticsManager.ts`、`src/lib/lang.ts`、`src/lib/langPack.ts`、`src/lib/settingsSearch` 余项 |
| 支付/Premium/礼物/Stars/钱包/Boost（8） | `svc.payments`、`svc.gifts` | `svc.premium`、`svc.gifts.saved`、`svc.gifts.saved-star`、`svc.gifts.collectible`、`svc.stars.balance`、`svc.wallet.ton`、`svc.boosts` — `appPaymentsManager.ts`、`appGiftsManager.ts`、`appWalletManager.ts`、`appBoostsManager.ts`、`utils/payments` 剩余、`utils/gifts` 剩余、`src/lib/wallet`(18)、`src/lib/tchart`(17) |
| AI/语音/听写（3） | — | `svc.ai.tones`、`svc.dictation`、`svc.ai.transcription` — `aiTonesManager.ts`、`utils/aiTones`(2)、`src/lib/dictation`(37)、`appTranscriptionModelsManager.ts` |
| 对话框存储/过滤器/隐私/杂项（6） | `svc.privacy`、`svc.dialogs`（helper 级）、`svc.search-index`、`svc.text-utils` 等 | `svc.dialogs` 剩余（`utils/dialogs` 其余 15 项中的 `createBotforumTopicFromAction`/`dialogsSelectionActions`/`getDialogsPaginationOffsets`/`isFolderListKnown`/`setDialogIndex`/`topicsSelectionActions`）、`svc.storages.indexeddb`、`svc.storages.cache`、`svc.storages.runtime`、`svc.tinyld` — `src/lib/tinyld`(3)、`src/lib/storage.ts`、`commonStateStorage.ts`、`stateStorage.ts`、`encryptedStorageLayer.ts` |
| 其他未拆 helper / lib（可选细分） | helper 级已覆盖约 60 个（text/emoji/theme/shortcuts/settingsSearch/searchIndex 等） | `src/helpers/*` 其余约 140 个（`date*`、`formatBytes*`、`audio*`、`video*`、`voiceRecorder*`、`canvas*`、`color` 余项、`parseVcard` 已封、`chatBackgroundStore`、`mediaProgressTicker` 等）、`src/lib/richTextProcessor`(59)、`src/lib/customEmoji` 剩余、`src/lib/widgetSandbox`(346，外部沙箱引擎，不拆)、`src/lib/bootSnapshot`(8)、`src/lib/debug`(6)、`src/lib/solidjs`(6) |

### 4.3 UI 区域（蓝图 170；P5.4 后已 73 slot / 215 插件；下表为 P5.3 时快照，P5.4 已覆盖 stories 菜单、call/groupCall 控件、wallet 主屏菜单/区块、mediaEditor/pdfViewer/mediaPeek、mediaPeek 类型、passcodeLock、memberTag、folderTags、chatTips、forumTab 菜单、news 入口/菜单、premium 区块、profile 字段、richMessageInput 顶栏与 5 个新增弹窗主体，剩余见 `docs/plugin-p5d-ui-remaining.md` §4）

按 `src/components` 目录（文件数）：

| 区域 | 文件数 | 未拆内容 / 建议插件 |
|---|---|---|
| `chat` | 396 | **消息渲染管线 P5.2 完成**；**P5.3 完成**：13 个消息上下文菜单操作项（`chat.contextMenu.item`）、13 个附件菜单项（`composer.attachMenu`）；剩余：`actions.tsx` 提示条动作、语音/视频录制、AI 编辑/发送飞行、草稿/发送队列、回复预览、`topbarSearch`、`pinnedMessage`、`joinChat`、`chatToast`、`quickReaction`/`reactionsMenu`、`sendAs`、`translation`、`topbar.title/avatar/plates` |
| `popups` | 287 | **P5.3 完成 13 个主要弹窗主体**（`popup.body`: forward/pickUser/chooseGift/chooseStory/linkQrCode/payment/stars/sendGift/giftPremium/stickers/createPoll/reportAd/storyViewers）；剩余：aboutAd/ageVerification/birthday/editMemberTag/memberTagInfo/contactDetails/webApp/musicSearch/boost/collectibleInfo/confirm/prompt/menu/delete/report/share/invite/2FA/passcode/settings/privacy/notifications/attach-menu-bot/bot-command/wallet/peer/profile/edit/… 等 70+ 弹窗按需拆分 |
| `sidebarLeft` | 183 | **P5.3 完成**：19 个设置/侧栏子页内容宿主（`sidebar.tab`: general/notifications/data/privacy/language/experimental/activeSessions/webSessions/passkeys/shortcuts/stickers/speakers/folders/editProfile/chatBackground/powerSaving/privacyMessages/quickReaction/twoStep）；剩余：2fa 各步骤/accepted 子页深化、passcode 锁屏键盘、privacy 子规则、autoDownload、business*、`foldersSidebarContent`、`settingsSearchResults`、`news` 入口、`autonomousDialogList`、`pendingSuggestion`、`unreadOnlyBar`、`contactsList`、`emojiStatusPicker` |
| `wallet` 148 / `stargifts` 27 / `premium` 10 / `stars` 2 / `star3D` 5 | 192 | P5.3 覆盖其弹窗主体（stars/sendGift/chooseGift/giftPremium/payment/linkQrCode）与设置入口；剩余：钱包首页/余额/交易/提现、Stars 充值/余额页、礼物发送/收藏/收藏品页、Premium/Business 页面与支付表单内部、3D 渲染 |
| `sidebarRight` | 93 | 右侧资料/聊天信息各 tab（members/administrators/chatRequests/chatInviteLinks/chatDiscussion/chatReactions/boosts/edit*/gifts/sharedMedia 余项）、profile 字段（username/phone/bio/头像）、community tabs |
| `mediaEditor` 78 / `mediaViewer` 25 / `pdfViewer` 12 / `mediaPeek` 6 | 121 | **P5.3 完成** 8 个媒体查看器工具栏按钮（`mediaViewer.toolbar`: edit/delete/forward/copy/download/rotate/zoomin/close）；剩余：媒体查看器菜单项（shareAtTime/setMainPhoto/reportPhoto）、媒体编辑器工具、PDF 查看器、媒体预览 peek |
| `communities` 40 / `forumTab` 14 / `folderTags` 8 / `memberTag` 8 / `news` 32 / `chatTips` 7 | 109 | 社群发现/聊天列表、论坛话题栏、文件夹标签与选择器、成员标签编辑、新闻列表/入口、聊天提示条 |
| `stories` | 33 | story viewer/ring/editor/albums/reactions/privacy 设置（P5.3 已覆盖 chooseStory/storyViewers 弹窗主体；viewer/editor/ring 等未拆） |
| `groupCall` 30 / `call` 29 / `rtmp` 15 | 74 | 通话面板/设备选择/通话记录、群通话 UI、直播/RTMP 推流 UI、会议 UI（P5.3 未拆，留待下一批） |
| `emoticonsDropdown` | 17 | **P5.3 完成** 3 个面板内容容器（`emoticons.tabContent`: emoji/stickers/gifs）；剩余：搜索、分类、tone picker、recent、custom emoji 渲染 |
| `richMessageInput` 13 / `passcodeLock` 11 | 24 | 富消息编辑器/WYSIWYG 子部件、AI 面板、媒体插入；锁屏/密码键盘 |
| `wrappers` | 58 | peerTitle、avatar、emojiStatus、webPage、geo、reply、formatUserPhone、formatDuration 等包装器 slot 化 |
| `popupSandbox` 41 / `bubbleSandbox` 4 / `widgetSandbox` 8 / `iconLibrary` 4 / `monkeys` 3 | 60 | dev/preview 工具：覆盖表按 `implemented (dev profile)` 或 `dropped` 处理；`ui.dev.*` 可默认禁用 |
| 其他 | — | `addToFolderDropdownMenu`、`chatTypeMenu`、`dynamicVirtualList`、`chatAutomation`、`business*`、`messageSpoilerOverlay`、`musicListenTracker`/音频播放控制、通知条/toast、下载/上传进度 UI、快捷键/命令面板、更新提示等 |

### 4.4 建议合并 / 剔除的蓝图条目（覆盖表用）

- `def.*`（Service Definition 类型包）：不单列插件，状态 `merged` 到对应 `svc.*`。
- 内核 8 项（plugin-host/services/events/config/flags/plugin-loader/debug-api/message-renderers）：内建在 `TwebPluginHost`/`config.ts`/`slots.ts`，不单独计入 active 插件，覆盖表标 `implemented (kernel)` 或包一层 manifest 后计入。
- `renderer.text`：由 tweb 原生富文本默认回落承担，`merged`；`ui.chat.bubble-text` 由 `messageRenderers` + `SolidMessageTextBody` 接入点承担。
- `ui.theme.emojis` / `ui.theme.swatches`：`merged` 到 `ui.theme.tokens` 或 `svc.themes`。
- `ui.dev.*`（popup/bubble/widget sandbox、popup gallery）：P5.3 时决定 `implemented (default-disabled dev plugins)` 或 `dropped`。
- `core.hot-reload-devtools` / `core.telemetry-logging`：可选实现为 dev 插件或 `merged` 到内核日志 API，P5.4 前定稿。

---

### P5.5 总验收与收口（已完成 ✅，2026-12-19）

结果（2026-12-19 落地，详见 `docs/plugin-p5-coverage.md`、`docs/plugin-p5-external-sdk.md`、`docs/plugin-p5-shell-scan.md`、`docs/plugin-perf-report.md`）：

- **向蓝图 ~300 收口（269 → 300 active）**：新增 `src/plugin/services/defs/p5e.ts` + `src/plugin/domains/p5e.ts` + `src/plugin/plugins/domains/p5e.ts` 共 **16 个 trusted 服务**（内核缺口 7：`svc.langpack`/`svc.themes`/`svc.storage-indexeddb`/`svc.storage-cache`/`svc.storage-runtime`/`svc.worker-port`/`svc.telemetry`；剩余领域 9：`svc.stories-viewer`/`svc.stories-albums`/`svc.stories-stealth`/`svc.group-calls`/`svc.rtmp`/`svc.premium`/`svc.stars-balance`/`svc.profiles`/`svc.boosts`；全部带真实缓存/TTL/去重/状态机/持久化/协议逻辑与 `p5e-domains` bundle）；新增 **5 个 keyed UI slot / 15 个 external 声明式 UI 插件**（`rtmp.action` 3、`wallet.header.button` 2、`foldersTabs.tab` 2、`stories.album.menu` 5、`chat.pinned.action` 3），真实接入 `rtmpData.tsx`、`wallet/parts.tsx`、`foldersTabs.tsx`、`stories/profileList.tsx`、`chat/pinnedMessage.tsx`，默认委托/禁用回落/`show:false` 隐藏；`docs/plugin-p5-coverage.md` 标 `merged`/`dropped` 写明理由（dropped 7：dev/preview sandbox 工具与 widgetSandbox 外部引擎库等）。
- **全蓝图覆盖表与门禁**：`docs/plugin-p5-coverage.json` 补全为 **300 行**（kernel 16 + domain 114 + UI 170；每条含 layer/group/blueprintId/status/plugins/slots/services/files/evidence/note）；`scripts/plugin-coverage.mjs --strict` 增强为检查行数/分层/分组总数、plugin/slot/token 引用合法、每条文件存在、implemented 非 kernel 必须引用真实插件/slot/service、所有内置插件/slot/token 必须被引用、merged/dropped 必须有说明；当前 **0 errors / 0 warnings**（implemented 176 / merged 117 / dropped 7）。
- **最小启动壳/业务残留扫描**：新增 `scripts/plugin-shell-scan.mjs` → `docs/plugin-p5-shell-scan.md/json`：`src/plugin` 158 文件 / 31,876 行；入口/启动壳文件 867 行（`src/index.ts` 663 + boot/index/runtime/hostLike；**超出 500 行预算，如实记录**）；`src/plugin` 外业务/宿主约 **591,563 行**（components 346,533、appManagers 60,308、helpers 33,498、其余 lib 108,934 等）；`src/components` 345 文件直接 import `rootScope`、0 文件 import `appManagers`（插件边界 `src/plugin/**` 0 直接引用）；35/280 组件目录有直接覆盖行。结论：**「业务代码只剩最小启动壳」未严格达成**，属褐地「宿主保留 + slot/service 插件化 + 回落」状态，客观差距写入报告与 CI 只强制插件边界门禁。
- **External SDK/安全**：新增 `docs/plugin-p5-external-sdk.md`（SDK v1 稳定面/错误码、示例可用性、78 slot 权限审计表）；评审结论：P5.1–P5.5 新增 **58 个 slot 全部不开放**（`requiredPermissionForUISlot === null` 默认拒绝），并修复旧 `slot.startsWith('bubble.')` 过宽匹配为 P2a 7 个白名单（P5.2 新 `bubble.*` 全部回归 null）；确认无外部包绕路（trust 字段/native runtime/trusted 注入/未映射 slot 投稿全部拒绝）；新增 `src/tests/pluginP5eSecurity.test.ts` 4 条回归；2 个示例包（word-count/message-card）保持可用。同步更新 `docs/plugin-p4b-ecosystem.md` 与 `examples/external-plugins/README.md`。
- **性能/部署报告**：新增 `scripts/plugin-perf-bench.mjs` + `docs/plugin-perf-report.md`（+ `docs/plugin-p5-perf-runtime.json`）：仓库 789MB（src 70MB / public 138MB / node_modules 400MB / .git 75MB / dist 100MB）；构建 `/usr/bin/time -v` real **73.89s** / user 104.93s / sys 13.39s / maxRSS **2,711,220KB**（2GB swap）；dist **101.1MB / 1,277 文件**（JS 23.24MB、map 60.56MB）；冷缓存 3 次中位数 all vs off vs subset 全指标见表（all：FCP 1568 / LCP 1752ms / transfer 2633.9KB / decode 3117.3KB / heap 20.8MB / DOM 205 / long tasks 3 个 592ms / hostReady 1225ms；off：964 / 1128 / 1287.9 / 1781.3 / 8.42 / 164 / 2 个 172ms；subset 294 插件与 all 体积相同，仅 heap -0.85MB、long tasks -1）。
- **全量验证/收尾**：新增 `pluginP5e` 19 + `pluginP5eUI` 5 + `pluginP5eSecurity` 4 = 28 条测试，插件相关 **24 文件 310/310** 通过；同步更新既有测试的 slot 数（73→78）、内置 ID 清单（269→300）、版本/计划断言；全量 `tsc --noEmit` **0 error**；`vite build` 成功 + bundle check 通过（460 chunks，构建后恢复 generated.ts）；真实 Chromium E2E 更新为 300 active / 78 slots / 5 个 P5.5 slot / P5e URL 禁用（300→295）/ 0 page/console error；CI 更新加入新测试、全量覆盖 `--strict` 与 shell-scan 门禁；README/architecture/plan/coverage 同步。
- **交接**：pushed 到 fork `plugin-kernel`（commit 见汇报）；**未重新部署 Vercel**（按 brief 由主 agent 后续部署线上并冒烟）。

---

## 5. 建议下一批优先级（P5.4，P5.3 完成后更新）


1. **P5.4（本批）已完成**（2026-12-19）：18 个 keyed slot + 72 个 UI 区域插件（媒体编辑器 9、PDF 4、故事菜单 6、通话 6、群通话 4、钱包 8、mediaPeek 4、锁屏 2、成员标签 2、文件夹标签 2、聊天提示 3、论坛菜单 4、新闻 5、Premium 2、资料页 3、富消息顶栏 3、新增弹窗主体 5），active 269 / slot 73，详见 `docs/plugin-p5d-ui-remaining.md`。P5.5 可继续：stories 发布/编辑器/ring、rtmp、wallet 子屏幕/stars 页面/stargifts、premium 轮播、communities 管理、foldersTabs/archive、wrappers、chat 提示条、dev sandbox 与全蓝图覆盖补全。
2. **领域服务剩余高价值组**（可并行）：消息子域（ids/scheduled/forwards/pins/media）、文件子域（webdocs/webpages/avatars/transcription/music）、聊天管理（participants/invites/usernames）、group-calls/rtmp、langpack/themes、ai.tones/dictation、profiles/business/widgets、storages.indexeddb/cache、api/network（先纯封装可测部分，信令留后）。
3. **P5.4 基础**：外部 SDK v1 + 示例扩展、**全蓝图 ≈300 条覆盖表补全**（把当前 P5.2 切片扩展到所有蓝图行，`scripts/plugin-coverage.mjs --strict` 进 CI）、性能预算/懒加载（内核 chunk、消息渲染基准）、真实 Chromium E2E 扩展（默认 vs `?plugins=0` vs 单插件禁用截图对比、消息渲染新 slot 视觉回归、外部包/权限/持久化/签名索引）、安全与合规审查。
4. **P5.5 总验收 + 上线**：全量测试/类型/构建/E2E 全绿、业务代码最小启动壳扫描、部署与线上冒烟。

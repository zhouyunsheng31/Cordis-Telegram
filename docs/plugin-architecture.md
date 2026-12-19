# Cordis-Telegram（插件化 Telegram）插件化架构蓝图（DSH 式细粒度、一切皆插件）

> 仓库：`zhouyunsheng31/Cordis-Telegram`（原 `zhouyunsheng31/tweb`，fork 自 `morethanwords/tweb`，GPL-3.0）
> 分支：`plugin-kernel`
> 阶段：P0 已落地（Cordis 4 内核脚手架 + 20 个 app 服务桥 + 消息渲染扩展点 + Markdown/LaTeX/A2UI 三个示例插件 + 单元测试）；P1 服务缝已落地（9 个领域 Service Definition + 独立 `svc.*` Provider 插件 + `app-bridge` 兼容别名，详见 `docs/plugin-p1-services.md`）；P1.5 已落地（服务可见性三级 internal/trusted/external + Profile/Bundles/Patch 分层配置与 ResolvedPluginPlan + 事件三域，详见 `docs/plugin-p1.5-config-visibility.md`）；P2a 已落地（UI slot 协议/注册表/权限/Solid 绑定 + 12 个内置 UI 插件 + 测试，详见 `docs/plugin-p2a-ui-slots.md`）；P2b 已落地（外部插件最小运行时 P4a MVP：Host Adapter + Capability Broker + Worker/QuickJS 沙箱、外部 SDK v0、两个本地包示例与测试，详见 `docs/plugin-p2b-external-runtime.md`）；P3a 已落地（9 个真实业务领域服务插件 + 真实实现/降级 + UI 状态行联动，详见 `docs/plugin-p3a-domains.md`）；P3b 已落地（7 个代表性 UI 面板/弹窗区域拆为 14 个内置可启停 UI 插件 + 7 个新 UI slot，并新增插件中心/权限管理/本地包安装界面，详见 `docs/plugin-p3b-ui-panels-plugin-center.md`）；P4b 已落地（外部插件包与 KV 的 IndexedDB/localStorage 持久化、P3b slot 窄权限外部映射、SHA-256 + Ed25519 包校验与静态签名索引、真实生产构建 + Chromium E2E 与 CI 工作流，详见 `docs/plugin-p4b-ecosystem.md`）；P5.1 已落地（P5「完成插件化」第一批：28 个细粒度领域服务插件 + 27 个 UI 部件插件 + 7 个新 UI slot，内置 active 插件 49 → **104**，插件相关 15 个测试文件 220/220 通过，全量 tsc 0 error，vite build 成功，详见 `docs/plugin-p5a-finer-plugins.md` 与总计划 `docs/plugin-p5-plan.md`）；P5.2 已落地（消息渲染管线全覆盖：20 个消息部件 UI 插件 + 4 个消息渲染器插件 + 22 个新 slot + `MessageRenderContext` 扩展，内置 active 插件 104 → **128**，UI slot 27 → **49**，插件相关 17 个测试文件 262/262 通过，全量 tsc 0 error，vite build + bundle check 通过，真实 Chromium E2E 通过（128 内置插件/49 slot/P5.2 URL 过滤），覆盖脚本 `scripts/plugin-coverage.mjs`，详见 `docs/plugin-p5b-message-render.md` 与 `docs/plugin-p5-coverage.md`）；P5.3 已落地（剩余 UI 大区域全覆盖：6 个新 keyed slot + 69 个 external 声明式 UI 区域插件（设置子页 19/弹窗主体 13/附件菜单 13/媒体查看器工具栏 8/emoticons 内容 3/消息菜单 13），内置 active 插件 128 → **197**，UI slot 49 → **55**，插件相关 19 个测试文件 271/271 通过，全量 tsc 0 error，vite build + bundle check 通过，真实 Chromium E2E 通过（197 active/55 slots/P5c URL 过滤），覆盖表 54 行，详见 `docs/plugin-p5c-ui-areas.md`）；P5.4 已落地（剩余 UI 区域插件化：18 个新 keyed slot + 72 个 external 声明式 UI 插件（含既有 `popup.body` 新增 5 key），内置 active 插件 197 → **269**，UI slot 55 → **73**，插件相关 21 个测试文件 282/282 通过，全量 tsc 0 error，vite build + bundle check 通过，真实 Chromium E2E（269 active/73 slots/P5d URL 过滤）0 error，覆盖表 73 行 0 警告，详见 `docs/plugin-p5d-ui-remaining.md`）；P5.5 已落地（最终总验收收口：16 个新服务（内核缺口 7 + 剩余领域 9）+ 5 个新 keyed slot / 15 个 UI 插件，内置 active 插件 269 → **300**（1 app-bridge + 62 服务 + 7 渲染器 + 230 UI），UI slot 73 → **78**，全蓝图覆盖表 **300 行**（implemented 176/merged 117/dropped 7，`scripts/plugin-coverage.mjs --strict` 0 警告），External SDK/安全审计 + 4 条安全回归，shell-scan（插件边界 0 直接 import，业务残留 59.1 万行如实记录），性能报告，插件相关 24 文件 310/310 通过，全量 tsc 0 error，vite build + bundle check 通过，真实 Chromium E2E（300 active/78 slots/P5.5 URL 过滤）0 page/console error，详见 `docs/plugin-p5-plan.md`、`docs/plugin-p5-external-sdk.md`、`docs/plugin-p5-shell-scan.md`、`docs/plugin-perf-report.md`）
> 参考：DeepSeek Harness（DSH，`deepseek-harness`，Cordis 4，约 440 个 package）、opencode（约 33 个 package，仅 transform/runtime hooks）

---

## 0. 结论与 P0 交付一览

tweb 目前是「TypeScript + Vite + pnpm + SolidJS 混合」的 4600+ ts/tsx 文件单体：全局 `rootScope` 事件总线、`appManagers` 273 个文件单例、1745 个组件文件，消息渲染硬编码在 `components/chat/bubbles.ts` / `bubbleParts/` / `solidMessageText/`，没有运行期插件系统。直接一次性拆成 300 个插件不现实；本阶段先做「可运行、可测试、可合入上游」的**绞杀者内核**，并给出完整拆分蓝图。

P0 新增/修改（全部可逆、对老代码零语义破坏）：

| 路径 | 作用 |
|---|---|
| `src/plugin/host.ts` | `TwebPluginHost`：Cordis 4 宿主、manifest 校验/注册、config tree 启动、运行时 enable/disable/reload、日志、调试 API |
| `src/plugin/types.ts` / `events.ts` | Manifest、Config、MessageRenderer、AppService、Cordis 事件类型声明 |
| `src/plugin/config.ts` / `flags.ts` | 配置树（默认 bundle → window → localStorage → overrides → `?plugins=` 过滤）；`?plugins=0` 关闭内核 |
| `src/plugin/runtime.ts` / `hostLike.ts` | 不引入 Cordis 的轻量运行时桥（热路径只 import 这里） |
| `src/plugin/services/messageRenderers.ts` | 消息渲染器注册表（priority / match / render / 可撤销） |
| `src/plugin/services/appBridge.ts` | 把 `rootScope`、`managers` 和 常用 manager/能力以 `app.*` / `tg.*` Cordis 服务懒代理暴露（20 个 `app.*` + 4 个 `tg.*` 别名） |
| `src/plugin/plugins/markdown/` | Markdown 渲染插件（纯 DOM、无 innerHTML、安全链接白名单） |
| `src/plugin/plugins/latex/` | LaTeX 渲染插件（`$...$` / `$$...$$` / `\(...\)` / `\[...\]` / ```latex```，复用 tweb `loadTemml` 及其宏/节点预算） |
| `src/plugin/plugins/a2ui/` | A2UI v1.0 核心结构交互卡片插件（复用 Loom Lab 的 protocol/catalog/surface 思路；按钮动作发事件并回传消息） |
| `src/plugin/plugins/index.ts` | 内置插件清单（`app-bridge`、`markdown`、`latex`、`a2ui`） |
| `src/plugin/boot.ts` | 浏览器启动入口：创建宿主、加载内置清单、挂 `window.__twebPlugins`、`?plugins=0` 开关 |
| `src/plugin/pluginStyles.ts` | 插件样式注入（`ctx.effect` 可逆：卸载插件即移除 `<style>`） |
| `src/plugin/tweb/PluginMessageMount.tsx` | Solid 侧挂载组件 + 候选渲染器选择 |
| `src/components/chat/bubbleParts/solidMessageText/index.tsx` | **消息文本渲染接入点**：`final` 文本先走插件 renderer 链，未匹配/失败/卸载时回落原 `SolidInlineText`（默认行为不变） |
| `src/components/chat/bubbleParts/solidMessageBody.tsx` | 把 `message` 传进 `SolidMessageTextBody`，供插件读取 `peerId`/`mid` |
| `src/index.ts` | 启动早期动态 import 插件内核（独立 chunk；`?plugins=0` 连 chunk 都不加载） |
| `src/tests/pluginKernel.test.tsx` | 24 个单元/集成测试 |
| `docs/plugin-architecture.md` | 本文档 |

验证结果（2026-12-18）：

- `pnpm install --frozen-lockfile`：成功（约 1 分钟，400 MB `node_modules`）。
- `pnpm add cordis@4.0.0-rc.15`：成功（新增依赖 + lockfile 变更）。
- `vitest run src/tests/pluginKernel.test.tsx`：**24/24 通过**（内核 provide/inject/effect 清理、事件 emit/bail/serial/waterfall、启停插件、配置树、调试 API、Markdown XSS、LaTeX 分段/Temml、A2UI 解析/按钮回传、app 服务桥、Solid 文本组件接入与回落）。
- `vitest run src/tests/solidMessageText.test.tsx src/tests/solidMessageBody.test.tsx`：**53/53 通过**（接入点未破坏既有消息文本/气泡行为）。
- 改动文件隔离类型检查（临时 tsconfig 仅包含 `src/plugin/**`、测试与全局 d.ts，`lib` 使用 ES2022）：**0 error**。
- 全量 `tsc --noEmit`：本机 TS 7.0.2 native preview 运行 >240s 未完成（已放弃，未作为阻塞项）；未跑完整 `vite build`（tweb build 依赖全量测试/typecheck 与 API 凭据，本阶段用 vitest + 隔离 tsc 验证）。

### P1 已落地：领域服务缝（2026-12-18）

P0 的 `app-bridge` 已按 DSH 的 Service Definition / Provider / Consumer 拆出 9 个可独立启停的核心领域服务插件，完整定义、依赖图与验证记录见 **`docs/plugin-p1-services.md`**。

| 路径 | 作用 |
|---|---|
| `src/plugin/services/defs/*.ts` | 9 个 Service Definition：token（`app.storage`/`app.network`/`app.state`/`app.settings`/`app.account`/`app.users`/`app.chats`/`app.messages`/`app.files`）+ 类型接口 + 代表性方法 + Cordis `Context` 类型增强 |
| `src/plugin/services/domainServices.ts` / `serviceUtils.ts` | 懒代理工厂（`createManagerFacade`/`createForwardProxy`/storage/events/lang），调用时才解析 `rootScope`/`managers`，缺 rootScope 或抛错时返回安全兜底 |
| `src/plugin/plugins/services/*.ts` | 9 个独立 Provider 插件（`svc.storage`…`svc.files`），`inject` 表达依赖（如 `svc.messages` → `app.network`/`app.storage`），`ctx.provide(token, proxy)` |
| `src/plugin/services/appBridge.ts` | `app-bridge` 退为兼容层（保留 `app.rootScope`/`app.managers`/`app.events`/`app.lang`/`app.peers`/`tg.*` 等 15 个 legacy 服务）；`createAppServices()` 仍返回 P0 完整 24 项 |
| `src/plugin/config.ts` | 9 个 `svc.*` 默认启用的配置行；`?plugins=-svc.messages` / `!id` 排除语法（保留白名单与 `?plugins=0` 语义） |
| `src/plugin/host.ts` | 给 `app-service` 标签插件注入 `getRootScope`；pending 依赖计算 `missing`；`listServices()` 只列实际可用的服务 |
| `src/tests/pluginServices.test.tsx` | P1 新增 9 条测试：定义/无环依赖图、逐插件闭包加载与懒代理调用、rootScope 缺失/抛错兜底、inject 依赖 pending/恢复、单服务启停/重载清理、兼容层/渲染器不受影响、配置/URL 排除、Provider 可替换 |

验证（2026-12-18）：`pluginServices` 9/9 + `pluginKernel` 24/24 + 既有 `solidMessageText`/`solidMessageBody` 53/53 = **86/86 通过**；改动文件隔离 `tsc --noEmit` **0 error**（TS 7.0.2；对重型 UI/langPack 依赖使用临时类型 stub，未提交）。P1 中尚未做的部分（UI slots、事件三域、oxlint/CI 依赖规则、profile/patch 配置升级）顺延到 P2，见 §5。

### P2a 已落地：UI slots 与内置 UI 插件（2026-12-19）

UI slot 协议/注册表套在 P1.5 可见性分级上，完整机制、slot/插件清单与验证见 **`docs/plugin-p2a-ui-slots.md`**。

| 路径 | 作用 |
|---|---|
| `src/plugin/ui/types.ts` / `declarative.ts` / `slots.ts` | slot 定义与上下文类型（13 个内置 slot）；安全声明式渲染器（标签/属性白名单、host 组件、`session/ui-action`）；`UISlotRegistry`（first/list/tokens、keyed、priority/order/seq 排序、null 接管 vs undefined 放弃、失败隔离、dispose） |
| `src/plugin/plugins/ui/*` | 12 个内置 UI 插件（全部 `visibility: 'external'`、`inject: ['uiContributions']`、manifest `contributes.ui` 声明式贡献）：`ui.bubble.time/edited/views/status/replies`、`ui.composer.toolbar.formatting/insert/ai`、`ui.settings.language/shortcuts`、`ui.sidebar.section.help`、`ui.theme.tokens` |
| `src/plugin/host.ts` | 提供 `uiSlots`（trusted）与 `uiContributions`（external）；插件上下文 `ctx.get('uiContributions')` 按 pluginId 绑定并自动清理；manifest 贡献随 active/pending/disable/reload 自动装卸；external 原生回调抛 `PluginVisibilityError(VISIBILITY_UI_DENIED)`；`getPluginApi().ui`、调试 API `slots()/slot()/contributions()` |
| `src/plugin/tweb/uiSlotsBridge.ts` / `UISlotSolid.tsx` / `themeSlotTokens.ts` | 无 Cordis 运行时桥、Solid 响应式 accessor/`UISlotFirst`/`renderSolidSlotNode`、主题变量应用与移除 |
| `src/components/chat/messageRender.ts` / `bubbles.ts` | 气泡时间/编辑导入徽标/浏览数/状态/回复数与 `bubble.parts`/`bubble.after` 接入；未加载宿主或插件禁用/失败时走原逻辑 |
| `src/components/richMessageInput/toolbarSlots.ts` + `toolbar.ts` | 编辑器底部工具栏按钮按 key 走 `composer.toolbar`（`hiddenKeys` 可隐藏），`composer.toolbar.extra` 追加额外按钮 |
| `src/components/sidebarLeft/tabs/settings.tsx` | `settings.page` language/shortcuts 行与 `sidebar.section` help 分区 keyed slot + 原 Solid JSX 回落 + 额外 key 追加 |
| `src/helpers/themeController.ts` | `applyTheme` 末尾应用 `theme.tokens` 贡献（禁用/重载后下一次应用移除旧键） |
| `src/tests/pluginUI.test.tsx` / `pluginUIToolbar.test.ts` / `bubbleImportedForward.test.ts` | P2a 新增 19 + 2 + 2 条测试（slot 排序/启停/失败回落/权限/声明式安全/Solid 热更新/主题变量/真实 `MessageRender`+`ChatBubbles` 集成） |

验证（2026-12-19）：`pluginUI` 19/19 + `pluginUIToolbar` 2/2 + `pluginKernel` 24/24 + `pluginServices` 9/9 + `pluginP15` 27/27 + `solidMessageText`/`solidMessageBody` 53/53 + `bubbleImportedForward` 4/4 = **138/138 通过**；隔离 `tsc --noEmit` **0 error**。P2b 外部插件沙箱运行时已在其后落地（见下）。

### P2b 已落地：外部插件最小运行时 P4a MVP（2026-12-19）

外部插件以 `external` visibility 的 Host Adapter 插件接入同一 Cordis 装配系统，但代码只在 QuickJS（优先专用 Worker）中运行；完整架构图、manifest/SDK、权限模型、限额、示例加载、安全边界与验证记录见 **`docs/plugin-p2b-external-runtime.md`**。

| 路径 | 作用 |
|---|---|
| `src/plugin/sdk/external/*` | 外部 manifest/package/SDK 类型、封闭 capability 目录（resource/operation/scope + 永久禁止表）、声明式 UI schema 严格校验、manifest 校验（拒绝信任字段/`native`/regex/未声明贡献权限） |
| `src/plugin/runtime/external/*` | `ExternalPluginRuntime`、Host Adapter（Cordis 生命周期/权限门控贡献/渲染器/最小 DTO/降级）、Capability Broker（逐次重检 + grant epoch + 禁止方法）、限额 KV、QuickJS-in-Worker 引擎（`@telegram/widget-sandbox-quickjs`）、Worker 协议与主线程硬杀、本地包与 P4b 验签扩展位 |
| `src/plugin/host.ts` / `types.ts` / `hostLike.ts` / `index.ts` | `externalRuntime` 选项、`externalPlugins` 启动加载、`getExternalRuntime()`、`unregisterPlugin`、UI slot action 转发、调试 API `__twebPlugins.external`、导出外部 SDK/runtime |
| `src/plugin/tweb/externalRuntimeBridge.ts`、`src/components/richMessageInput/toolbarSlots.ts` / `toolbar.ts` | 工具栏外部命令桥：`externalCommandButton` host 组件、`ChatInputEditor.getSelectedText()` 选中快照、`tweb-external-command-result` 声明式卡片容器 |
| `examples/external-plugins/word-count/`、`message-card/`、`README.md` | 两个本地包示例：选中文字→工具栏动作→字数统计卡片；命中 `/todo ` 消息→声明式卡片（按钮只派发事件，不自动发消息） |
| `src/tests/pluginExternalSdk.test.ts`、`pluginExternalRuntime.test.tsx` | 11 条 SDK/权限/配额/校验单测 + 15 条运行时/示例/Worker/隔离/超时崩溃 OOM/降级/加载集成测试 |
| `docs/plugin-p2b-external-runtime.md` | 本文档 |

验证（2026-12-19）：`pluginExternalSdk` 11/11 + `pluginExternalRuntime` 15/15 + 既有 7 个回归文件 134/134 = **160/160 通过**；隔离 `tsc --noEmit` **0 error**。

### P3a 已落地：真实业务领域服务插件化（2026-12-19）

在 P1 的 Service Definition / Provider / Consumer 模式上继续拆出 9 个可独立启停的真实业务领域服务插件：`svc.media`（`media.cache`）、`svc.stickers`（`sticker.sets`）、`svc.search`（`search.global`）、`svc.stories`（`stories.core`）、`svc.calls`（`calls.core`）、`svc.notifications`（`notify.core`）、`svc.drafts`（`msg.drafts`）、`svc.filters`（`dialog.folders`）、`svc.contacts`（`user.contacts`）。每个插件均为 `trusted`，inject P1 的 `app.*` 核心服务；实现复用 tweb 既有 helpers（下载选项、贴纸集、故事隐私/链接/轮询、搜索类型、草稿相等、文件夹排序/归档、通知当前聊天判定）并加入缓存/去重/并发/节流/状态机/持久化/失败降级；新增 external 声明式 UI 插件 `ui.settings.domains`（`settings.page` key `domains`）显示领域插件状态与禁用降级提示。完整清单、依赖图、启停方式、测试结果与遗留见 **`docs/plugin-p3a-domains.md`**。

| 路径 | 作用 |
|---|---|
| `src/plugin/services/defs/media.ts` 等 9 个领域定义 + `defs/domains.ts` | 9 个领域 Service Definition（token、接口、方法清单、trusted/inject 元数据）与 `DOMAIN_SERVICE_TOKENS/PLUGIN_IDS/Map` 聚合 |
| `src/plugin/domains/*.ts` | 9 个领域真实实现 + `shared.ts`（LRU+TTL、并发限制、in-flight、存储/manager 安全解析、持久化） |
| `src/plugin/plugins/domains/*.ts` | 9 个 Provider 插件（`svc.*`，order 40–48）与通用工厂；manifest/provides/inject、自动 `getRootScope` + storage 注入、fiber dispose |
| `src/plugin/config.ts` / `plan.ts` / `visibility.ts` / `plugins/index.ts` | 默认配置行、`minimal` 禁用、新增 `domains` bundle、`media` bundle 更新、trusted 可见性表、BUILTIN_PLUGINS 接入（a2ui 之后、UI 之前） |
| `src/plugin/plugins/ui/domains.ts` + `settings.tsx` + `tweb/domainStatusBridge.ts` | `ui.settings.domains` 声明式 UI 插件（settings.page key `domains`）与状态桥：显示 `9/9 active` 或 `7/9 active · 2 disabled` 降级提示 |
| `src/tests/pluginP3a.test.tsx` | 19 条 P3a 领域/降级/依赖级联/UI 联动测试 |
| `docs/plugin-p3a-domains.md` | P3a 文档（插件清单、依赖图、启停、测试、遗留） |

验证（2026-12-19）：`pluginP3a` 19/19 + 既有 10 个回归文件 164/164 = **183/183 通过**；隔离 `tsc --noEmit` **0 error**（临时 tsconfig + 类型 stub，提交前已清理）。

### P3b 已落地：UI 面板插件化与插件中心 / 权限管理（2026-12-19）

在 P2a UI slot 与 P2b 外部运行时上完成两部分：7 个代表性 UI 区域（设置页分类/分区、表情贴纸选择器标签、聊天顶栏工具、左侧栏工具菜单、右侧资料面板头部操作、弹窗关闭按钮）拆为 7 个新 slot（`settings.subtab`/`settings.section`/`emoticons.tabs`/`chat.topbar.tools`/`sidebar.menu`/`profile.actions`/`popup.closeButton`）与 14 个内置可启停 UI 插件，全部 external 声明式 + 宿主桥接组件，默认全开与原界面一致、禁用/`show:false`/出错回落原实现；新增插件中心面板（设置页「Plugin Center」条目或 `__twebPlugins.openPluginCenter()`），展示内置/外部插件状态与 `ResolvedPluginPlan` 诊断/来源，通过既有配置 patch 层持久化启停并支持重载，外部权限经 Capability Broker 显式确认授予/撤销（绝不自动授予，撤权即时失效），支持本地外部包 JSON 安装（`grantedPermissions: []`）与卸载。完整清单、接入点、权限/持久化决策与验证见 **`docs/plugin-p3b-ui-panels-plugin-center.md`**。

| 路径 | 作用 |
|---|---|
| `src/plugin/ui/types.ts`、`src/plugin/tweb/uiPanelSlots.ts`、`uiSlotsBridge.ts` | 7 个新 slot 定义与上下文；keyed slot 节点/原始值解析与 fallback helper；`resolveSlotFirstRaw` |
| `src/plugin/plugins/ui/panels.ts`、`pluginCenter.ts`、`ids.ts`、`index.ts` | 14 个 P3b 内置 UI 插件（settings subtab/section、emoticons tabs、chat topbar、sidebar menu、profile actions、popup close、pluginCenter 入口） |
| `src/plugin/host.ts`、`boot.ts` | `refreshPlan()`、`setPluginEnabled()`（持久化 patch + plan 同步）；`__twebPlugins.openPluginCenter()` |
| `src/plugin/tweb/pluginCenterModel.ts`、`PluginCenter.tsx`、`pluginCenterLauncher.tsx` | 插件中心数据模型与动作（启停/重载/授权撤销/本地包安装卸载）、Solid 面板与模态 launcher |
| `src/components/sidebarLeft/tabs/settings.tsx`、`emoticonsDropdown/index.ts`、`chat/topbar.ts`、`sidebarLeft/index.ts`、`sidebarRight/tabs/sharedMedia.tsx`、`popups/indexTsx.tsx` | 7 个 UI 区域接入点（原实现为 fallback） |
| `src/tests/pluginP3b.test.tsx` | 7 条 P3b slot/面板/插件中心/权限/持久化测试 |
| `docs/plugin-p3b-ui-panels-plugin-center.md` | P3b 文档 |

验证（2026-12-19）：`pluginP3b` 7/7 + 既有 11 个回归文件 183/183 = **190/190 通过**；隔离 `tsc --noEmit` **0 error**（临时 tsconfig/stub 提交前已清理）；UI 接入文件隔离类型检查 0 新增错误（整图余 5 条既有无关错误）。

### P4b 已落地：持久化、外部 UI 权限映射、包完整性与静态签名索引（2026-12-19）

在 P2b 外部运行时与 P3b 插件中心之上收尾生态与可验证性，完整设计/验证见 **`docs/plugin-p4b-ecosystem.md`**：

- **持久化**：新增 `src/plugin/runtime/external/persistence.ts`（IndexedDB `tweb-external-plugins`：packages/kv/meta；不可用时自动降级 localStorage；Memory 测试实现）；`ExternalKVStore` 支持变更监听与配额重检 hydrate；`ExternalPluginRuntime` 安装/替换/授权/卸载写入持久化、启动 `restorePersisted()` 恢复包+授权+KV；`boot.ts` 默认注入 Auto 持久化，`tweb.plugins.config` patch 持久化保持不变。
- **外部 UI 权限映射**：`permissions.ts` 新增 `ui.slot:emoticons` / `ui.slot:topbar` / `ui.slot:sidebar` / `ui.slot:profile` / `ui.slot:popup`；`settings.subtab`/`settings.section` 沿用 `ui.slot:settings`；`manifest.ts` 校验 keyed slot 必需 key；HostAdapter 只允许声明式 schema，host 组件仍限 `composer.toolbar.extra`；默认零贡献、按能力门控、撤销重载即注销。
- **完整性与静态签名索引**：新增 `src/plugin/ecosystem/{signature,staticIndex,pluginIndexManager}.ts`（WebCrypto Ed25519 验签、静态索引严格格式/URL 解析/防 sequence 回滚/撤回、SHA-256 校验、安装/更新/防降级/同版本冲突/新增权限重新授权/失败原子恢复/上一安全版本持久化回滚/`syncFromIndex` 撤回卸载；`__twebPlugins.external.index.*` 调试 API）。
- **真实构建修复 + E2E**：修复生产构建 worker 打包（`workerTransport.ts` 字面量 `new Worker(new URL(...))`；`quickjsEngine.ts` 静态导入 QuickJS FFI/Emscripten 消除 worker 循环 chunk/重复求值）；新增 `scripts/plugin-e2e.mjs`（真实 Chromium：boot/列表/启停/`?plugins=-ui.bubble.time`/`?plugins=0`/插件中心/word-count 安装授权执行/真实 IndexedDB 刷新恢复包+KV/URL 签名索引+P3b slot 门控），结果 `docs/plugin-p4b-e2e-results.json` 与截图；新增 `src/tests/pluginP4b.test.tsx` 11 条测试。
- **CI**：`.github/workflows/plugin-ci.yml`（scss-types → 全量 tsc → 13 个插件相关 vitest 文件 → vite build → check-bundle）。
- **验证**：`pluginP4b` 11/11 + 既有 12 个回归文件 190/190 = **201/201 通过**；全量 `tsc --noEmit` **0 error**；`vite build` 成功；真实 Chromium E2E 通过（49 内置插件、3 外部插件、0 page/console error）。

### P5.1 已落地：细粒度领域服务与 UI 部件插件化（2026-12-19）

P5（「完成插件化」）第一批，完整清单/配置/测试与边界见 **`docs/plugin-p5a-finer-plugins.md`**，总计划/验收标准/剩余清单见 **`docs/plugin-p5-plan.md`**：

- **28 个细粒度领域服务插件（trusted，`svc.*`）**：`src/plugin/services/defs/fine.ts` 定义 `file.docs`/`file.photos`/`file.web`/`file.downloads`/`file.uploads`、`chat.rights`/`chat.communities`、`msg.utils`/`msg.reactions`/`msg.polls`/`msg.rich`/`msg.translation`、`privacy.rules`/`gift.utils`/`bots.util`/`inline.bots`/`attach.menu`/`news.core`/`pay.util`、`text.utils`/`emoji.text`/`theme.utils`/`ui.shortcuts`/`settings.search`、`peer.utils`/`dialog.utils`/`user.utils`/`search.index`；`src/plugin/domains/fine/{files,chats,messages,misc}.ts` 复用 tweb 真实 helpers（docs/photos/webFiles/webDocs/chats/communities/messages/reactions/polls/richMessage/privacy/gifts/payments/bots/inlineBots/attachMenuBots/news/peers/dialogs/users + 文本/Emoji/主题/快捷键/设置搜索/搜索索引/翻译）并加缓存、并发队列、去重、持久化、事件与安全降级；`src/plugin/plugins/domains/fine.ts` 提供 28 个 Provider 插件（order 60–87），`fine-domains` bundle，`minimal` 全禁用，`DEFAULT_PLUGIN_CONFIG` 自动追加。
- **7 个新 UI slot + 27 个 UI 部件插件（external 声明式）**：`dialog.badges`（10 个会话列表徽标/置顶胶囊/拖动图标插件）、`sidebar.header.actions`（tools/update/emojiStatus/lock/newsToggle）、`sidebar.newChatButton`、`settings.versionButton`、`profile.closeButton`、`popup.title`、`composer.actionButtons`（emoji/gift/scheduled/replyMarkup）；扩展 `chat.topbar.tools`（back/call/groupCall/groupCallMenu）与 `settings.page`（devices）。接入点：`dialogElement.ts`、`sidebarLeft/index.ts`、`settings.tsx`、`sharedMedia.tsx`、`popups/indexTsx.tsx`、`topbar.ts`、`chat/input.ts`（原实现均为 fallback，按钮改为可空并有守卫；`show:false` 可隐藏）。
- **测试/验证**：新增 `src/tests/pluginP5a.test.tsx`（13 条）与 `src/tests/pluginP5aUI.test.tsx`（6 条）；15 个插件相关测试文件 **220/220 通过**（P4b 基线 201 + 19）；全量 `tsc --noEmit` **0 error**；`vite build` 成功（`copyPublicDir:false`）+ `check-bundle-mangling` 通过；`docs/plugin-p5a-finer-plugins.md` / `docs/plugin-p5-plan.md` 落地。
- **数字**：内置 active 插件 **104**（app-bridge 1 + P1 9 + 渲染器 3 + P3a 9 + P5.1 领域 28 + UI 54）；领域服务 token **46**（trusted）；UI slot **27**；P5.2–P5.5 阶段与剩余未拆清单在 `docs/plugin-p5-plan.md`。

### P5.2 已落地：消息渲染管线全覆盖（128 个内置插件 / 49 个 UI slot，2026-12-19）

完整清单/接入点/配置/测试与边界见 **`docs/plugin-p5b-message-render.md`**，机器可统计覆盖见 **`docs/plugin-p5-coverage.md`** + `docs/plugin-p5-coverage.json` + `scripts/plugin-coverage.mjs`：

- **20 个消息部件 UI 插件（external 声明式）**：`ui.bubble.reply/forward/media/sticker/roundVideo/poll/botKeyboard/dice/geo/webpage/service/reactions/gift/richMessage/avatar/sender/scheduledBadge/comments/pinnedBadge`、`ui.date.separator`；对应 20 个新 `first` slot（`bubble.*` + `date.separator`），全部接入真实渲染路径（`bubbles.ts` `renderMessage`/媒体分支/服务分支/转发-发送者-头像/`createDateBubble`/`setBubblePinned`/`appendReactionsElementToBubble`，`messageRender.ts` `setReply`/`setTime`/`renderReplies`，`solidMessageBody.tsx` Solid `RichMessageSlotHost`）。默认全开时 host 组件显式委托原构建器（DOM 一致），禁用/出错回落原实现，`show:false` 隐藏，自定义声明式贡献替代。
- **2 个通用 slot**：`message.parts`（list，富上下文，renderMessage 末尾）、`message.shell`（first，renderMessage 开头外壳接管/隐藏，默认无内置插件）。
- **4 个消息渲染器插件**：`renderer.code-highlight`（Prism/`codeLanguages` + 安全净化 + 长度/行数预算）、`renderer.instant-view`（`cached_page` 块预览，默认 opt-in）、`renderer.quote`（`richQuote` 归一化，优先级低于 markdown）、`renderer.placeholder`（可配置超大消息占位，默认不匹配）；注册到 `messageRenderers`，现有 markdown/latex/a2ui/external 不破坏。
- **`MessageRenderContext` 扩展**：只读 `entities/media/attachments/peer/richMessage/chatType/isOut/date/views`，`buildMessageRenderContext` 统一构造；`PluginMessageMount` 媒体/富消息空文本也可进入候选链。
- **配置/计划**：`RENDERER_PLUGINS` 加入 `BUILTIN_PLUGINS` 与 `DEFAULT_PLUGIN_CONFIG`；`renderers` bundle；`minimal` 禁用；新 UI 插件在 `UI_PLUGIN_IDS` 字母序 74 项；新 slot 默认 external 未映射外部包权限（沿用默认拒绝）。
- **验证**：新增 `pluginP5b.test.tsx`（30 条）+ `pluginP5bRenderers.test.ts`（12 条）；插件相关 17 文件 **262/262** 通过；全量 tsc 0 error；vite build 成功 + `check-bundle-mangling` 通过；`scripts/plugin-coverage.mjs` 输出 128 active / 49 slots / 46 覆盖行 0 未分类。

### P5.3 已落地：剩余 UI 大区域插件化（197 个内置插件 / 55 个 UI slot，2026-12-19）

完整清单/接入点/配置/测试与剩余见 **`docs/plugin-p5c-ui-areas.md`**、**`docs/plugin-p5-plan.md`**，机器覆盖见 **`docs/plugin-p5-coverage.md`**：

- **6 个新 keyed UI slot（external 声明式，默认未映射外部包权限）**：`sidebar.tab`（设置/侧栏子页内容宿主）、`popup.body`（弹窗主体）、`composer.attachMenu`（输入栏附件菜单项）、`mediaViewer.toolbar`（媒体查看器工具栏按钮）、`emoticons.tabContent`（表情/贴纸/GIF 面板内容）、`chat.contextMenu.item`（消息上下文菜单操作项）。
- **69 个 external 声明式 UI 区域插件**（`src/plugin/plugins/ui/p5c.ts`）：19 个设置子页（general/notifications/data/privacy/language/experimental/activeSessions/webSessions/passkeys/shortcuts/stickers/speakers/folders/editProfile/chatBackground/powerSaving/privacyMessages/quickReaction/twoStep）、13 个弹窗主体（forward/pickUser/chooseGift/chooseStory/linkQrCode/payment/stars/sendGift/giftPremium/stickers/createPoll/reportAd/storyViewers）、13 个附件菜单项（media/audio/document/music/location/article/collage/slideshow/editMedia/giftPremium/sendMoney/poll/checklist）、8 个媒体查看器工具栏按钮（edit/delete/forward/copy/download/rotate/zoomin/close）、3 个面板内容容器（emoji/stickers/gifs）、13 个消息菜单操作项（reply/quote/edit/copy/save/translate/pin/unpin/download/forward/report/delete/select）。
- **真实接入**：`scaffoldSolidJSTab.tsx`（`renderSolidJSTab(..., slotKey)` + `TabSlotHost`）、`popups/indexTsx.tsx`（`PopupElement.popupKey` / `PopupContextValue.popupKey` + `PopupElement.Body`）、`chat/input.ts`（`applyAttachMenuSlots`）、`mediaViewer/base.ts`（`resolveMediaViewerToolbarButton`）、`emoticonsDropdown/index.ts`（`resolveEmoticonsTabContent`）、`chat/contextMenu.ts`（`localName` 13 项 + `applyContextMenuItemSlots`）；辅助桥 `src/plugin/tweb/p5cIntegrations.ts`；`renderSolidSlotNode` 支持多根片段。
- **语义**：默认全开 host 委托原实现（原 tab 组件/弹窗 children/菜单选项对象/ButtonIcon/tab.container/DOM 不变）；禁用/未加载/出错回落原 UI；`show:false` 隐藏；新 slot 对外部包默认拒绝（未新增权限映射）。
- **验证**：新增 `pluginP5c.test.tsx`（6）+ `pluginP5cUI.test.tsx`（3）= 9 条；插件相关 19 文件 **271/271** 通过；全量 tsc 0 error；`vite build` + `check-bundle-mangling` 通过；`scripts/plugin-coverage.mjs --strict` 通过（54 行：P5.2 46 + `p5c-ui` 8）；真实 Chromium E2E 验证 197 active / 55 slots / 6 新 slot / P5c URL 禁用贡献回收，0 page error（`docs/plugin-p4b-e2e-results.json`）。
- **数字**：内置 active **197**（1 app-bridge + 46 services + 7 renderers + 143 UI），UI slot **55**，服务 token 46，渲染器 7。

### P5.4 已落地：剩余 UI 区域插件化（269 个内置插件 / 73 个 UI slot，2026-12-19）

完整清单/接入点/配置/测试与剩余见 **`docs/plugin-p5d-ui-remaining.md`**、**`docs/plugin-p5-plan.md`**，机器覆盖见 **`docs/plugin-p5-coverage.md`**：

- **18 个新 keyed UI slot（external 声明式，默认未映射外部包权限 `requiredPermissionForUISlot === null`）**：`mediaEditor.tabs`、`mediaEditor.topbar`、`pdfViewer.toolbar`、`stories.viewer.action`、`call.control`、`groupCall.control`、`wallet.menu`、`wallet.section`、`mediaPeek.kind`、`passcodeLock.action`、`memberTag.field`、`folderTags.tag`、`chatTips.card`、`forumTab.menu`、`news.action`、`premium.section`、`profile.field`、`richMessageInput.topbar`。
- **72 个 external 声明式 UI 插件**（`src/plugin/plugins/ui/p5d.ts`）：媒体编辑器标签 5 + 顶栏 4、PDF 查看器 4、故事查看器菜单 6、通话控件 6、群通话控件 4、钱包主屏菜单 5 + 区块 3、媒体按住预览类型 4、锁屏操作 2、成员标签 2、文件夹标签 2、聊天提示卡片 3、论坛/社群菜单 4、新闻入口/菜单 5、Premium 区块 2、资料页字段 3、富消息顶栏 3、既有 `popup.body` 新增 5 个弹窗主体（ageVerification/birthday/boost/editMemberTag/contactDetails）。
- **真实接入**：`mediaEditor/tabs/tabs.tsx`、`mediaEditor/topbar.tsx`、`pdfViewer/index.tsx`、`stories/viewer.tsx`、`call/index.tsx`、`groupCall/index.tsx`、`wallet/screens/main.tsx`、`mediaPeek/index.tsx`、`passcodeLock/passcodeLockScreen.tsx`、`memberTag/memberTagEditor.tsx`、`folderTags/dialogFolderTags.tsx`、`chatTips/index.tsx`、`forumTab/communityForumTab.tsx` + `groupForumTab.ts`、`news/menu.ts` + `headerToggle.ts`、`premium/promoSlide.tsx` + `popups/giftPremium.tsx` + `popups/boostsViaGifts.tsx`、`peerProfile.tsx`、`richMessageInput/index.tsx` + `toolbar.ts`、5 个弹窗文件；辅助桥 `src/plugin/tweb/p5dIntegrations.ts` + `src/plugin/tweb/P5dSlotHost.tsx`。
- **语义**：默认全开 host 委托原实现（原 DOM/菜单项对象/组件/行为不变）；禁用/未加载/出错回落原 UI；`show:false` 隐藏/移除或关闭该类型预览/字段；新 slot 不新增外部包权限映射。
- **验证**：新增 `pluginP5d.test.tsx`（9）+ `pluginP5dUI.test.tsx`（2）= 11 条；插件相关 21 文件 **282/282** 通过；全量 tsc 0 error；`vite build` + `check-bundle-mangling` 通过；`scripts/plugin-coverage.mjs --strict` 通过（73 行：P5.2 46 + P5.3 8 + P5.4 19）；真实 Chromium E2E 验证 269 active / 73 slots / 18 新 slot / 72 P5.4 插件 / P5d URL 禁用 19 个插件后 250 active 且各 slot 贡献减 1，0 page/console error（`docs/plugin-p4b-e2e-results.json`）。
- **数字**：内置 active **269**（1 app-bridge + 46 services + 7 renderers + 215 UI），UI slot **73**，服务 token 46，渲染器 7。

---

## 1. 设计原则

1. **内核极小、无特权**：内核只提供插件宿主 + 服务注册 + 事件 + 可逆 effect + 配置树；`app-bridge`、消息文本、Markdown/LaTeX/A2UI 都是插件。
2. **依赖单向**：`core ← services ← renderers/UI`，禁止 UI 反向 import 领域实现；跨层只通过 `ctx.inject` 的服务与类型化事件。
3. **褐地改造（绞杀者）**：老代码不改，先用懒代理把 `rootScope` / `managers` 暴露成服务；新扩展点先走插件链，默认回落旧实现。
4. **一切可撤**：插件的服务注册（`ctx.provide`）、事件监听（`ctx.on`）、样式、定时器、渲染器、副作用都挂在 Cordis fiber 上，`fiber.dispose()` 一次性撤销。
5. **配置即装配**：内置插件也通过配置树（bundle + profile + patch + URL 过滤）启停，而不是改代码。
6. **可测试、可回滚**：`?plugins=0` 一键回到原版启动路径；插件异常只影响自身，不拖垮 app。

---

## 2. 插件内核（已实现）

### 2.1 Cordis 4

- 依赖：`cordis@4.0.0-rc.15`（MIT，从 npm 安装；`cosmokit` 自动带入）。`@standard-schema/spec` 已是 tweb 既有依赖图的一部分。
- `src/plugin/host.ts` 使用真实 Cordis `Context`：
  - `ctx.provide(name, value)`：注册服务，fiber 卸载时撤销并通知依赖者。
  - `ctx.inject(deps, cb)` / 组件 `inject`：声明依赖；依赖缺失时 fiber 处于 `PENDING`，服务出现后自动激活。
  - `ctx.effect(setup)`：注册可逆副作用（样式注入、renderer 注册、清理回调）。
  - `ctx.on` / `ctx.emit` / `ctx.bail` / `ctx.serial` / `ctx.waterfall`：Cordis 事件语义（见 2.4）。
  - `ctx.use(component, config)`：挂载插件，返回可 `await` 的 `Fiber`；`fiber.dispose()` 是唯一卸载路径。
- 注意：npm 发布的 `cordis@4.0.0-rc.15` API 与仓库内某些研究用 vendored 构建略有差异（例如本版本用 `ctx.reflect` 服务表、事件别名是 `waterfall`/`serial`，没有 `cascade` 别名；同时保留 `internal/status` 事件）。内核只依赖两者共有的稳定 API，`host.listServices()` 对 `root.reflect` / `root[Context.services]` 做了兼容探测。

### 2.2 Manifest 与加载器

```ts
export type BuiltinPlugin = {
  manifest: {
    id: string;                 // 唯一 id，如 'markdown' | 'a2ui'
    name: string;
    version?: string;
    description?: string;
    inject?: string[];          // Cordis 依赖的服务名
    order?: number;             // 装载顺序
    tags?: string[];
    defaultConfig?: Record<string, any>;
    required?: boolean;         // 配置树不可关闭（app-bridge）
  };
  component: { apply(ctx, config): void } | ((ctx, config) => void);
  defaultConfig?: Record<string, any>;
};
```

`host.registerPlugin(plugin)` 校验 id 格式、去重、归一化组件；`host.boot()` 按 `order` 排序并读取配置树。

### 2.3 配置树 / Profile / Patch

`src/plugin/config.ts`：一个配置行 `{id, enabled?, disabled?, config?}`，按以下顺序叠加（后者覆盖前者）：

1. `DEFAULT_PLUGIN_CONFIG`（内置 bundle：`app-bridge`、`markdown`、`latex`、`a2ui`）
2. `window.__TWEB_PLUGIN_CONFIG__`（宿主页/部署 profile 注入）
3. `localStorage['tweb.plugins.config']`（用户 patch，可运行时改）
4. `host` 构造参数 `config`（测试/嵌入）
5. URL `?plugins=`：`0/off/false/no` 全关；`markdown,a2ui` 白名单；`1/all/on` 全开

每个插件的最终配置 = `manifest.defaultConfig` ← 配置行 `config`；`app-bridge` 会额外注入宿主的 `getRootScope`（测试可注入 fake rootScope）。

对应 DSH 的 profile/bundle/patch：默认配置 ≈ profile；内置行 ≈ bundle；`window` / localStorage 覆盖 ≈ `cordis.patch.yml`；`?plugins=` ≈ 命令行/环境覆盖。P0 是 JSON 行级合并；P1 可扩展成 DSH 的表达式/补丁层（见 §5）。

### 2.4 事件（按 Cordis 语义）

| API | 语义 | 测试覆盖 |
|---|---|---|
| `ctx.emit(name, ...args)` | 同步广播全部监听者；错误聚合成 `AggregateError` | ✅ |
| `ctx.bail(name, ...args)` | 顺序监听，首个返回非 nullish 的值短路 | ✅ |
| `ctx.serial(name, ...args)` | 异步版 bail（顺序 await 直到非 nullish） | ✅ |
| `ctx.waterfall(name, ...args, inner)` | 洋葱模型：监听者收到 `(...args, next)`，`next()` 进入下一个，返回值可包裹/转换 | ✅ |

内核声明的类型化事件（`src/plugin/events.ts`）：

- `tweb/plugin-loaded` / `tweb/plugin-unloaded` / `tweb/plugin-error`
- `tweb/a2ui-action`（A2UI 按钮/程序触发）
- `tweb/message-action`（插件请求回发聊天文本）

后续 P1 可扩展为 DSH 的三域：session 事实事件、agent/live 拦截事件、capability 事件（见 §3.4）。

### 2.5 服务桥（P0：`appBridgePlugin` 20 个 `app.*` + 4 个 `tg.*`；P1：拆为 9 个 `svc.*` 领域服务 + `app-bridge` 兼容别名）

> P1 更新：下表 9 个核心领域（`app.storage`/`app.network`/`app.state`/`app.settings`/`app.account`/`app.users`/`app.chats`/`app.messages`/`app.files`）现由 `plugins/services/*.ts` 独立 Provider 插件提供（token 名保持不变），`app-bridge` 只保留其余 legacy 服务与 `tg.*` 别名；`createAppServices()` 仍返回全部 24 项。详见 `docs/plugin-p1-services.md`。

安装后 `ctx.get('app.messages')` 等立即可用；每个 facade 都是**懒 Proxy**，调用时才解析 `rootScope.managers.<manager>`，因此在 `rootScope` 尚未挂载（启动早期）也不炸；manager 方法保持 tweb 原生异步 Proxy 语义（返回 Promise）。

| 服务名 | 背后对象 / 说明 |
|---|---|
| `app.rootScope` | `rootScope` 转发代理（`getMyId`、`getPremium`、`getConnectionStatus`、事件…） |
| `app.managers` | `rootScope.managers`（完整 TabManagers 代理） |
| `app.messages` | `appMessagesManager` |
| `app.chats` | `appChatsManager` |
| `app.users` | `appUsersManager` |
| `app.peers` | `appPeersManager` |
| `app.files` | `apiFileManager`（上传/下载） |
| `app.storage` | `localStorage` / `sessionStorage` 包装：`get/set/remove/getJSON/setJSON` |
| `app.network` | `getConnectionStatus()`、`isOnline()`、`invokeApi(...)`（经 `apiManager`） |
| `app.settings` | `appStateManager` + `getAll()` / `getSettings()` |
| `app.state` | `appStateManager` |
| `app.events` | `rootScope` 事件桥：`on` 返回 disposer、`once`、`emit`/`dispatchEvent` |
| `app.lang` | 当前语言、`format(key, ...args)`（懒 import `@lib/langPack`）、`getManager()` |
| `app.stickers` | `appStickersManager` |
| `app.notifications` | `appNotificationsManager` |
| `app.calls` | `appCallsManager` |
| `app.stories` | `appStoriesManager` |
| `app.theme` | `appThemesManager` |
| `app.account` | `appAccountManager` |
| `app.drafts` | `appDraftsManager` |
| `tg.rootScope` / `tg.managers` / `tg.events` / `tg.lang` | 上述 4 个的短命名别名 |

插件通过 `inject: ['app.messages']`（Cordis 支持带点的服务名，`ctx.get('app.messages')` 读取）即可消费；`app-bridge` 被禁用时依赖它的插件自动进入 `PENDING`，重新启用后自动恢复。P1 每个 `app.*` 会进一步拆成 Service Definition + 可替换 Provider（见 §3）。

### 2.6 消息渲染扩展点（核心扩展点）

注册 API：

```ts
// 在插件 apply(ctx, config) 内
const renderers = ctx.get('messageRenderers');
ctx.effect(() => renderers.register({
  id: 'my-renderer',
  pluginId: 'my-plugin',
  priority: 80,                         // 越高越先选；默认 0
  match: (rctx) => /.../.test(rctx.text), // 返回 truthy
  render: (rctx) => {
    // 返回 Node | string | {node, dispose} | Promise<...> | undefined（decline）
    return document.createElement('div');
  }
}), 'my-plugin:renderer');
```

- `MessageRenderContext`：`{text, message?, peerId?, mid?, messageId?, actions?}`。
- `actions.sendText(text, meta?)`：经 `app.messages.sendText({peerId, text})` 回发当前会话；同时发 `tweb/message-action` 事件；无 `peerId` 时只发事件。
- `renderer.render` 返回 `undefined/null` 会继续尝试下一个渲染器，最终回落 tweb 默认文本渲染。
- 渲染器选择顺序：`priority` 降序，同优先级按注册顺序。
- 生产接入点：`solidMessageText/index.tsx` 的 `SolidMessageTextBody`。仅当：
  1. 文本处于 `final`（流式阶段不抢跑，保留 reveal 动画/增量更新）；
  2. 插件内核已启动且存在候选 renderer；
  3. 渲染成功（异步 render 也支持，带 generation token 丢弃过期结果）；
  才用 `.tweb-plugin-message[data-plugin-renderer=...]` 容器替代 `SolidInlineText`。否则走原 `SolidInlineText`，默认行为与性能路径不变。
- 插件运行时启停会触发 `subscribePluginHost` → Solid 重新选择 → 已渲染消息自动切换回默认渲染或新插件渲染。
- 渲染输出由 `PluginMessageMount` 管理生命周期：文本变化重渲染、旧输出 `dispose()`、组件卸载清理、异步结果过期丢弃。
- 注意：插件渲染拿到的只有纯文本（`TextWithEntities.text`），**不包含 Telegram entities**；因此 Markdown/LaTeX/A2UI 只在匹配对应语法时接管消息，其他消息仍由 tweb 默认富文本渲染器处理。

P0 三个插件：

| 插件 id | priority | 匹配 | 实现要点 |
|---|---|---|---|
| `a2ui` | 100 | ```a2ui 围栏或 `{...a2ui...}` JSON | 解析 `createSurface/updateComponents/updateDataModel/deleteSurface`；组件子集 `Column/Row/Card/Heading/Text/Badge/Button/TextField/Divider/Progress`；JSON Pointer 数据绑定；按钮发 `tweb/a2ui-action` 并 `actions.sendText` 回传 `[A2UI:<surfaceId>] <name> <json>`；`a2ui` 服务（`listSurfaces/getSurface/updateSurfaceData/triggerSurfaceAction`）；上限 90 组件、深度 14；纯 DOM API，无 innerHTML；TextField 数字字段（原值 number 或 inputMode numeric/decimal/number）写回 JSON number，空/非法输入保留字符串；surface 按 messageId:surfaceId 隔离，缺 messageId 时按实例唯一 key/DOM id |
| `latex` | 80 | `$...$`、`$$...$$`、`\(...\)`、`\[...\]`、```latex/tex``` | 自定义分段器；用 tweb 既有 `loadTemml`（`window.temml` 或动态 import），传入 `throwOnError:false`、`maxExpandTokens:100000`、`maxNodes:4000`；加载前/失败保留源码显示 |
| `markdown` | 60 | 常见 Markdown 块/行内语法 | 自研行解析 + 行内扫描，全部 `createTextNode`/DOM API；原始 HTML 当文本；链接只允许 `http/https/mailto/tg`，外链 `target=_blank rel="noopener noreferrer nofollow"`；图片不加载远程资源；支持标题/粗斜体/删除线/代码/代码块/引用/列表/表格/分隔线/自动链接 |

三个插件都通过 manifest + 配置树注册；均可单独 `disable/enable`，并同步清理 `<style>`、renderer 注册与 `a2ui` 服务。

### 2.7 调试 API（`window.__twebPlugins`）

```js
__twebPlugins.list()                 // 插件列表（id/name/state/enabled/inject/error/missing/config…）
__twebPlugins.inspect('markdown')    // 单插件状态
__twebPlugins.enable('latex')        // 运行时装载
__twebPlugins.disable('markdown')    // 运行时卸载（验证可拆卸）
__twebPlugins.toggle('a2ui')
__twebPlugins.reload('markdown')     // 重新读取配置并重启 fiber
__twebPlugins.renderers()            // 按优先级列出 message renderer
__twebPlugins.services()             // 内核当前服务名列表
__twebPlugins.services('app.messages')
__twebPlugins.config()               // 配置树行
__twebPlugins.setConfig('markdown', {breaks: false}) // 合并配置并 reload
__twebPlugins.logs(50)               // 最近日志（环形缓冲 300 条）
__twebPlugins.emit('tweb/plugin-loaded', ...) // 手动发 Cordis 事件
__twebPlugins.help()
```

日志前缀 `[tweb-plugins]`；`?plugins=0` 时内核不加载、`window.__twebPlugins` 不存在。

---

## 3. 模块 → 插件完整拆分蓝图

### 3.1 拆分粒度与命名约定

- **Service Definition / Provider / Consumer** 三角色：
  - `def.*`：纯接口/类型包（如 `def.messages`），不含实现；
  - `svc.*`：服务实现/provider（如 `svc.messages.core`），`ctx.provide('msg.messages', impl)`；
  - `ui.*`：消费者/UI 插件（如 `ui.chat.bubble`），通过 `inject: ['msg.messages', 'chat.list', ...]` 接入。
- 领域服务对外暴露短服务名（如 `msg.messages`、`chat.chats`、`file.files`），P0 的 `app.*` 桥作为兼容适配器保留，最终等价于旧 manager 的服务名映射。
- 事件三域（对齐 DSH）：
  - `session/*`：持久事实（如 `message/sent`、`dialog/update`、`story/updated`）——日志/复盘/索引可订阅；
  - `live/*`：实时拦截/策略（如 `message/before-send`、`render/message`、`permission/check`）——bail/waterfall；
  - `cap/*`：能力（如 `fs/*`、`network/*`、`clipboard/*`、`audio/*`）——Provider 可替换、测试可 mock。
- 估算（细拆到 service/provider/consumer + UI slot 级）：**约 300 个插件**（内核 16 + 领域服务 114 + UI 170），与 DSH 的约 440 个 package 同一量级；其中 P0 实现 1 个桥插件 + 3 个渲染插件 + 内核内建能力。

### 3.2 内核 / 基础插件（16）

| 插件 | 职责 / 服务 / 事件 | 现状 |
|---|---|---|
| `core.plugin-host` | Cordis Context、fiber 生命周期、插件注册 | P0 ✅（宿主内建，非独立插件） |
| `core.services` | `provide/inject/get/set`、服务依赖重算 | ✅ 内建（Cordis） |
| `core.events` | `emit/bail/serial/waterfall`、类型化事件表 | ✅ 内建（Cordis） |
| `core.config` | 配置树/profile/patch 解析、行合并、URL 过滤 | ✅（`config.ts`） |
| `core.flags` | `?plugins=0` 等功能开关、实验性 flag 统一入口 | ✅（`flags.ts`，P1 并入 `Modes`） |
| `core.plugin-loader` | manifest 校验/注册、内置/外部插件装载 | ✅（`host.ts`） |
| `core.debug-api` | `window.__twebPlugins`、日志环形缓冲、help | ✅（`host.ts`） |
| `core.message-renderers` | 消息渲染器注册表/选择/回退 | ✅（`messageRenderers.ts`） |
| `core.app-bridge` | 旧全局到 `app.*` / `tg.*` 服务桥（兼容适配层） | P1 ✅（`appBridge.ts` 保留 legacy 别名；核心领域已拆到 `svc.*`） |
| `core.i18n` | I18n 语言包、`lang/*` 服务、动态文案事件 | P1（`app.lang` 已桥接） |
| `core.theme-tokens` | 主题 token/CSS 变量、`theme/*` 服务 | P1（`app.theme` 已桥接） |
| `core.storage` | localStorage/sessionStorage/IndexedDB/cache 抽象 | P1 ✅ 部分（`svc.storage` 提供 `app.storage`；IndexedDB/cache 抽象待 P2） |
| `core.worker-bridge` | mainWorker / SharedWorker / cryptoWorker / serviceWorker 消息端口 | P1 |
| `core.telemetry-logging` | 结构化日志、性能埋点、崩溃上报开关 | P1 |
| `core.hot-reload-devtools` | 开发模式 HMR、插件重载、slot 检查器 | P1–P2 |
| `core.permissions-sandbox` | 第三方插件 manifest 权限/沙箱（QuickJS/Worker） | P4 |

### 3.3 领域服务插件（按 `src/lib/appManagers` 273 文件归组，约 114 个）

top-level 60 个 manager + `utils/` 213 个文件（messages 46、chats 18、dialogs 15、peers 15、reactions 11、docs 11、gifts 8、richMessage 7、stories 7、stickers 6、photos 6、communities 7、privacy 3、payments 3、calls/rtmp 等）。按职责拆：

| 领域组 | 来源（manager / utils / lib） | 拆出插件（示例） | 数量 | 服务名（示例） |
|---|---|---|---|---|
| API / MTProto / apiUpdates | `apiManager`、`apiManagerMethods`、`apiUpdatesManager`、`networkerFactory`、`apiFileManager`、`lib/mtproto/*`、`lib/crypto/*`、`mainWorker` | `svc.api.core`、`svc.api.methods`、`svc.api.updates`、`svc.net.transport`（ws/http）、`svc.net.dc-config`、`svc.net.time`、`svc.auth.authorizer`、`svc.crypto.password`、`svc.crypto.worker`、`svc.files.transfer`、`svc.worker.port` | 11 | `api.*`、`net.*`、`crypto.*` |
| 账号 / 认证 / 验证码 / 状态 | `appAccountManager`、`appSeamlessLoginManager`、`appManagersManager`、`appStoragesManager`、`passwordManager`、`lib/accounts/*`、`lib/passcode/*`、`lib/storages/*` | `svc.account.core`、`svc.account.slots`、`svc.auth.login`、`svc.auth.seamless`、`svc.passcode`、`svc.state.app`、`svc.tabs`、`svc.storages`、`svc.managers.factory` | 9 | `acct.*`、`state.*` |
| 消息核心 / IDs / 草稿 / 反应 / 投票 / 翻译 / 流式 / 搜索 / 定时 / 回复 | `appMessagesManager`、`appMessagesIdsManager`、`appDraftsManager`、`appReactionsManager`、`appPollsManager`、`appTranslationsManager`、`utils/messages`（46）、`utils/messageId`（5）、`utils/richMessage`（7） | `svc.messages.core`、`svc.messages.ids`、`svc.messages.drafts`、`svc.messages.reactions`、`svc.messages.polls`、`svc.messages.translations`、`svc.messages.streaming`、`svc.messages.scheduled`、`svc.messages.replies`、`svc.messages.search`、`svc.messages.pins`、`svc.messages.media`、`svc.messages.forwards`、`svc.messages.edit`、`svc.messages.rich-model`、`svc.messages.rich-render` | 16 | `msg.*` |
| 聊天 / 社群 / 频道 / 邀请 / 用户名 | `appChatsManager`、`appCommunitiesManager`、`appChatInvitesManager`、`appUsernamesManager`、`utils/chats`（18）、`utils/communities`（7） | `svc.chats.core`、`svc.chats.permissions`、`svc.chats.participants`、`svc.communities`、`svc.chats.invites`、`svc.usernames`、`svc.channels` | 7 | `chat.*` |
| 用户 / 联系人 / Peers / 资料 / 机器人 / 商业 / 附件菜单 / Widget | `appUsersManager`、`appPeersManager`、`appProfileManager`、`appBotsManager`、`appBusinessManager`、`appAttachMenuBotsManager`、`appWidgetsManager`、`utils/users`（3）、`utils/peers`（15） | `svc.users`、`svc.peers`、`svc.profiles`、`svc.contacts`、`svc.bots`、`svc.inline-bots`、`svc.attach-menu`、`svc.business`、`svc.widgets`、`svc.peer-settings` | 10 | `user.*`、`peer.*` |
| 故事 / 新闻 | `appStoriesManager`、`appNewsManager`、`utils/stories`（7）、`lib/stories` 辅助 | `svc.stories.core`、`svc.stories.viewer-state`、`svc.stories.albums`、`svc.stories.stealth`、`svc.news` | 5 | `stories.*`、`news.*` |
| 文件 / 文档 / 图片 / WebDocs / 网页 / 上传下载 / 音乐 / 转写 | `appDocsManager`、`appPhotosManager`、`appWebDocsManager`、`appWebPagesManager`、`appAvatarsManager`、`appSavedMusicManager`、`appTranscriptionModelsManager`、`utils/docs`（11）、`utils/photos`（6）、`utils/download`（2）、`utils/webFiles`（2）、`lib/files/*` | `svc.files.core`、`svc.files.docs`、`svc.files.photos`、`svc.files.webdocs`、`svc.files.webpages`、`svc.files.avatars`、`svc.files.uploads`、`svc.files.downloads`、`svc.files.audio`、`svc.files.transcription`、`svc.files.music`、`svc.files.ref-cache` | 12 | `file.*` |
| 贴纸 / Emoji / GIF / 自定义 Emoji | `appStickersManager`（+utils 6）、`appEmojiManager`、`appGifsManager`、`lib/customEmoji/*`、`lib/lottie/*` | `svc.stickers.sets`、`svc.stickers.search`、`svc.stickers.favorites`、`svc.emoji`、`svc.custom-emoji`、`svc.gifs` | 6 | `sticker.*`、`emoji.*` |
| 通话 / 群通话 / RTMP / 会议 | `appCallsManager`、`appGroupCallsManager`、`utils/calls`、`lib/calls/*`、`lib/rtmp/*`、`components/conferenceCall`（服务侧） | `svc.calls.core`、`svc.calls.media`、`svc.calls.connections`、`svc.group-calls.core`、`svc.group-calls.participants`、`svc.rtmp`、`svc.conference` | 7 | `call.*` |
| 通知 / 推送 | `appNotificationsManager`、`pushSingleManager`、`lib/notifications/*` | `svc.notifications`、`svc.notifications.push`、`svc.notifications.settings` | 3 | `notify.*` |
| 设置 / AppConfig / 主题 / 语言包 / 推广 / 统计 | `appStateManager`（+utils state 2）、`appLangPackManager`、`appThemesManager`、`appPromoManager`、`appStatisticsManager` | `svc.settings`、`svc.config.app`、`svc.langpack`、`svc.themes`、`svc.promo`、`svc.statistics` | 6 | `settings.*`、`theme.*` |
| 支付 / Premium / 礼物 / Stars / 钱包 / Boost | `appPaymentsManager`（+utils payments 3）、`appGiftsManager`（+utils gifts 8）、`appWalletManager`、`appBoostsManager`、`lib/wallet/*`、`lib/tchart/*` | `svc.payments`、`svc.premium`、`svc.gifts.saved`、`svc.gifts.saved-star`、`svc.gifts.collectible`、`svc.stars.balance`、`svc.wallet.ton`、`svc.boosts` | 8 | `pay.*`、`gift.*`、`wallet.*` |
| AI / 语音 / 听写 | `aiTonesManager`（+utils 2）、`lib/dictation/*`、`appTranscriptionModelsManager` | `svc.ai.tones`、`svc.dictation`、`svc.ai.transcription` | 3 | `ai.*` |
| 对话框存储 / 过滤器 / 隐私 / 杂项 | `appPrivacyManager`、`utils/dialogs`（15）、`utils/privacy`（3）、`lib/storages/*`、`lib/tinyld/*` | `svc.dialogs`、`svc.filters`、`svc.privacy`、`svc.storages.indexeddb`、`svc.storages.cache`、`svc.storages.runtime` | 6 | `dialog.*`、`storage.*` |
| **合计** | 60 top-level managers + 213 utils 文件 | 114 个服务插件（含 def/provider 细分后可达 ~140） | **114** | |

每个服务的拆分模板（DSH Service Definition/Provider/Consumer）：

```ts
// def: 只声明接口（无运行时代码）
// svc: 提供默认 provider，可被另一个 provider 替换
export const inject = ['api.core', 'state.settings', 'net.transport'];
export function apply(ctx, config) {
  ctx.provide('msg.messages', createMessagesService(ctx));
}
// ui: 只 inject 服务，不直接 import appManagers
export const inject = ['msg.messages', 'chat.chats'];
```

### 3.4 UI 插件（按 `src/components` 1745 文件归组，约 170 个）

| UI 组 | 来源目录 / 文件 | 拆出插件（示例） | 数量 | 主要扩展点/依赖 |
|---|---|---|---|---|
| App shell / 路由 / 启动 | `config/app.ts`、`index.ts`、`pages/*`、`appNavigationController`、`singleInstance`、`lib/accounts/*` UI 入口 | `ui.shell.boot`、`ui.shell.router`、`ui.shell.single-instance`、`ui.shell.deactivated`、`ui.shell.auth-flow`、`ui.shell.im-bootstrap`、`ui.shell.passcode-lock`、`ui.shell.pdf-tab` | 8 | `ui.slots.root`、`shell.navigate`；依赖 `core.*` |
| 聊天视图 / 气泡 / bubbleParts | `components/chat/bubbles.ts`、`bubbleParts/*`、`solidMessageText/*`、`richMessage.tsx`、`bubbles/*` | `ui.chat.view`、`ui.chat.bubble-shell`、`ui.chat.bubble-text`（P0 接入点）、`ui.chat.bubble-media`、`ui.chat.bubble-service`、`ui.chat.bubble-reply-markup`、`ui.chat.bubble-poll`、`ui.chat.bubble-dice`、`ui.chat.bubble-gift`、`ui.chat.bubble-reactions`、`ui.chat.bubble-webpage`、`ui.chat.bubble-voice`、`ui.chat.bubble-round-video`、`ui.chat.date-separator`、`ui.chat.selection`、`ui.chat.context-menu`、`ui.chat.actions`、`ui.chat.background`、`ui.chat.theme`、`ui.chat.topic-thread`、`ui.chat.scheduled`、`ui.chat.pinned`、`ui.chat.comments`、`ui.chat.ai-send` | 24 | **P5.2 已覆盖**：20 个 `bubble.*`/`date.separator` UI slot 插件 + `message.parts`/`message.shell`；24 条蓝图状态见 `docs/plugin-p5-coverage.json` |
| 消息内容渲染器（renderer 插件） | `solidMessageText` 接入点 + `helpers/math` + `instantViewMath` + 媒体/网页/投票等现有渲染 | `renderer.text`（默认 tweb 富文本）、`renderer.markdown`、`renderer.latex`、`renderer.a2ui`、`renderer.code-highlight`、`renderer.instant-view`、`renderer.webpage`、`renderer.poll`、`renderer.media`、`renderer.sticker`、`renderer.reaction`、`renderer.location` | 12 | **P5.2 已覆盖**：新增 code-highlight / instant-view / quote / placeholder 渲染器；webpage/poll/media/sticker/reaction/location 以 `merged` 指向对应 `bubble.*` UI slot；状态见 `docs/plugin-p5-coverage.json` |
| 输入 / Composer / richMessageInput | `components/richMessageInput/*`、`components/chat/input.ts`、`inputEditor/*`、`attachMenuButton`、`autocomplete*`、`commandsHelper`、`aiEditor*` | `ui.composer.root`、`ui.composer.editor`、`ui.composer.markdown-toolbar`、`ui.composer.commands`、`ui.composer.autocomplete`、`ui.composer.attach-menu`、`ui.composer.emoji-button`、`ui.composer.voice-recorder`、`ui.composer.record-video`、`ui.composer.ai-editor`、`ui.composer.ai-send-flight`、`ui.composer.draft-sync`、`ui.composer.send-queue`、`ui.composer.shortcuts` | 14 | `ui.composer.toolbarSlot`、`composer/send`；依赖 `msg.messages`、`msg.drafts`、`chat.chats`、`file.*` |
| 左侧栏 SidebarLeft | `components/sidebarLeft/*`、`autonomousDialogList`、`folderTags` 部分 | `ui.sidebar-left.root`、`ui.sidebar-left.folders`、`ui.sidebar-left.dialog-list`、`ui.sidebar-left.dialog-item`、`ui.sidebar-left.search`、`ui.sidebar-left.archived`、`ui.sidebar-left.stories-bar`、`ui.sidebar-left.edit-folders`、`ui.sidebar-left.menu`、`ui.sidebar-left.profile-badge`、`ui.sidebar-left.contacts`、`ui.sidebar-left.animation-list` | 12 | `dialog.*`、`chat.*`、`stories.*`；`ui.sidebar.leftSlot` |
| 右侧栏 SidebarRight | `components/sidebarRight/*`、`forumTab`、`communities` 部分 | `ui.sidebar-right.root`、`ui.sidebar-right.profile`、`ui.sidebar-right.members`、`ui.sidebar-right.shared-media`、`ui.sidebar-right.stories`、`ui.sidebar-right.gifts`、`ui.sidebar-right.boosts`、`ui.sidebar-right.discussion`、`ui.sidebar-right.forum-tab`、`ui.sidebar-right.community`、`ui.sidebar-right.members-list`、`ui.sidebar-right.user-info` | 12 | `chat.*`、`user.*`、`stories.*`、`gift.*`；`ui.sidebar.rightSlot` |
| 弹窗 / 对话框体系 | `components/popups/*`（234 文件） | `ui.popups.manager`、`ui.popups.base`、`ui.popups.confirm`、`ui.popups.prompt`、`ui.popups.menu`、`ui.popups.edit-message`、`ui.popups.forward`、`ui.popups.delete`、`ui.popups.report`、`ui.popups.share`、`ui.popups.invite`、`ui.popups.qr`、`ui.popups.two-factor`、`ui.popups.passcode`、`ui.popups.settings`、`ui.popups.privacy`、`ui.popups.notifications`、`ui.popups.stickers`、`ui.popups.attach-menu-bot`、`ui.popups.bot-command`、`ui.popups.payment`、`ui.popups.gift`、`ui.popups.stars`、`ui.popups.wallet` | 24 | `popup.open/close`、`popup.slot`；依赖各领域服务；popup 插件按需懒加载 |
| 媒体查看 / 编辑 / PDF / 预览 | `components/mediaViewer/*`、`mediaEditor/*`、`pdfViewer/*`、`mediaPeek/*`、`stories` 预览 | `ui.media.viewer`、`ui.media.editor`、`ui.media.pdf`、`ui.media.peek`、`ui.media.cropper`、`ui.media.photo-editor`、`ui.media.video-editor`、`ui.media.audio-player`、`ui.media.voice-message`、`ui.media.gif-viewer` | 10 | `mediaViewer.open`；依赖 `file.*` |
| 故事 / Story viewer | `components/stories/*`、`stories` 相关 | `ui.stories.viewer`、`ui.stories.ring`、`ui.stories.editor`、`ui.stories.albums`、`ui.stories.reactions`、`ui.stories.privacy` | 6 | `stories.*`；`ui.stories.slot` |
| 通话 / 群通话 / 会议 UI | `components/call/*`、`groupCall/*`、`conferenceCall/*`、`rtmp/*` | `ui.calls.panel`、`ui.calls.group`、`ui.calls.conference`、`ui.calls.rtmp`、`ui.calls.devices`、`ui.calls.records` | 6 | `call.*`、`group-calls.*` |
| 设置分区 | `components/popups` 中 settings 分区、`components/passcodeLock`、`premium` 部分 | `ui.settings.root`、`ui.settings.general`、`ui.settings.privacy`、`ui.settings.notifications`、`ui.settings.data-storage`、`ui.settings.language`、`ui.settings.experimental`、`ui.settings.devices`、`ui.settings.about` | 9 | `settings.sectionSlot`；P0 可由 popup 插件承接 |
| 表情 / 贴纸 / GIF 下拉 | `components/emoticonsDropdown/*`、`lib/customEmoji` UI、`stargifts` 表情部分 | `ui.emoticons.dropdown`、`ui.emoticons.emoji-panel`、`ui.emoticons.sticker-panel`、`ui.emoticons.gif-panel`、`ui.emoticons.search` | 5 | `sticker.*`、`emoji.*`、`gif.*` |
| 文件夹 / 论坛 / 社群 / 提示 / 标签 | `folderTags/*`、`forumTab/*`、`communities/*`、`news/*`、`chatTips/*`、`memberTag/*` | `ui.folder-tags`、`ui.folder-picker`、`ui.forum-tabs`、`ui.communities`、`ui.news`、`ui.chat-tips` | 6 | `dialog.filters`、`chat.*` |
| 主题 / 壁纸 / 令牌 | `components/chat/bubbles/chatTheme.ts`、`chatBackground.tsx`、`helpers/themeController`、`scss/*` | `ui.theme.switcher`、`ui.theme.wallpaper`、`ui.theme.chat-bubbles`、`ui.theme.emojis` | 4 | `core.theme-tokens`、`theme.*` |
| 钱包 / Stars / 礼物 / Premium UI | `components/wallet/*`、`stars/*`、`stargifts/*`、`premium/*`、`components/star3D/*` | `ui.wallet`、`ui.stars.balance`、`ui.stars.topup`、`ui.gifts.saved`、`ui.gifts.collectible`、`ui.stargifts.viewer`、`ui.premium`、`ui.payments.form` | 8 | `pay.*`、`gift.*`、`wallet.*` |
| Widget / RTMP / 游戏 / AI 辅助 UI | `components/widgets`、`rtmp/*`、`star3D`、`components/chat/ai*`、`richMessageInput` AI | `ui.widget.viewer`、`ui.widget.sandbox`、`ui.rtmp.stream`、`ui.games`、`ui.ai.tones`、`ui.ai.compose` | 6 | `app.widgets`、`call.rtmp`、`games`、`ai.*` |
| 沙箱 / 开发工具 | `components/popupSandbox/*`、`bubbleSandbox/*`、`widgetSandbox/*`、`components/popups` dev | `ui.dev.popup-sandbox`、`ui.dev.bubble-sandbox`、`ui.dev.widget-sandbox`、`ui.dev.popup-gallery` | 4 | 仅 dev/preview 构建；依赖 `popups.manager`、fixtures |
| **合计** | 1745 个组件文件 | 约 170 个 UI 插件 | **170** | `ui.slots.*` + 领域服务 |

**UI 总计 170 + 领域服务 114 + 内核 16 ≈ 300 个插件。**

依赖方向（硬约束）：

```
core.* (host/config/events/i18n/theme/storage/flags/debug)
   ▲
services (svc.* / def.* : api, account, messages, chats, users, files, stickers, calls, ...)
   ▲
renderers / ui.* (ui.chat.*, ui.composer.*, ui.sidebar.*, ui.popups.*, ...)
```

- 禁止 `services` import `ui.*`；禁止 `ui.*` 直接 import `appManagers`/`rootScope`（只能用 `app.*` 过渡服务或新服务；P1 用 oxlint 自定义规则 + Cordis inject 检查）。
- 领域服务之间只通过服务名和事件通信；循环依赖在 P1 用依赖图脚本（tweb 已有 `scripts/graph.mjs` 的 SCC 检测思路）在 CI 拦截。

---

## 4. 与 DSH 的对照

| 维度 | DSH | tweb P0 现状 | 后续（P1–P4） |
|---|---|---|---|
| 内核 | Cordis 4（Context/Service/Events/Fiber/effect） | Cordis 4 npm 包 + `TwebPluginHost` 封装 | 保持；补 HMR/热重载 dev 插件 |
| 装配配置 | profile → bundles → `cordis.patch.yml`，可按行替换/禁用 | 配置树行 + window/localStorage/URL 五层合并；支持运行时 `setConfig`/`reload` | P1 加 YAML/TS 配置树与深合并/表达式；按 profile 选择 bundle（web/mobile/popup） |
| Service Definition / Provider / Consumer | 三责拆分，可换 Provider（fs/shell/llm/sandbox 等） | `app-bridge` 将旧全局懒代理为 `app.*`/`tg.*`；`messageRenderers` 已是 def+registry+consumer | 逐领域抽 `def.*`/`svc.*`，旧 manager 变成 adapter provider；核心域（api/messages/files/storage/settings）先拆 |
| 事件 | session（持久事实）/ agent（live 拦截）/ capability 三域；emit/waterfall/serial/bail | emit/bail/serial/waterfall + 5 个 `tweb/*` 事件 | 按 `session/*`、`live/*`、`cap/*` 三域命名并类型化；消息渲染选择走 `live/render` waterfall 辅助 |
| 可逆 effect | `ctx.effect`/fiber 卸载自动撤销 | ✅ `ctx.effect`、`ctx.provide`、`ctx.on`、样式注入、renderer 注册均可撤 | UI 插件生命周期统一走 fiber（含 Solid root dispose） |
| 插件管理器 / 运行时装卸 | `dsh plugin add`、扩展插件查看/装卸、运行时 mount/unmount | ✅ `window.__twebPlugins.enable/disable/toggle/reload/list`，测试覆盖运行时装卸与回落 | P2 做面板 UI/命令面板；P4 外部插件安装 |
| UI 扩展 | client 插件挂 slots，ui-* 插件即界面 | 已有 `messageRenderers` 渲染器链（文本/卡片）；组件层尚未 slot 化 | P1-P3 建立 `ui.slots`（sidebar/composer/settings/popup/message action） |
| 第三方扩展 | 内部/第三方同机制、manifest/权限/sandbox | 目前仅内置插件；manifest 校验已就绪 | P4 外部 manifest、权限声明、Worker/QuickJS 沙箱、签名/来源校验 |
| 包规模 | 约 440 package | 4 个内置插件 + 内核（1 个新依赖 cordis） | 目标 ~300 插件（本文 §3） |

---

## 5. 分阶段迁移顺序

### P0（本分支已完成）— 内核 + 消息渲染验证
- [x] `src/plugin/` Cordis 4 宿主、manifest/loader、配置树、flags、日志、调试 API
- [x] `app-bridge` 20 个 `app.*` + 4 个 `tg.*` 服务懒代理
- [x] `messageRenderers` 扩展点 + `solidMessageText` 最小接入（final 文本、默认回落、运行时切换）
- [x] Markdown / LaTeX / A2UI 三个内置插件，可独立启停
- [x] 24 个 vitest + 既有 53 个消息测试回归
- [x] 拆分蓝图（本文）

### P1 — 核心服务抽取 + UI slots 雏形（服务缝 ✅；其余顺延 P2）
- [x] 抽出核心 9 个 Service Definition 与 `svc.*` provider：`app.storage`、`app.network`、`app.state`、`app.settings`、`app.account`、`app.users`、`app.chats`、`app.messages`、`app.files`；`app-bridge` 成为 legacy adapter（旧代码不动）；剩余领域（`api.*` 细拆、`lang.*`、`stories.*` 等）留 P2–P3。
- [x] 服务插件默认经配置树启用，可单插件禁用/重载；`?plugins=-svc.messages`/`!id` 支持排除单个服务；Cordis `inject` 使依赖者进入 pending 并在恢复后自动激活；`svc.messages` 等下游依赖 `app.network`/`app.storage`（见 `docs/plugin-p1-services.md` 依赖图）。
- [x] `createAppServices()` 保留 P0 完整 24 项兼容工厂；`?plugins=0` 与旧 `rootScope`/`appManagers` 路径不变；P0 24 + 既有 53 + P1 9 测试通过。
- [ ] `rootScope` 事件桥按三域拆分（`session/*`、`live/*`、`cap/*`）；新增 `live/before-send`、`live/render-message` 等 waterfall 事件。
- [x] UI slots 核心协议与首批真实插件（P2a 已落地，见 `docs/plugin-p2a-ui-slots.md`）：`bubble.time/edited/views/status/replies`、`bubble.parts/after`、`composer.toolbar`、`sidebar.section`、`settings.page`、`theme.tokens` 等 13 个 slot + 12 个可启停内置 UI 插件；`sidebarLeft/Right`、`popup.provider` 等大面板迁移留 P2。
- [ ] 用 oxlint 自定义规则禁止新代码直接 import `rootScope`/`appManagers`；CI 依赖图 SCC 检查。
- [ ] 插件配置升级：`cordis.yml`/JSON 配置树 + profile bundle 文件；`plugin` 面板展示 `__twebPlugins`。

### P2 — Composer / Sidebar / Settings / Popups 插件化
- [x] P2a：UI slot 协议/权限/声明式渲染/Solid 绑定 + 12 个内置 UI 插件（气泡尾部元数据、工具栏按钮、设置行/帮助分区、主题变量），默认全开与原 UI 一致、禁用/失败回落原实现；文档 `docs/plugin-p2a-ui-slots.md`。
- [x] P2b：外部插件最小运行时（P4a MVP：Host Adapter + Capability Broker + Worker/QuickJS 沙箱、外部 SDK v0、本地包示例与测试），复用 P2a 声明式 schema/host 组件/`session/ui-action` 协议与 `VISIBILITY_UI_DENIED` 权限校验；文档 `docs/plugin-p2b-external-runtime.md`。市场/后端签名索引（P4b）留后续（已由 P4b 静态索引落地）。
- `ui.composer.*`（编辑器、工具栏、附件、命令/自动补全、语音、AI 编辑）按服务 + slot 拆（工具栏按钮已由 `composer.toolbar` slot 承接）。
- `ui.sidebar-left.*`（文件夹、会话列表、搜索）、`ui.sidebar-right.*`、`ui.settings.*`、`ui.popups.manager` 与弹窗按需懒加载插件。
- 完成 `messages` 子域拆分（ids/drafts/reactions/polls/translations/streaming/search/scheduled/replies/rich）。
- 性能：渲染器候选缓存（按 `text+pluginRevision`）、owner-scoped 选择、避免首屏 match 扫描；插件懒加载 chunk 预算。

### P3 — 其余领域 / 媒体 / 通话 / Stories / 商业化
- [x] P3a：真实业务领域服务插件化（9 个 `svc.*`：media/stickers/search/stories/calls/notifications/drafts/filters/contacts；trusted 服务 + 真实 helpers 桥接 + 缓存/去重/并发/节流/状态机/持久化/失败降级；`ui.settings.domains` 状态行与配置树禁用降级；`domains` bundle；19 条新测试，合计 183/183），详见 `docs/plugin-p3a-domains.md`。
- [x] P3b：UI 面板插件化与插件中心（7 个新 slot / 14 个内置 UI 插件覆盖设置页分类与分区、表情贴纸选择器标签、聊天顶栏工具、左侧栏菜单、右侧资料头部操作、弹窗关闭按钮；插件中心面板列出内置/外部插件状态与 `ResolvedPluginPlan` 诊断/来源，持久化启停/重载、外部权限显式确认授予/撤销、本地外部包安装卸载；7 条新测试，合计 190/190），详见 `docs/plugin-p3b-ui-panels-plugin-center.md`。
- [ ] 其余领域继续拆：`news.*`、`files.docs/photos/webdocs`、`bots/inline-bots/attach-menu`、`group-calls/rtmp/conference`、`payments/gifts/stars/wallet/boosts`、`games`、`ai.*`、`api.*` 细拆、`lang/themes` 等（P3a 已覆盖 media/stickers/search/stories/calls/notifications/drafts/filters/contacts）。
- UI 继续拆：`mediaViewer/mediaEditor/pdfViewer/mediaPeek`、`stories` viewer、`calls` UI、`folderTags/forumTab/communities/news`、`wallet/stars/gifts/premium`、`widgetSandbox`（`emoticonsDropdown` 标签、设置页分类/分区、聊天顶栏/左侧栏菜单/资料头部/弹窗关闭已在 P3b 插件化）。
- 每个 UI 插件提供 Solid root 生命周期挂点（`createRoot`/`dispose` 由 fiber 驱动）。

### P4 — 第三方插件生态（External Plugin Runtime & SDK）
- [x] P4a/P2b：外部插件最小运行时 MVP（manifest/SDK v0、默认拒绝的 capability 权限模型、Worker + QuickJS 沙箱、私有限额 KV/settings/少量事件、声明式 UI 边界、本地包安装、两个示例插件与 26 条新测试），详见 `docs/plugin-p2b-external-runtime.md`。
- [x] P4b：外部插件包 + 私有 KV 持久化（IndexedDB/localStorage，配额重检/隔离/卸载清理/跨重启恢复）、P3b 新 UI slot 窄权限外部声明式映射、SHA-256 + WebCrypto Ed25519 验签、静态签名索引（本地/URL 注入、安装/更新/防降级/同版本冲突/新增权限重新授权/原子失败恢复/上一安全版本回滚/撤回同步）、生产 worker 构建修复、真实 Chromium E2E（`scripts/plugin-e2e.mjs` + 结果/截图）、CI 工作流与 11 条新测试（合计 201/201），详见 `docs/plugin-p4b-ecosystem.md`；仍无市场后端/自动更新/遥测。
- [ ] P4c（可选）：市场/审核/配置同步后端、遥测开关；GPL 合规与 Telegram ToS 审查。
- 未开放且 v0 永久禁止：任意网络、消息发送、聊天历史、联系人、账号 session、DOM 访问、插件互调/动态安装。

### P5 — 完成插件化（总计划见 `docs/plugin-p5-plan.md`）
- [x] P5.1（本批）：基础与领域服务全覆盖 —— 28 个细粒度领域服务插件（`svc.docs/photos/web-files/downloads/uploads/chat-rights/communities/message-utils/reactions/polls/rich-message/translation/privacy/gifts/bots/inline-bots/attach-menu/news/payments/text-utils/emoji-text/theme-utils/shortcuts/settings-search/peers/dialogs/users-util/search-index`）+ 7 个新 UI slot / 27 个 UI 部件插件（会话列表徽标、侧栏头部操作、输入栏侧边按钮、设置设备行/版本按钮、资料关闭按钮、弹窗标题、顶栏返回/通话）+ `fine-domains` bundle + `pluginP5a`/`pluginP5aUI` 19 条测试（合计 220/220）+ 全量 tsc/build 通过；文档 `docs/plugin-p5a-finer-plugins.md`、`docs/plugin-p5-plan.md`。
- [x] P5.2：消息渲染管线全覆盖（20 个 `bubble.*`/`date.separator` UI 插件 + 4 个渲染器插件 + `message.parts`/`message.shell` + `MessageRenderContext` 扩展；active 104→128、slot 27→49；覆盖表 `docs/plugin-p5-coverage.json` + `scripts/plugin-coverage.mjs`；新增 42 条测试，17 文件 262/262；全量 tsc/build 通过；详见 `docs/plugin-p5b-message-render.md`）。
- [x] P5.3：剩余 UI 大区域全覆盖（6 个 keyed slot + 69 个 external 声明式插件：设置子页 19 / 弹窗主体 13 / 附件菜单 13 / 媒体查看器工具栏 8 / emoticons 内容 3 / 消息菜单 13；active 128→197、slot 49→55；覆盖表 54 行；新增 9 条测试，19 文件 271/271；全量 tsc/build/E2E 通过；详见 `docs/plugin-p5c-ui-areas.md`）。
- [x] P5.4：剩余 UI 区域插件化（18 个新 keyed slot + 72 个 external 声明式插件：媒体编辑器 9 / PDF 4 / 故事 6 / 通话 6 / 群通话 4 / 钱包 8 / mediaPeek 4 / 锁屏 2 / 成员标签 2 / 文件夹标签 2 / 聊天提示 3 / 论坛菜单 4 / 新闻 5 / Premium 2 / 资料页 3 / 富消息顶栏 3 / 弹窗主体 5；active 197→269、slot 55→73；覆盖表 73 行；新增 11 条测试，21 文件 282/282；全量 tsc/build/E2E 通过；详见 `docs/plugin-p5d-ui-remaining.md`）。
- [x] P5.5：总验收与收口（2026-12-19 完成，线上 Vercel 重新部署由主 agent 执行）—— 300 active 插件（+16 服务 +15 UI）、78 slots；全蓝图 coverage 300 行 0 警告；External SDK v1/示例/78 slot 权限审计（P5 新 slot 58 个全部 null 默认拒绝，修复 bubble.* 过宽映射）+ `pluginP5eSecurity` 4 条安全回归；性能报告 `docs/plugin-perf-report.md`（build/dist/runtime 全指标）；业务代码最小启动壳扫描 `docs/plugin-p5-shell-scan.md`（如实记录 59.1 万行残留与 345 处直接 rootScope import 差距；插件边界 0 直接引用）；插件测试 24 文件 310/310、全量 tsc 0 error、vite build + bundle check、真实 Chromium E2E 0 error；CI 更新。详见 `docs/plugin-p5-plan.md` P5.5 章节。

---

## 6. 风险与测试策略

### 6.1 风险

| 风险 | 说明 | 缓解 |
|---|---|---|
| SolidJS 生命周期 | tweb 自研 Solid 构建 + 组件大量使用 fine-grained reactivity、reveal 动画、滚动布局；插件 DOM 若脱离 owner 会泄漏或破坏布局 | 渲染器只返回 DOM/带 dispose 的输出，由 `PluginMessageMount` 统一挂载/卸载；实时同步用 generation token；P1 起 UI 插件用 `createRoot`/fiber 级 `onCleanup`；插件不接管流式 phase，只处理 `final` |
| 循环依赖 | 273 个 manager 相互引用、utils 交叉；UI 与 manager 强耦合 | `core←services←UI` 铁律；`def.*` 纯类型包；oxlint 禁止旧全局 import；`scripts/graph.mjs` SCC 检测；服务通过 Cordis `inject` 声明 |
| 性能 | 每条消息渲染前做匹配可能拖慢首屏/滚动；Cordis 内核 chunk 增大包体 | 热路径只 import `runtime.ts`（无 Cordis）；插件内核独立动态 chunk，`?plugins=0` 不下载；`final` 才匹配；插件内部缓存 parse 结果；`PluginMessageMount` 仅在命中时挂载；P1 增加渲染器按 text/revision 缓存与性能基准 |
| 包体积 / 上游合并 | 改上游文件越少越好；插件代码独立目录 | 仅改 `index.ts`（3 行 boot）、`solidMessageText/index.tsx`（一个 Show 分支 + 类型）、`solidMessageBody.tsx`（传 `message` prop）；其余全在 `src/plugin/`；以 `?plugins=0` 可完全回退；上游更新时冲突面小 |
| ToC / ToS / GPL | tweb 是 GPL-3.0 衍生；非官方客户端修改有 Telegram ToS/账号风险；第三方插件需同许可/合规 | 插件系统代码随 tweb 保持 GPL-3.0 兼容；第三方插件 market 标注许可证与来源；不做绕过/抓取/自动化滥用；A2UI 动作回传只是普通消息发送 |
| 安全 / XSS | Markdown 原始 HTML、链接 `javascript:`、A2UI 文本/事件、插件任意 DOM 权限 | Markdown 纯 DOM + 文本节点 + 协议白名单；A2UI 全部 `textContent`/DOM API、组件/深度上限、动作只发文本不执行代码；LaTeX 走 Temml 预算；P4 第三方插件沙箱/权限/敏感动作确认 |
| 兼容性 | npm Cordis 版本与内部 vendored 版本 API 有差异；`?plugins=` 与 tweb `Modes`/flags 体系可能冲突 | 只用共同稳定 API；`listServices` 双探测；P1 把 `plugins` 纳入 `KEPT_FLAGS`/Settings→Experimental 开关 |
| Telegram 登录/构建 | 本环境不登录真实账号；无桌面；全量 build 依赖全量测试/API 凭据 | 只用 mock/headless vitest 验证；不注册/登录；全量 build 留待 CI/后续环境 |

### 6.2 测试策略

- **单元（已有，P0）**：`src/tests/pluginKernel.test.tsx` 24 条覆盖：
  - Cordis provide/inject/依赖卸载/effect 清理；
  - emit/bail/serial/waterfall 语义；
  - 宿主启动、配置树、required 约束、运行时 enable/disable/reload、服务装卸、调试 API；
  - renderer 优先级、decline fallthrough、重复/卸载；
  - Markdown 安全渲染（script 不执行/不生成元素、`javascript:` 链接被拒、安全外链属性）；
  - LaTeX 分段（`$`/`$$`/`\(`/`\[`/```latex```、货币 `$5 and $10` 不误判）与 Temml 调用参数/回退；
  - A2UI 解析、渲染、按钮动作回传消息 + `tweb/a2ui-action` 事件、数据模型更新、非法 JSON 回落 Markdown；
  - app 服务桥懒解析/事件/存储；
  - Solid `PluginMessageMount` 挂载与 `SolidMessageTextBody` 真实接入 + 禁用插件后回落默认文本；
  - flags/config 合并。
- **回归（已有）**：`solidMessageText.test.tsx`（39）+ `solidMessageBody.test.tsx`（14）全部通过。
- **P1 服务缝（已有）**：`pluginServices.test.tsx` 9 条覆盖服务定义/无环图、9 个 provider 独立闭包加载与懒代理、rootScope 缺失或抛错兜底、`inject` pending 与恢复、单服务启停/重载清理、兼容层与渲染器不受影响、配置/URL 排除、Provider 替换；结果 9/9 通过（2026-12-18）。
- **P1.5 / P2a（已有）**：`pluginP15.test.tsx` 27 条（可见性分级、分层配置与安全回退、事件三域）；`pluginUI.test.tsx` 19 条 + `pluginUIToolbar.test.ts` 2 条 + `bubbleImportedForward.test.ts` 增补 2 条（slot 注册/排序/启停/失败回落/权限、声明式安全渲染、Solid 热更新、主题变量、真实 `MessageRender`/`ChatBubbles`/工具栏接入与回落）；结果 P2a 合计 138/138 通过（2026-12-19）。
- **P3a 领域服务（已有）**：`pluginP3a.test.tsx` 19 条覆盖 9 个领域定义/依赖图/配置/启停/重载/降级、媒体缓存与并发、贴纸/搜索/故事/通话/通知/草稿/文件夹/联系人真实逻辑、UI `ui.settings.domains` 状态行与 rootScope 抛错兜底；结果 P3a 合计 183/183 通过（2026-12-19）。
- **P3b 面板与插件中心（已有）**：`pluginP3b.test.tsx` 7 条覆盖 7 个新 slot/14 个内置 UI 插件启停与失败回落、插件中心模型（plan 诊断/来源、分组、外部权限、本地包安装卸载）、撤权即时失效、配置 patch 持久化启停与 URL 层优先级、Solid 插件中心面板（二次确认授予/撤销/切换/安装/卸载）与模态 launcher；结果 P3b 合计 190/190 通过（2026-12-19）。
- **P4b 生态（已有）**：`pluginP4b.test.tsx` 11 条覆盖 IndexedDB/localStorage 持久化与恢复/配额/损坏自愈、P3b slot 窄权限外部映射与撤销、Ed25519 验签、静态索引格式/防回滚、安装/更新/防降级/同版本冲突/新增权限重新授权/失败原子恢复/跨重启回滚/撤回同步/URL 配置；结果 11/11 通过，合计 201/201（2026-12-19）；真实 Chromium E2E 见 `docs/plugin-p4b-ecosystem.md` 与 `docs/plugin-p4b-e2e-results.json`；CI 见 `.github/workflows/plugin-ci.yml`。
- **后续 CI**：
  - 插件契约测试：每个 `def.*` 的 provider 套件（同一接口多个 provider 可换）；
  - 渲染器快照/差分（同一消息在默认渲染 vs 插件渲染的布局高度/滚动锚点）；
  - A2UI 组件 catalog 全量用例（每个组件 + 非法 payload + 深度/数量上限）；
  - 安全用例：XSS/链接协议/超大公式（Temml 预算）/A2UI 超限/插件异常隔离；
  - 性能基准：首屏 JS 体积（内核 chunk）、消息渲染耗时（无插件 vs 启用）、切换插件开销；
  - E2E：playwright 的 popupSandbox 模式 + mock 数据，不连真实 Telegram；`?plugins=0` 与开启对比截图。
  - 类型检查：P4b 已在本机完成全量 `tsc --noEmit`（TS 7.0.2 native preview，**0 error**）；CI `.github/workflows/plugin-ci.yml` 跑全量 `tsc --noEmit`、13 个插件相关 vitest 文件、`vite build` 与 `check-bundle`。Lint 可跑 `oxlint`（提交前建议）。

---

## 7. P0 使用与扩展示例

### 开关
- 默认启用：`/`（或 dev server）启动后控制台执行 `__twebPlugins.help()`。
- 关闭：`?plugins=0`（不下载内核 chunk，完全走原版启动）。
- 只启用部分：`?plugins=markdown,a2ui`。
- 配置 patch：`localStorage.setItem('tweb.plugins.config', JSON.stringify([{id:'markdown', config:{breaks:false}}, {id:'latex', enabled:false}]))` 后刷新；或在控制台 `__twebPlugins.disable('latex')`。

### 运行时验证可拆装
```js
__twebPlugins.list()
// 发送一条 `# 标题\n**粗体**` 的消息 → 由 markdown 渲染
__twebPlugins.disable('markdown')   // 消息立即回落 tweb 默认富文本
__twebPlugins.enable('markdown')    // 恢复插件渲染
__twebPlugins.disable('svc.messages') // app.messages 撤销，依赖它的插件/消费者进入 PENDING
__twebPlugins.enable('svc.messages')  // 恢复 app.messages 并自动唤醒依赖者
__twebPlugins.disable('app-bridge')   // legacy app.rootScope/tg.* 撤销；svc.* 与渲染器不受影响
```

URL 关闭单个服务：`?plugins=-svc.messages`（排除）；`?plugins=all,-svc.messages,-latex`（混合排除）。

### 写一个新渲染插件（示例）
```ts
// src/plugin/plugins/hello/index.ts
import type {BuiltinPlugin} from '../../types';

export const helloPlugin: BuiltinPlugin = {
  manifest: {
    id: 'hello',
    name: 'Hello 渲染',
    version: '0.1.0',
    inject: ['messageRenderers'],
    order: 40,
    defaultConfig: {priority: 90}
  },
  component: {
    name: 'hello',
    inject: ['messageRenderers'],
    apply(ctx, config) {
      const renderers = ctx.get('messageRenderers');
      ctx.effect(() => renderers.register({
        id: 'hello',
        pluginId: 'hello',
        priority: config.priority,
        match: (rctx) => /^hello\b/i.test(rctx.text),
        render: (rctx) => {
          const div = document.createElement('div');
          div.className = 'tweb-hello';
          div.textContent = `Hello, ${rctx.text.slice(5).trim() || 'world'}!`;
          return div;
        }
      }), 'hello:renderer');
    }
  }
};
```
加入 `src/plugin/plugins/index.ts` 的 `BUILTIN_PLUGINS` 即可；默认启用，配置树可 `enabled:false` 或 `?plugins=markdown,hello` 控制。

### 写一个声明式 UI slot 插件（P2a 示例）
```ts
// 任意 external 插件：只声明 schema/data，不碰内部服务
export const myBadgePlugin: BuiltinPlugin = {
  manifest: {
    id: 'ext.my-badge',
    name: 'My Badge',
    version: '0.1.0',
    visibility: 'external',
    inject: ['uiContributions'],
    defaultConfig: {show: true},
    contributes: {
      ui: [{
        slot: 'bubble.after',
        id: 'my-badge',
        priority: 50,
        schema: {type: 'element', tag: 'span', className: 'my-badge', text: 'new'}
      }]
    }
  },
  component: {name: 'ext.my-badge', inject: ['uiContributions'], apply() {}}
};
```
启停/配置：`__twebPlugins.disable('ext.my-badge')`、`__twebPlugins.setConfig('ui.bubble.edited', {show: false})`、`__twebPlugins.slots()` / `.contributions('bubble.time')`。

### 测试命令
```bash
export PATH=/root/.pots/node/bin:$PATH
pnpm exec vitest run src/tests/pluginP3a.test.tsx
pnpm exec vitest run src/tests/pluginServices.test.tsx
pnpm exec vitest run src/tests/pluginKernel.test.tsx
pnpm exec vitest run src/tests/pluginP15.test.tsx
pnpm exec vitest run src/tests/pluginUI.test.tsx src/tests/pluginUIToolbar.test.ts
pnpm exec vitest run src/tests/solidMessageText.test.tsx src/tests/solidMessageBody.test.tsx
```

# Cordis-Telegram P3b：UI 面板插件化与插件中心 / 权限管理界面

> 仓库：`zhouyunsheng31/Cordis-Telegram`（原 `zhouyunsheng31/tweb`，fork 自 `morethanwords/tweb`，GPL-3.0）
> 分支：`plugin-kernel`
> 状态：P3b 已于 2026-12-19 落地（7 个代表性 UI 区域拆分为 14 个内置可启停 UI 插件 + 7 个新 UI slot；新增插件中心面板与 ResolvedPluginPlan/权限/本地包管理能力；7 条新增测试 + 既有 183 条回归 = 190/190 通过；隔离 `tsc --noEmit` 0 error）
> 前置文档：`docs/plugin-architecture.md`、`docs/plugin-p1-services.md`、`docs/plugin-p1.5-config-visibility.md`、`docs/plugin-p2a-ui-slots.md`、`docs/plugin-p2b-external-runtime.md`、`docs/plugin-p3a-domains.md`

---

## 0. 一句话结论

P3b 在 P2a 的 UI slot 协议与 P2b 的外部插件运行时之上完成两部分：

1. **剩余代表性 UI 面板插件化**：把设置页分类/分区、表情贴纸选择器标签、聊天顶栏操作、左侧栏工具菜单、右侧资料面板头部操作、弹窗关闭按钮等 **7 个真实 UI 区域**拆成 **7 个新 keyed/普通 slot** 与 **14 个可独立启停的内置 UI 插件**；全部保持 `visibility: external` + 声明式 `schema` 贡献（`host` 节点调用宿主桥接组件），默认全开时与原界面 DOM/行为一致，禁用、`show:false` 或宿主组件出错时立刻回落原 Solid/DOM 实现。
2. **插件中心 / 权限管理界面**：新增 `PluginCenter` 面板（设置页「Plugin Center」条目打开，或 `__twebPlugins.openPluginCenter()`），列出内置与外部插件状态、`ResolvedPluginPlan` 诊断/来源/层信息、持久化启停与重载、外部插件权限查看与显式授予/撤销（调用 P2b Capability Broker，授予需二次点击确认，绝不自动授予）、本地外部插件包 JSON 安装/卸载（默认 `grantedPermissions: []`）。

新增 `pluginP3b.test.tsx` 7 条测试覆盖以上全部链路；复跑既有 plugin 测试与 solid/bubble 回归合计 **190/190 通过**；隔离 `tsc --noEmit` **0 error**。

---

## 1. Part A：UI 面板插件化（7 个区域 / 7 个新 slot / 14 个内置插件）

### 1.1 新 slot 定义（`src/plugin/ui/types.ts`）

全部 `visibility: 'external'`（与 P2a 一致，external 插件只能提交声明式 schema，不能注册原生 render 回调）。keyed slot 的 key 由宿主接入点固定传入，贡献按 `priority desc → order asc → 注册序` 解析；`undefined`/无贡献回落原组件，`null`（`show:false` 或 schema `null`）表示接管并隐藏，宿主组件抛错由 `UISlotRegistry` 隔离并回落原组件。

| slot | kind / keyed | 说明 | 宿主桥接组件（host component） | 接入点与回落 |
|---|---|---|---|---|
| `settings.subtab` | first / keyed | 设置页分类条目（`notifications`/`data`/`privacy`/`general`/`folders`/`stickers`/`speakers`） | `settingsSubtabRow` (`props.subtab`) | `src/components/sidebarLeft/tabs/settings.tsx`：`createKeyedSlotAccessor`；禁用回落原 `<Row>`；额外 key 追加 |
| `settings.section` | first / keyed | 设置页主分区（`wallet`/`premium`） | `settingsSection` (`props.section`) | 同上；原钱包/Premium `Section` JSX 为 fallback；额外 key 追加 |
| `emoticons.tabs` | first / keyed | 表情/贴纸选择器标签按钮（`search`/`emoji`/`stickers`/`gifs`/`delete`） | `emoticonsTabButton` (`props.tab`) | `src/components/emoticonsDropdown/index.ts` 的 `renderEmojiDropdownElement`；`collectKeyedSlotNodes`；禁用回落原 `Tabs.MenuIconTab` |
| `chat.topbar.tools` | first / keyed | 聊天顶栏操作按钮（`search`/`logFilters`/`more`） | `chatTopbarButton` (`props.button`) | `src/components/chat/topbar.ts`：`createSlottedTopbarTool`；原 `ButtonIcon`/`ButtonMenuToggle` 构造器为默认与 fallback；点击监听在宿主按原逻辑挂载 |
| `sidebar.menu` | first / keyed | 左侧栏工具菜单条目（`savedMessages`/`archive`/`news`/`stories`/`contacts`/`wallet`/`calls`/`settings`） | `sidebarMenuItem` (`props.item`，返回 `ButtonMenuItemOptions` 宿主对象) | `src/components/sidebarLeft/index.ts` `createToolsMenu`：`pickKeyedSlotValue`；禁用回落原菜单项对象；保留 `id:'settings'` 供排序/分隔符逻辑 |
| `profile.actions` | first / keyed | 右侧资料/聊天信息面板头部操作（`edit`/`menu`） | `profileActionButton` (`props.action`) | `src/components/sidebarRight/tabs/sharedMedia.tsx`：`resolveKeyedSlotNode`；禁用回落原编辑/更多按钮构造 |
| `popup.closeButton` | first / 非 keyed | 弹窗容器关闭/返回按钮 | `popupCloseButton` | `src/components/popups/indexTsx.tsx` `PopupElement.CloseButton`：`createSlotFirstAccessor` + `Show` 回落原 Solid `<button>`；`null` 隐藏关闭按钮 |

补充 helper（`src/plugin/tweb/uiPanelSlots.ts`，无 Cordis 依赖）：`resolveKeyedSlotNode` / `pickKeyedSlotNode` / `collectKeyedSlotNodes` / `resolveKeyedSlotValue` / `pickKeyedSlotValue`；配套 `uiSlotsBridge.ts` 新增 `resolveSlotFirstRaw`（支持宿主返回对象/配置值的 slot）。所有 helper 在没有活动宿主时直接走 fallback，不引入内核代码到 UI 热路径。

### 1.2 14 个内置 UI 插件（`src/plugin/plugins/ui/panels.ts`、`pluginCenter.ts`）

全部沿用 `createUISlotPlugin`：`visibility: 'external'`、`inject: ['uiContributions']`、`order: 120`、`tags: ['ui','ui-slot', ...]`、manifest `contributes.ui` 纯声明式 schema（`type:'host'` + host component），默认 `DEFAULT_PLUGIN_CONFIG` 自动追加行并默认启用；`minimal` profile 禁用；`ui` bundle 全量启用；支持 `?plugins=-id`、`__twebPlugins.disable(id)`、`setConfig(id, {show:false})`。

| 插件 id | 名称 | 贡献 slot / keys | 宿主组件 |
|---|---|---|---|
| `ui.settings.subtabs.account` | 设置页账户/隐私分类 | `settings.subtab`: `notifications` `privacy` `general` | `settingsSubtabRow` |
| `ui.settings.subtabs.data` | 设置页数据/存储分类 | `settings.subtab`: `data` `folders` `stickers` `speakers` | `settingsSubtabRow` |
| `ui.settings.section.wallet` | 设置页钱包分区 | `settings.section`: `wallet` | `settingsSection` |
| `ui.settings.section.premium` | 设置页 Premium/商业分区 | `settings.section`: `premium` | `settingsSection` |
| `ui.emoticons.tabs.core` | 表情选择器核心标签 | `emoticons.tabs`: `search` `emoji` `delete` | `emoticonsTabButton` |
| `ui.emoticons.tabs.media` | 表情选择器贴纸/GIF 标签 | `emoticons.tabs`: `stickers` `gifs` | `emoticonsTabButton` |
| `ui.chat.topbar.search` | 聊天顶栏搜索/筛选按钮 | `chat.topbar.tools`: `search` `logFilters` | `chatTopbarButton` |
| `ui.chat.topbar.menu` | 聊天顶栏更多菜单按钮 | `chat.topbar.tools`: `more` | `chatTopbarButton` |
| `ui.sidebar.menu.main` | 侧栏菜单主要条目 | `sidebar.menu`: `savedMessages` `archive` `contacts` `settings` | `sidebarMenuItem` |
| `ui.sidebar.menu.discovery` | 侧栏菜单发现条目 | `sidebar.menu`: `news` `stories` `wallet` `calls` | `sidebarMenuItem` |
| `ui.profile.actions.edit` | 资料面板编辑按钮 | `profile.actions`: `edit` | `profileActionButton` |
| `ui.profile.actions.menu` | 资料面板更多菜单 | `profile.actions`: `menu` | `profileActionButton` |
| `ui.popups.close` | 弹窗关闭按钮 | `popup.closeButton` | `popupCloseButton` |
| `ui.settings.pluginCenter` | 设置页插件中心入口 | `settings.page`: `pluginCenter` | `settingsRow` (`row:'pluginCenter'`) → `openPluginCenter()` |

**语义保证**：每个插件的宿主组件只构建与原代码完全一致的 DOM/Solid 树；插件被禁用/未加载时贡献注销，接入点的 fallback 原代码直接执行；插件配置 `show:false` 时 `resolveFirst` 返回 `null`（隐藏该区域）而不是走 fallback —— 与 P2a 语义一致。宿主组件抛错/未知 host 组件由 `UISlotRegistry` 记录错误并继续尝试下一个贡献，最终回落原实现（新测试覆盖）。

配置示例：
```js
__twebPlugins.disable('ui.chat.topbar.menu')            // 立即回落原“更多”按钮
__twebPlugins.enable('ui.chat.topbar.menu')
__twebPlugins.setConfig('ui.emoticons.tabs.media', {show: false}) // 隐藏贴纸/GIF 标签
__twebPlugins.disable('ui.sidebar.menu.main')          // 左侧栏菜单恢复原条目
__twebPlugins.setConfig('ui.popups.close', {show: false}) // 弹窗隐藏关闭按钮
```
URL：`?plugins=-ui.profile.actions.menu,-ui.popups.close`、`?plugins=ui.settings.subtabs.account,ui.settings.pluginCenter`。

### 1.3 接入点细节与兼容性

- **设置页**（`settings.tsx`）：`makeSubTabConfig` 增加稳定 `key`；`settingsSubtabRows` / `settingsSections` 两个 `createKeyedSlotAccessor` 与既有 `settingsPages` / `sidebarSections` 同模式；原 JSX 保留为 fallback；`settingsRow` 新增 `row:'pluginCenter'` 分支（图标 `settings_filled`，点击打开面板）。
- **表情选择器**（`emoticonsDropdown/index.ts`）：卡片渲染函数改为导出 `renderEmojiDropdownElement`，`collectKeyedSlotNodes` 按 `search/emoji/stickers/gifs/delete` 组装按钮；原 `a` 定义等价为 `EMOJI_DROPDOWN_TABS`，标签、图标、`data-tab`、aria-label 保持一致。
- **聊天顶栏**（`chat/topbar.ts`）：抽出 `createMoreButton()` / `createTopbarToolDefault(button)` / `createSlottedTopbarTool(button)`；`btnSearch` / `btnLogFilters` / `btnMore` 均通过 keyed slot 获取，点击监听与 verify 注册仍在 ChatTopbar 原位置执行，保持原行为；slot 返回 `null` 时不创建对应按钮（filter Boolean 已兼容）。
- **左侧栏菜单**（`sidebarLeft/index.ts`）：`menuItemFactories` 保存 8 个原菜单项工厂（与原数组顺序/属性/回调一致，`btnArchive` 复用同一对象）；`sidebar.menu` 逐 key 解析，插件禁用时走原工厂；`settings` 项若被隐藏，`onOpenBefore` 中已加 `targetIdx !== -1` 兜底，避免 attach-menu bot 插入时才崩溃。
- **右侧资料面板**（`sharedMedia.tsx`）：`editBtn` 改为可空（所有引用 `?.` / 条件保护），`buildProfileEditButton` / `buildProfileMenuButton` 为原构造；`updateButtonMenuVisibility` 仅在 `btnMenu` 存在时创建；`tab.header.append` 条件追加。
- **弹窗关闭按钮**（`popups/indexTsx.tsx`）：`PopupElement.CloseButton` 用 `createSlotFirstAccessor('popup.closeButton', ...)` 解析，host 组件 `popupCloseButton` 返回原 Solid 按钮（`renderSolidSlotNode`）；禁用回落原 Solid JSX，`show:false` 时 `node:null` 不渲染。

### 1.4 外部插件边界

新 slot 与 P2a 一样默认 `external` visibility。P3b 当时未为外部本地包 manifest 增加新 slot 权限映射；**P4b 已按窄能力开放**（`settings.subtab/section` → `ui.slot:settings`，`emoticons.tabs` → `ui.slot:emoticons`，`chat.topbar.tools` → `ui.slot:topbar`，`sidebar.menu` → `ui.slot:sidebar`，`profile.actions` → `ui.slot:profile`，`popup.closeButton` → `ui.slot:popup`），外部包只能贡献声明式 schema（不允许 host 组件/回调），详见 `docs/plugin-p4b-ecosystem.md` §2。内置 UI 插件的宿主桥接组件仍属于可信宿主代码。

---

## 2. Part B：插件中心与权限管理

### 2.1 数据模型（`src/plugin/tweb/pluginCenterModel.ts`，纯逻辑、可单测）

`collectPluginCenterState(host?)` 综合：
- `host.list()`：每个插件的 `id/name/version/状态/错误/missing/required/visibility/declaredVisibility/grantedVisibility/tags/config/loadCount`；
- `host.getPlan()`：`profile/bundles/layers/kernelEnabled/safeMode/fallback/diagnostics/cycles`，每插件的 `enabledSource`、`disabledReason`、`configSources`；
- `host.getExternalRuntime().list()`：外部插件 adapter 调试信息（`active/transport/lastError/engineStats/installRecord.origin/verification/packageHash/commands/renderers/uiContributions`）与 Broker 的 `permissions.declared/granted`；
- 分类：`core`（`app-bridge`）、`service`（P1 `svc.storage` 等）、`domain`（P3a `svc.media` 等 9 个）、`renderer`（`markdown`/`latex`/`a2ui`）、`ui`（`ui.*`）、`external`、`other`；
- 外部权限视图：按 manifest `permissions`（required）/`optionalPermissions` 与当前 `granted` 生成 `{permission, required, granted, label, description, risk}`（风险/文案来自 P2b `EXTERNAL_CAPABILITY_CATALOG`）。

动作辅助（全部返回 `{ok, error?}`，异常转错误消息）：
| 函数 | 行为 |
|---|---|
| `setPluginEnabledState(host, id, enabled)` | 校验未知/required 插件；调用 `host.setPluginEnabled(id, enabled)` → 写 `localStorage['tweb.plugins.config']` patch 层 → `host.refreshPlan()` 重新解析 ResolvedPluginPlan 并同步启停（URL/safe-mode/session overlay 等更高层仍可覆盖） |
| `reloadPluginState(host, id)` | 已启用才允许 `host.reload(id)`；禁用插件返回错误（由 GUI 禁用按钮） |
| `grantExternalPermission(host, id, perm)` / `revokeExternalPermission` | 调用 `ExternalPluginRuntime.grant/revoke`（Capability Broker 逐次重检 + epoch bump + adapter 重载；撤权立即销毁引擎/取消在途调用）；插件未声明或被禁止的能力仍由 runtime 拒绝 |
| `parseExternalPackageJson(text)` / `installExternalPackage(host, pkg)` | 校验 `{manifest, source}`；调用 `runtime.installPackage(pkg, {grantedPermissions: []})` —— **永不自动授予任何权限** |
| `uninstallExternalPackage(host, id)` | 调用 `runtime.uninstall(id)`：停用/注销插件、释放引擎、清理私有 KV |

### 2.2 宿主新增 API（`src/plugin/host.ts`）

- `async refreshPlan()`：重新解析分层 plan（`manifestDefaults → buildDefaults → profile → bundles → remote → localPatch → sessionOverlay → url → safeMode → securityPolicy`），同步禁用不再启用者、启用新启用者（依赖缺失/安全策略拒绝仍由 `enable` 处理并记录错误）。
- `async setPluginEnabled(id, enabled, {persist?: boolean, storage?: Storage} = {})`：默认 `persist:true`，用既有 `writePluginConfigPatch` 写入本地 patch 层并 `refreshPlan()`；`persist:false` 仅运行时启停。`localStorage` 不可用时抛错由 UI 显示。
- `window.__twebPlugins.openPluginCenter()`（boot 中动态 import launcher）与 `.help()` 提示。

### 2.3 Solid 面板（`src/plugin/tweb/PluginCenter.tsx` + `pluginCenterLauncher.tsx`）

- **打开方式**：
  1. 设置页（Settings）→「Plugin Center」（`ui.settings.pluginCenter` 插件贡献的 `settings.page` row；禁用该插件或 `?plugins=0` 时入口随原设置页消失）；
  2. 控制台 `__twebPlugins.openPluginCenter()`（boot 生成的调试 API，动态加载面板；`?plugins=0` 时无 `__twebPlugins`）；
  3. 直接调用 `openPluginCenter(host?)`（`pluginCenterLauncher.tsx`；也是测试入口）；模态层 `.tweb-plugin-center-overlay`，点遮罩/关闭按钮关闭，单例复用（再次打开先关旧的）。
- **面板内容**：
  - 顶部 Plan 摘要（kernel enabled/disabled、profile、bundles、layers 合并顺序、safe mode/fallback、enabled/total、external 数量、error 数量）；
  - `ResolvedPluginPlan` 诊断列表（severity/code/pluginId/layer/message）与 cycles；
  - 内置插件列表：每个显示名称、分组/状态/可见性/required 徽标、`id@version`、`enabledSource`、`disabledReason`、`error`、`missing`、配置项 `path=source`；操作按钮「启用/禁用」「重载」；required 插件禁用按钮置灰且模型层拒绝；
  - 外部插件列表：名称/状态/transport、origin、verification（含 reason）、packageHash（短显示）、lastError、commands/renderers/ui 计数；每个权限一行显示标签/风险/required/已授予/未授予 + 说明；未授予显示「授予…」→ 点击后切换为「确认授予 / 取消」，只有点击确认才调用 `runtime.grant`；已授予显示「撤销」（一次显式点击调用 `runtime.revoke`）；外部插件也支持启用/禁用/重载/卸载；
  - 安装本地包：等宽 textarea 粘贴 `{"manifest": {...}, "source": "..."}`；「安装本地包（不授权限）」调用 `installPackage(..., {grantedPermissions: []})`；成功后清空输入并提示「已安装（未授予任何权限，请在下方逐项确认授予）」；非法 JSON/缺字段显示内联错误；
  - 自包含 CSS（`PluginCenter.tsx` 内 `<style>`，`.tweb-plugin-center` 命名空间，不依赖应用样式/不注入全局）。
- **实时性**：面板订阅 `host.subscribe`，启停/授权/撤权/安装/卸载/外部 runtime 重载触发 `notify` 后自动刷新列表、诊断、状态与权限徽标；动作中的错误显示在顶部消息区。

### 2.4 安全与持久化决策

- **不自动授予**：安装本地包强制 `grantedPermissions: []`；即使 manifest 声明了 `permissions`，也必须用户在面板中对每个权限点「授予…」→「确认授予」两次显式点击；`runtime.grant` 仍校验能力目录/声明/禁止表。
- **撤销即时生效**：`runtime.revoke` 递增 Broker epoch、销毁当前引擎并重载 adapter；在途调用按 `E_PERMISSION_DENIED` 失败，已注册的声明式贡献/渲染器按权限重新门控；`pluginP3b` 测试覆盖撤销 `message.read:selected` 后命令立即被拒。
- **启停持久化走既有机制**：不新增存储格式，使用既有 `writePluginConfigPatch` 写入 `localStorage['tweb.plugins.config']` → 重新解析 `ResolvedPluginPlan`；重启/刷新后生效，且 `?plugins=`/safe-mode/session overlay 等更高层仍可覆盖（测试覆盖 `?plugins=-ui.bubble.time` 压过本地 patch）。
- **外部包安装持久化（P4b 更新）**：P3b 阶段本地外部包与 KV 是宿主内存状态；**P4b 已加入 IndexedDB/localStorage 持久化与启动恢复**（包 manifest+source+授权、KV 配额重检/隔离、卸载清理），并新增静态签名索引管理，详见 `docs/plugin-p4b-ecosystem.md` §1/§3。插件中心展示当前安装列表。
- **不暴露给外部沙箱**：`PluginCenter`/`pluginCenterModel` 只在宿主 UI/调试 API 中可用；QuickJS 外部插件无法访问 `window`/host；`__twebPlugins` 仍是开发调试入口（与既有 P2b 说明一致）。

---

## 3. 测试与验证（2026-12-19）

新增 `src/tests/pluginP3b.test.tsx`（7 条）：
1. 新 slot 定义（7 个，keyed/非 keyed、first、external）与 14 个内置 UI 插件默认配置、`UI_PLUGINS`/`UI_PLUGIN_IDS` 顺序、`ui` bundle、`minimal` 禁用、全部 active/external/inject `uiContributions` 及 key→plugin 映射；
2. 7 个面板区域逐一验证：host 组件接管、禁用回落 fallback、`show:false` 隐藏、`sidebar.menu` 原始对象值、`popup.closeButton` 非 keyed；以及坏 host 组件错误隔离并回落 fallback；
3. Plugin Center 模型：plan 摘要/layers/diagnostics（unknown-plugin）、插件分组/状态/来源；安装 word-count 本地包默认零授权、权限清单/风险、显式 grant/revoke、非法 JSON/安装错误、卸载；
4. 撤销权限即时失效：安装 word-count → 授予全部声明权限 → 命令成功 → 撤销 `message.read:selected` → 命令返回 `E_PERMISSION_DENIED`；
5. 启停持久化：`setPluginEnabledState` 写 `localStorage['tweb.plugins.config']`、plan `enabledSource:'localPatch'`、新 host 复用 storage 保持禁用、恢复启用、required 插件拒绝禁用、reload 成功/禁用报错、URL 层优先级覆盖本地 patch；
6. Solid `PluginCenter` 面板：渲染 plan 摘要/诊断/内置行/外部行与权限；授予需点击「授予…」后再点「确认授予」（第一次点击后 runtime 仍为零授予）；撤销一键生效；内置插件启停按钮持久化并更新状态徽标；外部插件卸载；textarea 安装 message-card 后零授权；非法包显示错误；
7. 启动器 `openPluginCenter()` 打开模态层、点关闭按钮移除。

命令（Node 24 在 `/root/.pots/node/bin`）：

```bash
./node_modules/.bin/vitest run \
  src/tests/pluginP3b.test.tsx \
  src/tests/pluginP3a.test.tsx src/tests/pluginKernel.test.tsx \
  src/tests/pluginServices.test.tsx src/tests/pluginP15.test.tsx \
  src/tests/pluginUI.test.tsx src/tests/pluginUIToolbar.test.ts \
  src/tests/pluginExternalSdk.test.ts src/tests/pluginExternalRuntime.test.tsx \
  src/tests/solidMessageText.test.tsx src/tests/solidMessageBody.test.tsx \
  src/tests/bubbleImportedForward.test.ts
```

结果：**12 个测试文件 / 190 条测试全部通过**：
- 新增 `pluginP3b` **7/7**；
- 既有回归：`pluginP3a` 19/19 + `pluginKernel` 24/24 + `pluginServices` 9/9 + `pluginP15` 27/27 + `pluginUI` 19/19 + `pluginUIToolbar` 2/2 + `pluginExternalSdk` 11/11 + `pluginExternalRuntime` 15/15 + `solidMessageText` 39/39 + `solidMessageBody` 14/14 + `bubbleImportedForward` 4/4 = **183/183**。
  （同步更新了 pluginKernel/pluginServices/pluginP15 的预期内置 id 列表与 pluginUI 的 `settings.page` key 断言，仅追加新 UI 插件 id 与 `pluginCenter` key，不改变既有断言语义。）

类型检查：
- **隔离插件 tsconfig**（仅 `src/plugin/**/*` + `src/tests/pluginP3b.test.tsx` + 最小全局/重型 manager 工具 stub + `@lib/langPack`/`@helpers/math/loadTemml` stub，`lib` ES2022）：**0 error**（临时 tsconfig/stub 位于 `tmp/`，提交前已删除）。
- **UI 接入集成检查**（同一隔离配置纳入 6 个改动的 UI 文件与全局类型）：我们的新增/修改文件（`plugin/**`、`settings.tsx`、`topbar.ts`、`emoticonsDropdown/index.ts`、`sidebarLeft/index.ts`、`sharedMedia.tsx`、`popups/indexTsx.tsx`）**0 error**；整图仍有 5 条既有无关文件错误（`addToFolderDropdownMenu/index.tsx`、`opusDredCall.ts`、`callStats.ts`、`tchart/switchers.ts` 的既有 implicit-any/NodeJS 类型问题，非本次改动）。
- 全量 `tsc --noEmit` 未跑（本机内存约 4 GB、全量过慢且 sparse checkout 缺部分 vendor 文件）；`oxlint` 本机预览版 panic（与 P0–P3a 相同）未作为门禁；未跑完整 `vite build`。

---

## 4. 已知边界与遗留

1. **UI 面板插件是内置的**：P3b 的 14 个插件与 P2a 一样随内核注册，属于可单独启停/配置的内置 UI 插件，不是可从外部市场安装的包；对外部本地包的新 slot 权限映射/宿主组件白名单未开放（见 §1.4）。
2. **插件中心入口依赖内核**：`ui.settings.pluginCenter` 本身是 UI 插件，禁用/`?plugins=0` 时设置页不会加载内核也不会显示该行；此时只能用 `?plugins=...` / localStorage 配置恢复，或运行 `__twebPlugins`（`?plugins=0` 时不存在）。
3. **权限授予确认是操作安全性而非独立审批流**：点击确认即调用 Broker；不提供撤销二次确认（撤销是收紧权限，立即生效）；不记录插件中心操作审计日志（除 host 标准 `[tweb-plugins]` 日志外）。
4. **外部包安装不跨重启持久化（P3b 阶段限制，P4b 已解决）**：P4b 通过 `ExternalPluginRuntime` 持久化包与 KV 并支持静态签名索引（`docs/plugin-p4b-ecosystem.md`）；插件中心本身仍不展示索引/自动更新 UI（通过调试 API/运行时配置）。
5. **插件中心未做完整 i18n**：面板文案以中文+英文小标签为主（与 P3a 的 "Domain plugins" 状态行风格一致），未接入语言包 key；后续可迁移到语言包。
6. **`settings.subtab` `settings.section` 等新 slot 未加入 P2b 外部包允许槽位（P3b 阶段；P4b 已按窄能力开放声明式贡献，host 组件仍禁止）**：见 `docs/plugin-p4b-ecosystem.md` §2；内置 UI 插件 manifest 直接由 `host` 注册（`activateManifestContributions`）。
7. **实机 UI 集成仅经过 jsdom 单测 + 隔离 tsc + esbuild 语法检查**：`settings.tsx`/`topbar.ts`/`sidebarLeft/index.ts`/`sharedMedia.tsx`/`popups/indexTsx.tsx` 的完整浏览器交互（如热重载时 Solid 根节点清理、样式层叠）未在真实浏览器 E2E 验证；模式与 P2a/P3a 一致，留待 CI/E2E。
8. **`PopupElement.CloseButton` 的 slot 接入点只在组件挂载时/宿主变更时重新解析**（`createSlotFirstAccessor` 订阅 host 变化），热切换会响应；但已打开的弹窗若插件 `show:false` 会立即移除关闭按钮（由 `Show` + `node:null` 实现），与原关闭按钮点击逻辑的焦点陷阱交互未在 E2E 覆盖。
9. **UI 接入文件的既有 5 条隔离 tsc 错误**（非本次引入）在完整仓库/完整类型环境可能不出现；本次未修改这些文件。

---

## 5. 代码位置

| 路径 | 说明 |
|---|---|
| `src/plugin/ui/types.ts` | 新增 7 个 slot 定义与上下文类型（`settings.subtab/section`、`emoticons.tabs`、`chat.topbar.tools`、`sidebar.menu`、`profile.actions`、`popup.closeButton`） |
| `src/plugin/tweb/uiSlotsBridge.ts` | 新增 `resolveSlotFirstRaw`（原始对象/宿主配置值输出） |
| `src/plugin/tweb/uiPanelSlots.ts` | keyed slot 解析/回落 helper（`resolveKeyedSlotNode`/`pickKeyedSlotNode`/`collectKeyedSlotNodes`/`resolveKeyedSlotValue`/`pickKeyedSlotValue`） |
| `src/plugin/plugins/ui/panels.ts`、`pluginCenter.ts`、`ids.ts`、`index.ts` | 14 个 P3b 内置 UI 插件与 `UI_PLUGIN_IDS`/`UI_PLUGINS` 接入 |
| `src/plugin/host.ts` | 新增 `refreshPlan()`、`setPluginEnabled()`；help 增加 `.openPluginCenter()` |
| `src/plugin/boot.ts` | `window.__twebPlugins.openPluginCenter()`（动态 import launcher） |
| `src/plugin/tweb/pluginCenterModel.ts` | 插件中心纯数据模型与动作（启停持久化/重载/授权撤销/本地包安装卸载/包 JSON 解析） |
| `src/plugin/tweb/PluginCenter.tsx` | Solid 插件中心面板（列表/诊断/权限/安装/卸载/内联 CSS） |
| `src/plugin/tweb/pluginCenterLauncher.tsx` | `openPluginCenter`/`closePluginCenter` 模态层 launcher |
| `src/components/sidebarLeft/tabs/settings.tsx` | `settings.subtab`/`settings.section` 接入 + `pluginCenter` 设置行 |
| `src/components/emoticonsDropdown/index.ts` | `emoticons.tabs` 接入（导出 `renderEmojiDropdownElement`） |
| `src/components/chat/topbar.ts` | `chat.topbar.tools` 接入（`btnSearch`/`btnLogFilters`/`btnMore` 及 builder 拆分） |
| `src/components/sidebarLeft/index.ts` | `sidebar.menu` 接入（菜单项工厂化 + settings targetIdx 保护） |
| `src/components/sidebarRight/tabs/sharedMedia.tsx` | `profile.actions` 接入（`editBtn`/`btnMenu`） |
| `src/components/popups/indexTsx.tsx` | `popup.closeButton` 接入（`PopupElement.CloseButton`） |
| `src/tests/pluginP3b.test.tsx` | 7 条 P3b 测试 |
| `src/tests/pluginKernel.test.tsx` / `pluginServices.test.tsx` / `pluginP15.test.tsx` / `pluginUI.test.tsx` | 内置插件 id 列表与 `settings.page` key 断言同步更新 |
| `docs/plugin-p3b-ui-panels-plugin-center.md` | 本文档 |

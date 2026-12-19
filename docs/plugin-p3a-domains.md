# Cordis-Telegram P3a：真实业务领域服务插件化

> 仓库：`zhouyunsheng31/Cordis-Telegram`（原 `zhouyunsheng31/tweb`，fork 自 `morethanwords/tweb`，GPL-3.0）
> 分支：`plugin-kernel`
> 状态：P3a 已于 2026-12-19 落地（9 个真实业务领域 Service Definition + Provider 插件、真实实现与失败降级、UI slot 状态联动、19 条新增测试）；P0 / P1 / P1.5 / P2a / P2b 既有行为保持兼容。
> 前置文档：`docs/plugin-architecture.md`、`docs/plugin-p1-services.md`、`docs/plugin-p1.5-config-visibility.md`、`docs/plugin-p2a-ui-slots.md`、`docs/plugin-p2b-external-runtime.md`

---

## 0. 一句话结论

P3a 沿用 P1 的 **Service Definition → Provider → Consumer** 三角色模式，把 9 个有真实业务逻辑的高价值领域从 `appManagers` / 既有 helpers 中抽成**可独立启停、可配置、可重载、失败降级**的 Cordis 插件：

`svc.media`（`media.cache`）、`svc.stickers`（`sticker.sets`）、`svc.search`（`search.global`）、`svc.stories`（`stories.core`）、`svc.calls`（`calls.core`）、`svc.notifications`（`notify.core`）、`svc.drafts`（`msg.drafts`）、`svc.filters`（`dialog.folders`）、`svc.contacts`（`user.contacts`）。

它们全部为 `trusted` 级服务，通过 Cordis `inject` 依赖 P1 的 `app.*` 核心服务（`app.storage`/`app.files`/`app.messages`/`app.chats`/`app.users`/`app.settings`/`app.state`），每个插件都包含**真实实现**而非空壳：复用 tweb 既有文档/图片下载选项、贴纸集、故事隐私/链接/轮询、搜索类型、草稿相等性、文件夹排序/归档、通知当前聊天判定等 helpers，并增加 LRU+TTL 缓存、去重/并发限制、查询分类、扇出与局部失败降级、状态机、节流/免打扰、防抖持久化、离线缓存等业务能力。

同时新增一个 external 级声明式 UI 插件 `ui.settings.domains`（`settings.page` key `domains`），在设置页显示领域插件状态（活跃/禁用数量与降级提示）；通过配置树禁用领域插件时服务 token 撤销、依赖者进入 `PENDING`，UI 行显示 `x/9 active · n disabled`，业务路径按领域自身的兜底逻辑降级（如搜索局部降级、媒体/贴纸/草稿本地缓存/离线降级）。

---

## 1. 新增领域服务插件清单

全部位于 `src/plugin/services/defs/*.ts`（定义）+ `src/plugin/domains/*.ts`（真实实现）+ `src/plugin/plugins/domains/*.ts`（Provider 插件），注册在 `BUILTIN_PLUGINS`（位于 a2ui 之后、UI 插件之前），默认启用且写入 `DEFAULT_PLUGIN_CONFIG`。

| 插件 id | Token（Cordis 服务名） | 可见性 | inject 依赖 | 真实实现 / 复用的 helpers | 默认配置 |
|---|---|---|---|---|---|
| `svc.media` | `media.cache` | trusted | `app.files`, `app.storage` | `getDocumentDownloadOptions`、`getPhotoDownloadOptions` 规划文档/图片/URL 下载；LRU+TTL 结果缓存、in-flight 去重、并发限制器、文件大小上限、最近下载列表持久化（`tweb.domain.media.recent`）、缓存统计、错误隔离；发 `session/media-cached` / `session/media-downloaded` | `maxCacheEntries:64`, `cacheTtlMs:300000`, `maxConcurrentDownloads:2`, `recentLimit:12`, `cacheEnabled:true`, `persistRecent:true`, `maxFileSizeBytes:0` |
| `svc.stickers` | `sticker.sets` | trusted | `app.settings`, `app.storage` | `getStickerSetType`、`isStickerSetAdded`、`getStickerSetInputBy*`、`getStickeredMedia`、`STICKERS_LOCAL_IDS`；贴纸集 TTL 缓存/去重/失效、类型与添加状态、集合/贴纸/emoji/自定义 emoji 搜索（manager 不可用时本地关键词 emoji 兜底）、最近/收藏持久化（`tweb.domain.stickers.state`）、自定义 emoji id 提取；发 `session/sticker-set-toggled` | `maxRecent:24`, `maxFavorites:32`, `cacheTtlMs:120000`, `enableEmojiSearch:true`, `enableGifs:true`, `stateKey:'tweb.domain.stickers.state'` |
| `svc.search` | `search.global` | trusted | `app.messages`, `app.chats`, `app.users`, `app.storage` | `getSearchType` 解析 cached/uncached；查询规范化与分类（hashtag/username/phone/t.me invite/story/text）；按 scope（messages/contacts/username）扇出；`Promise.allSettled` 局部失败降级为 `degraded:true` + `errors`；结果 TTL 缓存与 in-flight 去重；搜索历史持久化（`tweb.domain.search.history`）；发 `session/search-performed` | `maxHistory:10`, `maxResults:20`, `maxCacheEntries:32`, `cacheTtlMs:30000`, `cacheResults:true`, `minQueryLength:1`, `scopes:['messages','contacts','username']` |
| `svc.stories` | `stories.core` | trusted | `app.users`, `app.storage` | `getStoryPrivacyType`、`makeStoryLink`、`canCopyStoryLink`、`canPollPeerStories`、`getPeerActiveUsernames`；故事快照 TTL 缓存、已读注册表持久化（`tweb.domain.stories.seen`）、未读计算、故事链接（manager 失败时用 username 构造）、已读上报（manager + 本地标记）、清理已读；发 `session/stories-seen` / `session/stories-read` | `cacheLimit:100`, `cacheTtlMs:600000`, `maxSeenPerPeer:200`, `seenKey:'tweb.domain.stories.seen'`, `storiesExportNoPublicLink:false` |
| `svc.calls` | `calls.core` | trusted | `app.settings`, `app.storage` | 通话状态机 `calling → active → ended`（`startCall`/`acceptCall`/`hangUp`/`saveCall` 处理 `phoneCallRequested/phoneCallAccepted/phoneCall/phoneCallDiscarded` 更新）、时长计算与格式化、静音/扬声器默认值、最近通话持久化（`tweb.domain.calls.history`）、manager 缺失时 `allowLocal` 本地跟踪降级；发 `session/calls-state` / `session/calls-settings` | `muteOnJoin:true`, `speakerDefault:false`, `maxHistory:20`, `historyKey:'tweb.domain.calls.history'`, `persistHistory:true` |
| `svc.notifications` | `notify.core` | trusted | `app.settings`, `app.storage` | `isNotificationOfOpenChat` 判定当前可见会话抑制；免打扰时段（可 mention 豁免）；按 account/peer/thread/mid 的重复节流（LRU 上限）；声音/桌面/角标/声音名策略；投递决策 `evaluate` / `notify`（调用 `routeNotification`）/ `record`；决策日志上限并持久化（`tweb.domain.notifications.log`）；发 `session/notification-decision` | `sound:true`, `desktop:true`, `badge:true`, `suppressOpenChat:true`, `throttleMs:5000`, `quietHoursStart:-1`, `quietHoursEnd:-1`, `mentionsBypassQuietHours:true`, `maxLog:50`, `maxDedup:200`, `soundName:'default'`, `persistLog:true` |
| `svc.drafts` | `msg.drafts` | trusted | `app.messages`, `app.storage` | `draftsAreEqual` 变更检测（相同草稿不重复写 manager）；peer/thread 本地草稿缓存、文本长度截断、最多草稿淘汰；防抖自动保存（`setTimeout` 随 fiber dispose 清理）、显式 `flush/flushAll`、空草稿删除；持久化（`tweb.domain.drafts`）；manager 缺失时本地缓存降级；发 `session/draft-changed` / `session/draft-saved` | `autoSave:true`, `autoSaveDelayMs:500`, `persist:true`, `storageKey:'tweb.domain.drafts'`, `maxDrafts:100`, `maxTextLength:4096`, `saveOnServer:false` |
| `svc.filters` | `dialog.folders` | trusted | `app.chats`, `app.state`, `app.users`, `app.storage` | `getFolderTabsOrder`、`getFolderPinLimitType`、`isArchivedDialog`、`FOLDER_ID_ALL/ARCHIVE`；文件夹目录 TTL 缓存，数据源 `filtersStorage → appState.filtersArr → app.storage 离线缓存`（stale 标记）；归档过滤/标签排序、会话归属匹配（优先 `testDialogForFilterId`，缺失时本地规则匹配）、`resolveFolderForDialog`；发 `session/folders-invalidated` | `cacheTtlMs:60000`, `includeArchive:false`, `maxFolders:50`, `cacheFolders:true`, `cacheKey:'tweb.domain.folders.cache'` |
| `svc.contacts` | `user.contacts` | trusted | `app.users`, `app.storage` | 标识解析（`@username` / `t.me/name` / 手机号 / 邀请链接 / 文本）；用户名/手机号解析的 TTL 缓存与 in-flight 去重；联系人搜索（`getContacts`/`searchContacts` 兼容 + `getUsers` 补全，失败返回 `degraded:true`）；最近联系人持久化（`tweb.domain.contacts.recent`）；`addContact` / `isContact`；发 `session/contact-resolved` | `cacheTtlMs:60000`, `maxCacheEntries:100`, `recentLimit:12`, `maxResults:20`, `recentKey:'tweb.domain.contacts.recent'` |

所有领域实现都通过 `getRootScope` 懒解析 `rootScope.managers`，真实依赖由 Cordis `inject` 注入的 P1 服务提供；当注入的服务 `isAvailable()` 为假（rootScope 缺失/抛错）时回退到直接 manager 解析或安全默认值，不会在启动/禁用/重载时报错。Provider 工厂集中在 `src/plugin/plugins/domains/plugin.ts`：自动注入 `getRootScope`、传入 `app.storage`、挂 `ctx.effect` 释放、`ctx.provide(token, service)`。

### 服务同时提供的事件（均为 external 可见的 `session/*` 域）

`session/media-cached`、`session/media-downloaded`、`session/sticker-set-toggled`、`session/search-performed`、`session/stories-seen`、`session/stories-read`、`session/calls-state`、`session/calls-settings`、`session/notification-decision`、`session/draft-changed`、`session/draft-saved`、`session/folders-invalidated`、`session/contact-resolved`。

---

## 2. 依赖图与可见性

```
P1 core services (trusted, 9 个)
  app.storage ← app.network ← app.messages / app.files / app.users
  app.storage ← app.state ← app.settings / app.account
  app.users ← app.chats
        │
        ▼ P3a 领域服务 (trusted)
  svc.media        media.cache      inject: app.files, app.storage
  svc.stickers     sticker.sets     inject: app.settings, app.storage
  svc.search       search.global    inject: app.messages, app.chats, app.users, app.storage
  svc.stories      stories.core     inject: app.users, app.storage
  svc.calls        calls.core       inject: app.settings, app.storage
  svc.notifications notify.core     inject: app.settings, app.storage
  svc.drafts       msg.drafts       inject: app.messages, app.storage
  svc.filters      dialog.folders   inject: app.chats, app.state, app.users, app.storage
  svc.contacts     user.contacts    inject: app.users, app.storage
        │
        ▼ UI slot (P3a 联动)
  ui.settings.domains (external, declarative, inject uiContributions)
    └─ settings.page key `domains` -> host component `settingsRow` -> collectDomainStatus()
```

- 领域服务与 P1 核心服务一样是 `trusted` 可见性：`getServiceVisibility('media.cache') === 'trusted'` 等；external 插件尝试 `inject: ['media.cache']` 会在计划阶段得到 `visibility-denied` 并被禁用（测试覆盖）。
- 依赖关系只指向 P1 核心服务，不形成环；级联 `PENDING` 行为：
  - 禁用 `svc.files` → `svc.media` pending（缺 `app.files`）；
  - 禁用 `svc.messages` → `svc.search`、`svc.drafts` pending；
  - 禁用 `svc.storage` → 所有 9 个领域插件 pending（均直接依赖 `app.storage`）；
  - 重新启用后由 Cordis 自动恢复 active（测试覆盖）。
- 每个领域服务可单独禁用/重载，不影响其它领域；Provider 在 `ctx.effect` 中调用 `service.dispose()`（清除定时器/缓存、落盘持久化）。
- 所有服务记录自身统计（缓存命中/失效/错误等）并暴露在 `getStats()/getCacheStats()` 中；`src/plugin/tweb/domainStatusBridge.ts` 的 `collectDomainStatus()` 无 Cordis 依赖、全程 try/catch，供 UI 行与调试使用。

---

## 3. 启停、配置与 UI 降级

### 3.1 配置树 / URL / 运行时

- **配置树行**：`new TwebPluginHost({config: [{id: 'svc.media', enabled: false}, {id: 'svc.search', config: {maxResults: 10}}]})`；`window.__TWEB_PLUGIN_CONFIG__` / `localStorage['tweb.plugins.config']` 同 P1。
- **URL**：`?plugins=-svc.media,-svc.search`、`?plugins=all,-svc.drafts`、白名单 `?plugins=svc.media,svc.filters`；`?plugins=0` 仍不加载内核。
- **运行时**：`__twebPlugins.disable('svc.media')` / `.enable(...)` / `.reload(...)` / `.toggle(...)`；`.setConfig('svc.media', {maxCacheEntries: 8, maxConcurrentDownloads: 1})` 合并配置并重载，新配置即时生效（测试覆盖）。
- **profiles / bundles**：
  - `standard` / `web` / `experimental`：9 个领域插件默认启用；
  - `minimal`：P1 核心服务之外全部禁用（领域插件与渲染器/UI 插件都在 `minimal.disabled` 中，值为 `config:profile`），保持原有最小 surface（`app-bridge` + 9 个 P1 `svc.*`）；
  - `vanilla`：仅 `app-bridge`；
  - 新增 `domains` bundle：一次启用 9 个领域插件；
  - `media` bundle 更新为 `svc.files` + `svc.media`；`all` 包含全部内置插件。

### 3.2 与 UI slots 联动

- 新增内置 UI 插件 `ui.settings.domains`（`src/plugin/plugins/ui/domains.ts`，external、声明式、inject `uiContributions`），贡献 `settings.page` key `domains` 的 `{type:'host', component:'settingsRow', props:{row:'domains'}}`。
- `src/components/sidebarLeft/tabs/settings.tsx` 的 `settingsRow` host 组件新增 `row === 'domains'`：通过 `collectDomainStatus()` 渲染 `<Row>`，右侧显示摘要：
  - 全开：`9/9 active`；
  - 禁用部分领域：`7/9 active · 2 disabled`（`details` 含 `fallback: svc.media, svc.drafts` 与各领域摘要）；
  - 内核未加载（`?plugins=0` 时 UI 插件本身不加载，原设置页无此行）；若 host 缺失仍返回 `disabled (9 fallback)`。
- 禁用某领域后的业务行为降级：
  - 服务 token 撤销、依赖它的插件（和 UI/外部消费者）进入 `PENDING`；旧 tweb 代码路径不受影响（仍走原 manager）；
  - 媒体/贴纸/搜索/故事/草稿/通知/文件夹/联系人各自在 manager 缺失或 rootScope 抛错时返回安全兜底（`undefined`/空结果/`degraded:true`/本地缓存/本地 fallback），不会抛错；
  - `svc.media` 禁用后 `app.files` 与 `app-bridge` 保持 active，渲染器与其它领域不受影响。

### 3.3 配置示例

```js
__twebPlugins.setConfig('svc.media', {maxCacheEntries: 128, maxConcurrentDownloads: 3})
__twebPlugins.setConfig('svc.search', {scopes: ['messages', 'contacts'], maxHistory: 20})
__twebPlugins.setConfig('svc.notifications', {quietHoursStart: 23, quietHoursEnd: 7, sound: false})
__twebPlugins.setConfig('svc.filters', {includeArchive: true})
__twebPlugins.disable('svc.stickers')
__twebPlugins.enable('svc.stickers')
```

---

## 4. 测试与验证结果（2026-12-19）

命令（Node 24 在 `/root/.pots/node/bin`）：

```bash
./node_modules/.bin/vitest run \
  src/tests/pluginP3a.test.tsx \
  src/tests/pluginKernel.test.tsx src/tests/pluginServices.test.tsx src/tests/pluginP15.test.tsx \
  src/tests/pluginUI.test.tsx src/tests/pluginUIToolbar.test.ts \
  src/tests/pluginExternalSdk.test.ts src/tests/pluginExternalRuntime.test.tsx \
  src/tests/solidMessageText.test.tsx src/tests/solidMessageBody.test.tsx \
  src/tests/bubbleImportedForward.test.ts
```

结果：**11 个文件 / 183 条测试全部通过**：

- `pluginP3a.test.tsx`：**19/19 通过**，覆盖：
  - 9 个领域定义/Token/插件清单/无环图/默认配置行/trusted 可见性；`minimal`/`domains` bundle/URL 排除；9 个领域插件全部 active、external 注入被拒（visibility-denied）、trusted消费者 pending/恢复/重载；
  - media：文档/图片/URL 下载选项规划（helper 输出）、缓存命中/失效/清理、并发去重、force 绕过、recent 持久化跨 reload、maxCacheEntries/TTL/并发限制/文件大小上限、配置 reload、错误隔离、rootScope 抛错降级；
  - stickers：set 类型/添加状态/输入构造/stickered media helper、集合缓存与 toggle 失效、集合/贴纸/emoji 搜索与本地 fallback、最近/收藏上限与持久化、自定义 emoji 提取、manager 缺失降级；
  - search：查询规范化/分类、`getSearchType` 辅助、三 scope 扇出、缓存命中、`@`/`#` 路由、局部失败 `degraded`、空查询、历史持久化/清理/`maxHistory`、`invalidate`、配置 reload、缺失 manager 降级；
  - stories：隐私类型/轮询资格/复制链接/链接生成 helpers、故事缓存、已读注册表持久化/未读计算/清理、`readStories`、导出链接配置、manager 失败 fallback；
  - calls：状态机、忙碌保护、时长/格式化、设置覆盖、hangUp 调 manager、`saveCall` 更新状态、最近通话上限/持久化、缺失 manager 与 `allowLocal`；
  - notifications：当前聊天抑制 helper、静音、免打扰与 mention 豁免、重复节流、投递路由、决策日志上限/持久化/清理、运行时配置覆盖、缺失 manager 记录；
  - drafts：缓存、`draftsAreEqual` 跳过相同编辑、长度截断、最多草稿、flush/syncDraft 参数、空草稿清除、错误保留 dirty、持久化跨 reload、缺失 manager 本地降级、防抖自动保存与 dispose 清理；
  - filters：helper 排序/归档/pin 类型、manager 匹配、`resolveFolderForDialog`、持久化缓存到 storage 的离线 fallback、无 filtersStorage 时 state 源与本地匹配规则；
  - contacts：标识解析、解析缓存/去重、最近联系人上限/持久化、联系人搜索与失败降级、getContact 缓存、addContact/isContact、缺失 manager；
  - UI/集成：`ui.settings.domains` 声明式贡献与 schema、`collectDomainStatus` 全开/部分禁用/离线摘要、依赖 pending 级联（files/messages/storage）、配置树启动禁用、rootScope 抛错时 9 个领域服务安全降级。
- 既有回归：`pluginKernel` 24/24 + `pluginServices` 9/9 + `pluginP15` 27/27 + `pluginUI` 19/19 + `pluginUIToolbar` 2/2 + `pluginExternalSdk` 11/11 + `pluginExternalRuntime` 15/15 + `solidMessageText` 39/39 + `solidMessageBody` 14/14 + `bubbleImportedForward` 4/4 = **164/164 通过**（共 **183/183**）。
- 隔离 `tsc --noEmit`：临时 `tsconfig.p3a.tmp.json` 包含 `src/plugin/**/*`、`src/tests/pluginP3a.test.tsx` 与最小全局/类型 stub（`@lib/langPack`、`@helpers/math/loadTemml`、重型 manager 类型模块），`lib` 使用 ES2022，**0 error**；临时配置与 stub 文件在提交前已删除。`settings.tsx` 仅新增一个 host 行分支，依赖完整 UI 图，未单独纳入隔离配置（与 P2a 相同留待 CI 全量检查）。
- 未跑全量 `tsc` / 完整 `vite build`（本机内存约 4 GB，全量 tsc 过慢且 sparse checkout 缺部分 vendor 文件）；`oxlint` 本机预览版 panic（与 P0–P2b 记录相同），未作为门禁。

---

## 5. 遗留与后续

1. **只完成 9 个高价值领域，不是蓝图 114 个服务插件的全量**：其余如 `api.*`、`payments/gifts/wallet/boosts`、`bots/inline-bots/attach-menu`、`group-calls/rtmp/conference`、`news`、`ai.*`、`files.docs/photos/webdocs` 细分、`settings.themes/langpack` 等仍留后续迭代；本阶段按“有真实业务逻辑、可独立启停、可测试、不空壳”的标准选取了 9 个。
2. **UI 层只做了状态联动行**：`ui.settings.domains` 仅显示领域插件状态/降级提示；`mediaViewer`、`stories` viewer、`calls` UI、`emoticonsDropdown` 等大面板 UI 插件化仍在 P3 后续。`settingsRow` 的 `domains` 行是宿主组件分支，未来可换成完整的领域设置弹窗/列表。
3. **缓存与持久化边界**：媒体缓存缓存的是下载结果元数据/对象（不是二进制 blob 字节）；持久化统一使用 `app.storage` 的 localStorage 包装（非按账号分库的 IDB），同机多账号共享 key 的空间；`svc.notifications` 日志与 `svc.media` 最近下载仅在启用持久化配置时落盘。
4. **部分领域能力为简化策略**：`svc.filters` 的本地匹配是企业级 `testDialogForFilter` 的简化（exclude/include peers、归档、群/bot/contact 标志），manager 可用时优先走 `filtersStorage.testDialogForFilterId`；`svc.calls` 不包含 WebRTC/加密协商，只做状态/日志/偏好与 manager 桥接；`svc.drafts` 持久化 `draftMessage` 浅层结构；`svc.search` contacts scope 走 `getContacts/searchContacts` 而非完整全局消息索引。
5. **新领域服务未开放给 external 插件**：按 P1.5 可见性，9 个服务均为 `trusted`，外部沙箱插件不可注入；若后续要开放只读摘要类能力，需要单独声明 external 窄接口并经 Capability Broker 授权。
6. **测试与构建**：领域单测使用 mock managers + jsdom；真实 `appManagers` 的集成（尤其 `filtersStorage` 的完整规则、`appDraftsManager.syncDraft` 的复杂分支、`appStoriesManager` 缓存、`appCallsManager` 真实信令）留待 E2E/CI；全量 `tsc` 与 `vite build` 仍留 CI。

---

## 6. 代码位置

| 路径 | 说明 |
|---|---|
| `src/plugin/services/defs/media.ts` 等 9 个文件 + `defs/domains.ts` | P3a Service Definition（token/接口/方法清单/visibility/inject）；`DOMAIN_SERVICE_DEFINITIONS/TOKENS/PLUGIN_IDS/DomainServiceMap` 聚合，`defs/index.ts` 统一导出 |
| `src/plugin/domains/shared.ts` | `LruTtlCache`、并发限制器、in-flight map、存储读写、安全 manager/service 解析、`formatDuration`、事件安全发射 |
| `src/plugin/domains/media.ts` / `stickers.ts` / `search.ts` / `stories.ts` / `calls.ts` / `notifications.ts` / `drafts.ts` / `filters.ts` / `contacts.ts` | 9 个领域的真实实现（工厂 `create*Domain` + 配置归一化 `normalize*Config`） |
| `src/plugin/plugins/domains/ids.ts` | `DOMAIN_PLUGIN_IDS`（稳定顺序，纯常量，供 config/plan/tests 使用） |
| `src/plugin/plugins/domains/plugin.ts` | `defineDomainServicePlugin` 通用 Provider 工厂（自动 `getRootScope`、注入 storage、fiber dispose、provide token） |
| `src/plugin/plugins/domains/*.ts` + `index.ts` | 9 个 Provider 插件（manifest：`svc.*`、trusted、`provides`、`inject`、默认配置、顺序 40–48）与 `DOMAIN_PLUGINS` 汇总 |
| `src/plugin/plugins/index.ts`、`config.ts`、`plan.ts`、`visibility.ts`、`index.ts` | 接入 BUILTIN_PLUGINS / DEFAULT_PLUGIN_CONFIG / plan profiles+bundles / trusted 可见性表 / 导出 |
| `src/plugin/plugins/ui/domains.ts`、`ui/settings.ts`、`ui/ids.ts`、`ui/index.ts` | `ui.settings.domains` 声明式 UI 插件；`UI_PLUGIN_IDS` 增加 `ui.settings.domains` |
| `src/plugin/tweb/domainStatusBridge.ts` | 无 Cordis 依赖的领域状态收集（供设置行与测试）；`collectDomainStatus()` 返回 active/disabled/summary/details |
| `src/components/sidebarLeft/tabs/settings.tsx` | `settingsRow` host 组件新增 `row: 'domains'` 行（显示领域状态与降级摘要） |
| `src/tests/pluginP3a.test.tsx` | 19 条 P3a 领域/集成/降级测试 |
| `src/tests/pluginKernel.test.tsx` / `pluginServices.test.tsx` / `pluginP15.test.tsx` / `pluginUI.test.tsx` | 同步内置插件清单/UI slot key 列表（仅追加新 id，不改变既有断言语义） |
| `docs/plugin-p3a-domains.md` | 本文档 |

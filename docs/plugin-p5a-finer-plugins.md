# Cordis-Telegram P5.1（P5a）：细粒度领域服务与 UI 部件插件化（104 个内置插件）

> 仓库：`zhouyunsheng31/Cordis-Telegram`（原 `zhouyunsheng31/tweb`，fork 自 `morethanwords/tweb`，GPL-3.0）
> 分支：`plugin-kernel`
> 状态：P5.1 已于 2026-12-19 落地（28 个新领域服务插件 + 27 个新 UI 部件插件，内置 active 插件由 49 增至 **104**；新增 `pluginP5a` 13 条 + `pluginP5aUI` 6 条测试，插件相关 15 个测试文件 **220/220** 通过；全量 `tsc --noEmit` 0 error；`vite build` 成功）
> 前置文档：`docs/plugin-architecture.md`、`docs/plugin-p1-services.md`、`docs/plugin-p1.5-config-visibility.md`、`docs/plugin-p2a-ui-slots.md`、`docs/plugin-p2b-external-runtime.md`、`docs/plugin-p3a-domains.md`、`docs/plugin-p3b-ui-panels-plugin-center.md`、`docs/plugin-p4b-ecosystem.md`
> 总计划：`docs/plugin-p5-plan.md`

---

## 0. 一句话结论

P5.1 在 P0–P4b 的内核/服务缝/可见性/UI slot/外部运行时之上，按蓝图继续把**真实且边界清晰**的功能拆成可独立启停的 Cordis 插件：

1. **28 个细粒度领域服务插件（trusted）**：在 P3a 的 9 个领域服务之外，把 `src/lib/appManagers/utils/*`（docs、photos、webFiles、webDocs、chats、communities、messages、reactions、polls、richMessage、privacy、gifts、payments、bots、inlineBots、attachMenuBots、news、peers、dialogs、users）与 `src/helpers/*`（文本清理/手机号/vCard/地图、Emoji 肤色、主题取色/渐变、快捷键、设置搜索、通用搜索索引、语言检测/翻译开关）拆成 28 个单职责服务；每个服务复用真实 helper，并补充缓存、队列、去重、并发限制、持久化、状态机与失败降级，不是空壳。
2. **27 个 UI 部件插件（external 声明式）**：新增 7 个 UI slot（`dialog.badges`、`sidebar.header.actions`、`sidebar.newChatButton`、`settings.versionButton`、`profile.closeButton`、`popup.title`、`composer.actionButtons`），并扩展现有 `chat.topbar.tools`（back/call/groupCall/groupCallMenu）与 `settings.page`（devices），把会话列表徽标、侧栏头部按钮、设置页设备行/版本按钮、资料面板关闭按钮、弹窗标题、输入栏 emoji/gift/scheduled/replyMarkup 按钮、聊天顶栏返回/通话按钮拆为可单独启停的插件；默认全开与原界面 DOM/行为一致，禁用/未加载/出错回落原实现，`show:false` 隐藏部件。

内置 active 插件数：**104**（P0 1 + P1 9 + 渲染器 3 + P3a 9 + P5.1 领域 28 + P2a/P3b/P5.1 UI 54）。服务 token 共 **9（P1 core）+ 9（P3a）+ 28（P5.1）= 46 个领域服务**；UI slot 共 **20（P2a/P3b）+ 7（P5.1）= 27 个**。

---

## 1. Part A：28 个细粒度领域服务插件（trusted）

位置：`src/plugin/services/defs/fine.ts`（定义/接口/类型增强）、`src/plugin/domains/fine/{files,chats,messages,misc}.ts`（真实实现）、`src/plugin/plugins/domains/fineIds.ts` + `fine.ts`（Provider 插件）、`src/plugin/plan.ts`（`fine-domains` bundle/profile 规则）、`src/plugin/visibility.ts`（trusted 可见性表）。

全部沿用 P3a 的 `defineDomainServicePlugin` 工厂：`visibility: 'trusted'`、`inject` 只依赖 P1 `app.*` 服务、`provides` 对应 token、`order` 60–87（排在 P3a 之后、UI 之前）、`ctx.effect` 释放 `service.dispose()`、懒解析 `rootScope.managers`、全部外部调用带 try/catch 降级。

| # | 插件 id | Token | inject | 真实实现 / 复用的 helpers | 默认配置 |
|---|---|---|---|---|---|
| 1 | `svc.docs` | `file.docs` | `app.files`, `app.storage` | `getDocumentDownloadOptions`、`getDocumentInput`、`getDocumentInputFileName`、`getDocumentNameToCopy`、`getDocumentURL`（URL 结果 LRU 缓存）、`isPlayableDocument`、`canVideoBeAnimated`、`getAudioAttribute`、`getAudioTitles`；统计与缓存清理 | `cacheTtlMs:300000`, `maxCacheEntries:64`, `persistCache:true` |
| 2 | `svc.photos` | `file.photos` | `app.files`, `app.storage` | `choosePhotoSize`（DPR 感知 + 缓存）、`chooseProfileVideoSize`、`getPhotoDownloadOptions`、`getPhotoInput`、`getPhotoMediaInput`、`generatePhotoForExtendedMediaPreview` | `maxCacheEntries:64`, `cacheTtlMs:300000`, `dprAware:true` |
| 3 | `svc.web-files` | `file.web` | `app.files`, `app.storage` | `getWebFileDownloadOptions`、`isWebFileLocation`、`getWebDocumentDownloadOptions`、`isWebDocument`、`resolveDownloadOptions`（按类型分派并缓存下载选项） | `maxCacheEntries:32`, `cacheTtlMs:300000` |
| 4 | `svc.downloads` | `file.downloads` | `app.files`, `app.storage` | 并发限制下载队列、按媒体 key 去重、`enqueue`/`downloadToDisc`、`cancel`、活动列表、历史持久化（`tweb.domain.downloads.history`）、`session/download-started|finished|failed` 事件 | `maxConcurrent:2`, `historyLimit:20`, `persistHistory:true`, `dedupe:true` |
| 5 | `svc.uploads` | `file.uploads` | `app.files`, `app.storage` | 并发限制上传队列、`upload`/`enqueue`/`cancel`、失败重试 `retry`（保留上次失败参数）、历史持久化（`tweb.domain.uploads.history`）、`session/upload-*` 事件 | `maxConcurrent:2`, `historyLimit:20`, `persistHistory:true`, `historyKey:'tweb.domain.uploads.history'` |
| 6 | `svc.chat-rights` | `chat.rights` | `app.chats`, `app.storage` | `hasRights`（按 chat/action/rights/thread 键 TTL 缓存）、`isParticipantAdmin/Creator/Banned/Member`、`getParticipantRank/PeerId`、`canEditAdmin`、`canOpenAdminEditor`、`getChatMembershipAction`、`combineParticipantBannedRights`、`removeChatBannedRightsFromParticipant`、`filterParticipantsByQuery`、`getParticipantsCount`、`getGroupStickerSet`、`canClearHistory`、`getMemberTagRole` | `cacheTtlMs:30000`, `maxCacheEntries:128` |
| 7 | `svc.communities` | `chat.communities` | `app.chats`, `app.storage` | `isCommunity`、`isCollapsedCommunity`、`getLinkedCommunityId`（分类结果 TTL 缓存）、`canRemoveCommunityPeer`、`getCommunityAddMode`、`isCommunityLinkedPeerJoined`、`isCommunityAdminCandidate` | `cacheTtlMs:60000`, `maxCacheEntries:128` |
| 8 | `svc.message-utils` | `msg.utils` | `app.messages`, `app.storage` | `canReplyToMessage`、`canSaveMessageMedia(WithNoForwards)`、`canSeeMessageMedia`、`canMessageHaveFactCheck`、`getMediaFromMessage`、`getMediaDurationFromMessage`、`getMessageThreadId`、`getPeerIdsFromMessage`（Set→数组）、`getPeerThreadKey`、`getPinnedMessagesKey`、`isForwardOfForward`、`isMentionUnread`、`isMessageRestricted`、`getMessageRestrictionReason`、`isOwnMessage`、`isTempId`、`isLocalMessage`、`repliesAreEqual`、`makeFullMid`/`splitFullMid`（带无 PeerId 原型时的安全兜底）、`getFwdFromName`、`isForceReplyMarkup`、`describe`（描述缓存） | `cacheTtlMs:60000`, `maxCacheEntries:128`, `enableDescribe:true` |
| 9 | `svc.reactions` | `msg.reactions` | `app.messages`, `app.storage` | `createEmojiReaction`、`availableReactionToReaction`、`docIdToReaction`、`getReactionDocId`、`reactionsEqual`、`filterReactionsAtUniqCap`、`resolveReactionsUniqMax`、`keepChosenReactions`、`overlayChosenReactions`、`getChosenReactions`、`getChatReactionsSummary`、`getPaidReactionSendAsPeerId`；已选回应 `rememberChosen/getChosen/clearChosen` 持久化（`tweb.domain.reactions.chosen`）+ `session/reaction-chosen` | `uniqMax:11`, `persistChosen:true`, `maxChosen:64`, `maxCacheEntries:64` |
| 10 | `svc.polls` | `msg.polls` | `app.messages`, `app.storage` | `canDeletePollAnswer`（可配删除窗口）、`getActivePollVoteRestriction`、`isExpiringPollVoteRestriction`、`parsePollVoteRestrictionError`（`classifyPollVoteError`）、`getPollVotePrecheckRestriction`、限制记录 `rememberRestriction/getRestriction` 持久化（`tweb.domain.polls.restrictions`）、`getPollCountryName` | `deletePeriodSeconds:300`, `restrictionTtlMs:600000`, `persistRestrictions:true` |
| 11 | `svc.rich-message` | `msg.rich` | `app.messages`, `app.storage` | `validateRichMessage`（校验结果缓存、默认 draft 可配）、`measureRichMessage`、`resolveRichMessageLimits`（`limits` 可配）、`toInputRichMessage`、`getRichMessageMedia`、`findRichMessageDocument`、`collectInputRichMessageReferences`、`hasRichMessageChecklist`、`toggleRichMessageChecklist`、`resolveRichMessageMapAvailability` | `draftByDefault:false`, `maxMeasureCache:32`, `limits:{}` |
| 12 | `svc.translation` | `msg.translation` | `app.storage` | 语言检测 `detectLanguageForTranslation`（结果缓存 + 持久化 `tweb.domain.translation.cache`、in-flight 语义）、`areTranslationsAvailable`、`getDoNotTranslateLanguages`、`addDoNotTranslateLanguage`、`wrapDoNotTranslateLanguages`、`rememberDetectedLanguage/getDetectedLanguage` + `session/translation-detected` | `maxCacheEntries:64`, `cacheTtlMs:600000`, `persistCache:true`, `manualAvailable:true` |
| 13 | `svc.privacy` | `privacy.rules` | `app.settings`, `app.storage` | `PrivacyType`、`getPrivacyRulesToKeep`、`getPrivacyRulesDetails`、`normalizeType`（字符串/枚举归一 + 默认类型）、`summarize`（允许/拒绝数量、MiniApps/Premium 标记） | `defaultType:1`（Contacts） |
| 14 | `svc.gifts` | `gift.utils` | `app.storage` | `getCollectibleName`（名称缓存）、`getStarGiftChannelPeerId`、`getStarGiftMessageTextDetails`、`getStarGiftSendPolicy`、`getUniqueGiftAttributes`、`getWornGiftSlug`、`inputStarGiftEquals`、`updateStarGift`（懒加载避免拉入 rootScope 单例） | `maxCacheEntries:64`, `cacheTtlMs:300000` |
| 15 | `svc.bots` | `bots.util` | `app.chats`, `app.storage` | `canReportBot`、`hasBotAdminRights`、`parseBotAdminRights`、`splitBotLinkList`、`mergeBotAdminRights`、`limitBotAdminRights`、`getBotAdminRightsForChat`、`getBotExistingAdminRights`、`getBotAddToChatScope`、`getAddBotToChatAction`、`resolveEphemeralCommand`、`BOT_ADMIN_RIGHTS` | `defaultScope:'all'` |
| 16 | `svc.inline-bots` | `inline.bots` | `app.storage` | `canSharePreparedMessageTo`、`generateQId`/`parseQId`、内联查询缓存 `rememberQuery/getQuery/clearQueries` 持久化（`tweb.domain.inlinebots.queries`，带容量淘汰）+ `session/inline-query` | `maxQueries:32`, `persistQueries:true` |
| 17 | `svc.attach-menu` | `attach.menu` | `app.storage` | `attachMenuBotMatchesPeer`、`getAttachMenuBotIcon`（图标缓存）、`filterBotsForPeer` | `cacheTtlMs:300000`, `maxCacheEntries:64` |
| 18 | `svc.news` | `news.core` | `app.chats`, `app.storage` | `groupNewsItems`、`isChannelInNews`、`getNewsAlbumKey`、`group`（把消息/相册分组封装为可序列化结构，受 `maxGroups` 限制） | `maxGroups:200` |
| 19 | `svc.payments` | `pay.util` | `app.storage` | `formatStarsAmount`、`starsAmountNanounits`、`getStarsSubscriptionPresentation`（展示缓存）、`getStarsTransactionPresentation`、`starsTransactionProviders` | `maxCacheEntries:64`, `cacheTtlMs:60000` |
| 20 | `svc.text-utils` | `text.utils` | `app.storage` | `cleanUsername`、`clearBadCharsAndTrim`、`fixCyrillic`、`latinizeString`、`formatPhoneNumber`、`parseVcard`、`makeGoogleMapsUrl`、`getPollCountryName`、`prepareTextWithEntitiesForCopying`/`getCopiedTextWithEntities`（懒加载）、`sliceMessageEntities` | `latinizeSearch:true`, `defaultPhoneCountry:''` |
| 21 | `svc.emoji-text` | `emoji.text` | `app.storage` | `getEmojiSkinToneVariants`（缓存）、`getEmojiSkinToneBase`、`getEmojiSkinTone`、`isEmojiWithSkinTone`、`stripSkinTone` | `maxCacheEntries:128`, `cacheTtlMs:600000` |
| 22 | `svc.theme-utils` | `theme.utils` | `app.settings`, `app.storage` | `makeColorWallPaper`、`computeLockColor`、`averageColorFromImageSource`、`getRowIconBackgroundColor`、`getRowIconBackground`、`rgbToHsv`、`getGradientPixels`、`GRADIENT_PHASES` | `maxCacheEntries:64`, `cacheTtlMs:300000` |
| 23 | `svc.shortcuts` | `ui.shortcuts` | `app.storage` | `addShortcutListener`、组合键 `normalizeCombo/parseCombo/matchesCombo`、冲突检测 `findConflict`、受管监听 `register/listRegistered`（dispose 时全部移除） | `enableGlobal:true`, `preventByDefault:true` |
| 24 | `svc.settings-search` | `settings.search` | `app.storage` | `searchSettings`、`getSections/getEntries`、`getSectionPathKeys/getSectionDepth`（懒加载避免测试/启动拉入 rootScope）、最近搜索 `getRecent/bumpRecent/clearRecent` 持久化（`tweb.domain.settingsSearch.recent`）+ `session/settings-search-recent` | `maxRecent:8`, `persistRecent:true`, `maxResults:30` |
| 25 | `svc.peers` | `peer.utils` | `app.chats`, `app.storage` | `getPeerId(WithSelf)`、`getPeerChannelId`、`getPeerActiveUsernames`、`getPeerEditableUsername`、`getPeerPhoto`、`isAnyChat`、`isUser`、`isCollectibleUsername`、`isPeerRestricted`、`isSuspiciousPeer`、`getChatMigratedTo`、`getPeerColorIndexById`、`getFakeUserIdForJustName`、`getAutoDeleteUnavailablePeerIds`、`DialogColors`、`describe` 缓存 | `cacheTtlMs:60000`, `maxCacheEntries:256`, `enableDescribe:true` |
| 26 | `svc.dialogs` | `dialog.utils` | `app.chats`, `app.storage` | `getDialogKey/Index/IndexKey/ThreadId`、`isDialog`、`isArchivedDialog`、`getFolderTabsOrder`、`getFolderPinLimitType`、`movePinnedKey`、`sortEntries`（按 key asc/desc 稳定排序） | `defaultSort:'asc'`, `maxSortEntries:1000` |
| 27 | `svc.users-util` | `user.utils` | `app.users`, `app.storage` | `canSendToUser`、`getUserStatusForSort`、`sortContacts`（带无 PeerId 原型时按姓名排序兜底）、`getContactSection`、`filterContacts`（按姓名/用户名过滤） | `defaultSortMode:'online'`, `maxResults:200` |
| 28 | `svc.search-index` | `search.index` | `app.storage` | `SearchIndex`（tweb 既有搜索索引）封装：`index/indexArray/remove/search/clear/size`、对象数量上限、统计 | `minChars:0`, `fullWords:false`, `maxObjects:5000` |

说明：
- `src/plugin/domains/fine/misc.ts` 中对会拉入 `rootScope`/`langPack` 单例的 helper（`settingsSearch`、`updateStarGift`、`prepareTextWithEntitiesForCopying`）使用**函数内动态 import**，既保持服务接口，又避免模块加载时把重型 UI 链拖入内核/测试环境。
- 所有方法都经 `makeTracker`/`track` 包裹：helper 缺参数、manager 抛错或返回异常类型时返回安全默认值并计数（`getStats()` 可查 `calls/errors/lastError`）。
- 持久化统一走 `app.storage` 的 localStorage 包装（同 P3a 边界）。
- `svc.downloads` / `svc.uploads` 通过注入的 `app.files`（或 rootScope 的 `apiFileManager`）真实调用下载/上传，支持并发队列、取消、重试与历史。
- 服务事件均为 `session/*` 域：`session/download-started|finished|failed`、`session/upload-started|finished|failed`、`session/reaction-chosen`、`session/poll-restriction`、`session/translation-detected`、`session/inline-query`、`session/settings-search-recent`。

### 1.1 配置 / 启停 / bundle / 降级

- **默认**：`DEFAULT_PLUGIN_CONFIG` 自动追加 28 行（enabled:true）；`BUILTIN_PLUGINS` 顺序：`app-bridge` → P1 9 → `markdown/latex/a2ui` → P3a 9 → P5.1 28 → UI（按 `UI_PLUGIN_IDS` 字母序）。
- **`fine-domains` bundle**：一次启用/禁用 28 个领域插件；`minimal` profile 全部禁用（`config:profile`）；`standard`/`web`/`experimental`/`all` 全开。
- **URL**：`?plugins=-svc.docs,-svc.uploads`、`?plugins=all,-svc.reactions`、白名单 `?plugins=svc.docs,svc.downloads`；`?plugins=0` 语义不变。
- **运行时**：`__twebPlugins.disable('svc.docs')` / `.enable(...)` / `.reload(...)` / `.setConfig(...)`（host 上为 `setPluginConfig`）；禁用即撤销 token，依赖它的插件进入 `PENDING`；重新启用自动恢复。
- **级联**：禁用 `svc.files` → `svc.docs/photos/web-files/downloads/uploads` 全部 `PENDING`（缺 `app.files`）；禁用 `svc.storage` → 28 个全部 `PENDING`；其余领域不受影响（测试覆盖）。
- **降级**：rootScope 抛错或 manager 缺失时，各服务仍 active、`isAvailable() === true`、调用返回安全值（如 `file.downloads.download` 返回 `{ok:false,error:'files-unavailable'}`，`msg.utils.canReplyToMessage({}) === false`）。

---

## 2. Part B：7 个新 UI slot + 27 个 UI 部件插件（external 声明式）

### 2.1 新 slot（`src/plugin/ui/types.ts`）

所有新 slot 均为 `visibility: 'external'`、`kind: 'first'`；宿主桥接组件通过声明式 `{type:'host', component, props}` 调用，外部插件只能提交声明式 schema（不能携带回调）。

| slot | keyed | 说明 | 接入点与回落 |
|---|---|---|---|
| `dialog.badges` | 是 | 会话列表项徽标/状态：`unread`/`unreadAvatar`/`mentions`/`reactions`/`pollVotes`/`gram`/`botApp`/`muted`/`pinnedTime`/`pinnedSortable` | `src/components/dialogElement.ts` 的 `create*Badge`/`createBotAppButton`/`setMuted`/`createTimePill`/`createSortableIcon` 统一走 `resolveBadgeNode(key, fallback)`；禁用回落原构建器，`show:false` 不渲染该徽标；`null` 不影响原状态机其余步骤 |
| `sidebar.header.actions` | 是 | 左侧栏头部操作：`tools`/`update`/`emojiStatus`/`lock`/`newsToggle` | `src/components/sidebarLeft/index.ts` 的 `resolveHeaderAction(key, fallback)`；按钮改为可空并加 `?.` 守卫（`toolsBtn/updateBtn/statusBtnIcon/lockButtonElement/newsToggle/newBtnMenu`），禁用回落原 DOM 构造 |
| `sidebar.newChatButton` | 否 | 左侧栏新建会话菜单按钮 | `resolveNewChatButton()`（`resolveSlotFirstNode`）；`null` 时不插入 |
| `settings.versionButton` | 否 | 设置页底部版本号/实验功能按钮 | `src/components/sidebarLeft/tabs/settings.tsx` 的 `createSlotFirstAccessor` + `Show` 回落原按钮；`renderSolidSlotNode` 保留 Solid 绑定 |
| `profile.closeButton` | 否 | 右侧资料/共享媒体面板关闭/返回按钮 | `src/components/sidebarRight/tabs/sharedMedia.tsx`：`resolveSlotFirstNode`；回落原 `Button('btn-icon sidebar-close-button')`，仍由外部追加 `animated-close-icon` 与 `state-back` |
| `popup.title` | 否 | 弹窗标题区域 | `src/components/popups/indexTsx.tsx` `PopupElement.Title`：`createSlotFirstAccessor` + `Show`；host 组件通过 `renderSolidSlotNode` 返回原 `popup-title` JSX |
| `composer.actionButtons` | 是 | 输入栏侧边按钮：`emoji`/`gift`/`scheduled`/`replyMarkup` | `src/components/chat/input.ts` 的 `resolveComposerActionButton(key, fallback)`；按钮改为可空并加守卫（`btnToggleEmoticons`/`btnSendGift`/`btnScheduled`/`btnToggleReplyMarkup`，`ReplyKeyboard.btnHover` 在隐藏时用脱离文档的占位按钮） |

扩展的现有 slot：
- `chat.topbar.tools` 新增 key：`back`（返回/关闭按钮）、`call`（语音通话）、`groupCall` / `groupCallMenu`（视频通话与直播菜单）；`ChatTopbar.createTopbarToolDefault` 增加对应构建器，`createSlottedTopbarTool` 白名单同步扩展；`btnBack/btnCall/btnGroupCall/btnGroupCallMenu` 全部可空并加守卫（`attachClickEvent`/`replaceButtonIcon`/`pushButtonToVerify` 已支持空值）。
- `settings.page` 新增 key：`devices`（Devices/活跃会话行，原 `onDevicesClick` 逻辑与 `authCount` 信号不变）。

### 2.2 27 个新内置 UI 插件（`src/plugin/plugins/ui/p5a.ts`）

全部 `createUISlotPlugin`：`visibility:'external'`、`inject:['uiContributions']`、`order:120`、`tags` 含 `p5a`、manifest 声明式 `contributes.ui`（host 节点）、默认 `show:true`。宿主组件名与 `props` 与 slot key 一一对应。

| 插件 id | 贡献 slot / keys | 宿主组件 |
|---|---|---|
| `ui.composer.button.emoji` | `composer.actionButtons`：`emoji` | `composerActionButton` (`button:'emoji'`) |
| `ui.composer.button.gift` | `composer.actionButtons`：`gift` | `composerActionButton` (`button:'gift'`) |
| `ui.composer.button.scheduled` | `composer.actionButtons`：`scheduled` | `composerActionButton` (`button:'scheduled'`) |
| `ui.composer.button.replyMarkup` | `composer.actionButtons`：`replyMarkup` | `composerActionButton` (`button:'replyMarkup'`) |
| `ui.dialog.badge.unread` | `dialog.badges`：`unread` | `dialogBadge` (`badge:'unread'`) |
| `ui.dialog.badge.unreadAvatar` | `dialog.badges`：`unreadAvatar` | `dialogBadge` |
| `ui.dialog.badge.mentions` | `dialog.badges`：`mentions` | `dialogBadge` |
| `ui.dialog.badge.reactions` | `dialog.badges`：`reactions` | `dialogBadge` |
| `ui.dialog.badge.pollVotes` | `dialog.badges`：`pollVotes` | `dialogBadge` |
| `ui.dialog.badge.gram` | `dialog.badges`：`gram` | `dialogBadge` |
| `ui.dialog.badge.botApp` | `dialog.badges`：`botApp` | `dialogBadge` |
| `ui.dialog.badge.muted` | `dialog.badges`：`muted` | `dialogBadge` |
| `ui.dialog.badge.pinnedTime` | `dialog.badges`：`pinnedTime` | `dialogBadge` |
| `ui.dialog.badge.pinnedSortable` | `dialog.badges`：`pinnedSortable` | `dialogBadge` |
| `ui.popups.title` | `popup.title` | `popupTitle` |
| `ui.profile.closeButton` | `profile.closeButton` | `profileCloseButton` |
| `ui.settings.devices` | `settings.page`：`devices`（contribution id `page.devices`） | `settingsRow` (`row:'devices'`) |
| `ui.settings.versionButton` | `settings.versionButton` | `settingsVersionButton` |
| `ui.sidebar.action.tools` | `sidebar.header.actions`：`tools` | `sidebarHeaderAction` (`action:'tools'`) |
| `ui.sidebar.action.update` | `sidebar.header.actions`：`update` | `sidebarHeaderAction` |
| `ui.sidebar.action.emojiStatus` | `sidebar.header.actions`：`emojiStatus` | `sidebarHeaderAction` |
| `ui.sidebar.action.lock` | `sidebar.header.actions`：`lock` | `sidebarHeaderAction` |
| `ui.sidebar.action.newsToggle` | `sidebar.header.actions`：`newsToggle` | `sidebarHeaderAction` |
| `ui.sidebar.newChatButton` | `sidebar.newChatButton` | `sidebarNewChatButton` |
| `ui.chat.topbar.back` | `chat.topbar.tools`：`back` | `chatTopbarButton` (`button:'back'`) |
| `ui.chat.topbar.call` | `chat.topbar.tools`：`call` | `chatTopbarButton` (`button:'call'`) |
| `ui.chat.topbar.groupCall` | `chat.topbar.tools`：`groupCall`、`groupCallMenu` | `chatTopbarButton` |

语义：启用时贡献注册、宿主组件返回与原代码等价的 DOM/Solid 节点；禁用/内核未加载时贡献注销、接入点回落原实现；`show:false` 返回 `null` 隐藏该部件；宿主组件抛错由 `UISlotRegistry` 隔离并回落原实现（新测试覆盖）。

配置示例：
```js
__twebPlugins.disable('ui.dialog.badge.unread')          // 会话列表未读徽标回落原实现
__twebPlugins.setConfig('ui.sidebar.action.update', {show: false}) // 隐藏 Update 按钮
__twebPlugins.disable('ui.composer.button.gift')          // 输入栏礼物按钮回落原实现
__twebPlugins.disable('ui.chat.topbar.call')              // 通话按钮回落原实现
```
URL：`?plugins=-ui.dialog.badge.pinnedTime,-ui.settings.devices` 等。

### 2.3 外部边界

新 slot 默认 external，external 插件只能提交声明式 schema，宿主组件由可信宿主代码提供。P4b 的外部包 slot 权限映射（`ui.slot:settings/emoticons/topbar/sidebar/profile/popup/toolbar`）**未新增**到 P5.1 的 slot 上：外部沙箱包目前不能向 `dialog.badges`、`sidebar.header.actions`、`composer.actionButtons` 等新 slot 贡献（manifest 校验拒绝），不引入任何新的绕过通道；如需开放须在后续批次按 P4b 的窄能力 + 默认拒绝流程逐项评审。

---

## 3. 测试与验证（2026-12-19）

新增测试文件（`src/tests/`）：
- `pluginP5a.test.tsx`（13 条）：28 个定义/token/插件/默认配置/无环依赖/`fine-domains` bundle/`minimal` 禁用/trusted 可见性与 external 注入被拒；全量 boot active + token 可解析；docs/photos/web 缓存与 helper 输出；downloads/uploads 队列去重/持久化/重试/事件；chat-rights/communities/peers/dialogs/users 缓存与 helper；msg.utils/reactions/polls/rich/translation（含已选回应与投票限制跨 reload、配置 reload 生效）；privacy/gifts/bots/inline-bots/attach-menu/news/payments；text/emoji/theme/shortcuts/search-index/settings-search（最近搜索持久化）；禁用 `svc.files` 级联 pending/恢复、禁用 `svc.storage` 全量 pending/恢复、单领域禁用/重载、`setPluginConfig` 生效；rootScope 抛错时 28 个服务安全降级。
- `pluginP5aUI.test.tsx`（6 条）：7 个新 slot 定义（kind/keyed/visibility）；27 个新 UI 插件默认行/`UI_PLUGINS`/active/external/inject；各 slot key→plugin 映射与 manifest schema（host 组件/props）；keyed slot 解析/禁用回落/`show:false` 隐藏/host 组件抛错隔离回落；非 keyed slot 解析/回落/隐藏 + Solid `UISlotFirst` 启停热切换；`chat.topbar.tools` 全部 key 解析。

回归（15 个文件，220 条全部通过）：
```
vitest run \
  src/tests/pluginP5a.test.tsx src/tests/pluginP5aUI.test.tsx \
  src/tests/pluginKernel.test.tsx src/tests/pluginServices.test.tsx src/tests/pluginP15.test.tsx \
  src/tests/pluginUI.test.tsx src/tests/pluginUIToolbar.test.ts \
  src/tests/pluginExternalSdk.test.ts src/tests/pluginExternalRuntime.test.tsx \
  src/tests/pluginP3a.test.tsx src/tests/pluginP3b.test.tsx src/tests/pluginP4b.test.tsx \
  src/tests/solidMessageText.test.tsx src/tests/solidMessageBody.test.tsx src/tests/bubbleImportedForward.test.ts
```
结果：**15 files / 220 tests passed**（P4b 基线 201 + P5.1 新增 19）。

同步更新的既有测试断言（仅追加/修正预期清单，不改变原语义）：
- `pluginKernel.test.tsx`、`pluginServices.test.tsx`、`pluginP15.test.tsx` 的 `BUILTIN_PLUGINS` 预期 id 列表加入 28 个 `svc.*` 与 27 个 `ui.*`；
- `pluginUI.test.tsx` 的 `settings.page` keys 与 `slotPlugins('settings.page')` 加入 `devices:page.devices:ui.settings.devices`；
- `pluginP3b.test.tsx` 的 `chat.topbar.tools` 映射加入 `back/call/groupCall/groupCallMenu`。

类型检查与构建：
- 全量 `tsc --noEmit`（TS 7.0.2，`NODE_OPTIONS=--max-old-space-size=2048` + 2 GB swap）：**0 error**（见 `docs/plugin-p5-plan.md` / 提交记录）。
- `vite build`：成功（`copyPublicDir: false`，产物在 `dist/`）；`node scripts/check-bundle-mangling.mjs dist` 视本机内存/时间在 CI 运行。

---

## 4. 已知边界与遗留

1. **领域服务是 helper 级服务，不是 manager 全量搬运**：28 个服务把 tweb 现有纯 helper 与少量队列/缓存/持久化组合成可启停服务；`app.api.*`、`appManagers` 里的重型 manager（`apiManager`、`appMessagesManager` 内部状态、`appCallsManager` 信令、`appPaymentsManager` 等）仍以 P1 的 `app.*` facade 形式存在，后续批次可继续把 `appManagers/utils/{account,aiTones,authorizationAutoconfirmPeriod,bots(剩余),docs(剩余),download,keyedQueue,messageId,optimisticListChanges,payments(剩余),photos(剩余),polls(部分),privacy(部分),reactions(部分),storages,stories(部分),users(部分),webFiles,webDocs}` 中尚未覆盖的 helper 拆为后续 `svc.*`（详见 `docs/plugin-p5-plan.md` 剩余清单）。
2. **UI 集成只覆盖 7 个新 slot + 2 个扩展 slot 的真实接入点**：`dialogElement.ts`、`settings.tsx`、`topbar.ts`、`sidebarLeft/index.ts`、`sharedMedia.tsx`、`popups/indexTsx.tsx`、`input.ts` 的改动均保持原实现为 fallback；集成文件在 jsdom 单测/槽位契约测试与全量 tsc 下验证，**未在真实浏览器 E2E 中逐项点击**（浏览器 E2E 仍以 P4b 的 `scripts/plugin-e2e.mjs` 为基线，P5.1 未扩展新用例；建议 P5.3/P5.5 补 UI E2E）。
3. **msg.polls / rich-message 的部分 helper 断言** 依赖 tweb 的 TL 数据形态（空 blocks 返回 `error:'empty'` 或 `'invalid'` 取决于实现版本）；测试已按当前 helper 实际输出断言，未修改原 helper 语义。
4. **`svc.settings-search` 的 `search/getSections/getEntries/getPathKeys/getDepth` 为异步（动态 import）**：避免加载时拉入 `rootScope`/`langPack` 重型链；调用方需 `await`。其余方法（最近搜索）同步。
5. **新 slot 尚未映射到外部包权限**（见 §2.3）：内置插件完全可用，外部本地包暂不能向这些 slot 贡献；这是有意的安全默认。
6. **P5.1 文档中的数量**：active 内置插件 104 = `app-bridge` 1 + P1 `svc.*` 9 + 渲染器 `markdown/latex/a2ui` 3 + P3a 领域 9 + P5.1 领域 28 + UI 54（P2a 12 + P3b 15（`ui.settings.domains` + 14 个面板/中心插件）+ P5.1 27；完整顺序见 `src/plugin/plugins/ui/ids.ts`）。合计 1+9+3+9+28+54 = **104**。
7. **`dist/` 未提交**（`.gitignore` 忽略）；`vite build` 产物用于本机验证。

---

## 5. 代码位置

| 路径 | 说明 |
|---|---|
| `src/plugin/services/defs/fine.ts` | 28 个细粒度服务定义（token/接口/`FINE_DOMAIN_DEFINITIONS`/“Cordis Context 类型增强”） |
| `src/plugin/services/defs/index.ts` | `export * from './fine'` |
| `src/plugin/domains/fine/files.ts` | docs/photos/web-files/downloads/uploads 实现 |
| `src/plugin/domains/fine/chats.ts` | chat-rights/communities/peers/dialogs/users-util 实现 |
| `src/plugin/domains/fine/messages.ts` | message-utils/reactions/polls/rich-message/translation 实现 |
| `src/plugin/domains/fine/misc.ts` | privacy/gifts/bots/inline-bots/attach-menu/news/payments/text-utils/emoji-text/theme-utils/shortcuts/settings-search/search-index 实现 |
| `src/plugin/plugins/domains/fineIds.ts` / `fine.ts` | `FINE_DOMAIN_PLUGIN_IDS` 与 28 个 Provider 插件 |
| `src/plugin/plugins/domains/index.ts`、`src/plugin/plugins/index.ts` | `FINE_DOMAIN_PLUGINS` 接入 `BUILTIN_PLUGINS` |
| `src/plugin/config.ts`、`plan.ts`、`visibility.ts`、`index.ts` | 默认配置行、`fine-domains` bundle、`minimal` 禁用、trusted 可见性、导出 |
| `src/plugin/ui/types.ts` | 7 个新 slot 定义、上下文类型与 `UISlotContexts` 扩展 |
| `src/plugin/plugins/ui/p5a.ts`、`ids.ts`、`index.ts` | 27 个新 UI 插件；`UI_PLUGIN_IDS` 按字母序重排（含新 id） |
| `src/components/dialogElement.ts` | `dialog.badges` 接入（`resolveBadgeNode` + 10 个徽标/胶囊/拖动图标） |
| `src/components/sidebarLeft/tabs/settings.tsx` | `settings.page` devices 行、`settings.versionButton` slot 接入 |
| `src/components/sidebarLeft/index.ts` | `sidebar.header.actions`（tools/update/emojiStatus/lock/newsToggle）与 `sidebar.newChatButton` 接入 + 空值守卫 |
| `src/components/sidebarRight/tabs/sharedMedia.tsx` | `profile.closeButton` 接入 |
| `src/components/popups/indexTsx.tsx` | `popup.title` 接入 |
| `src/components/chat/topbar.ts` | `chat.topbar.tools` 扩展（back/call/groupCall/groupCallMenu）+ 空值守卫 |
| `src/components/chat/input.ts` | `composer.actionButtons`（emoji/gift/scheduled/replyMarkup）接入 + 构建器拆分 + 空值守卫 |
| `src/tests/pluginP5a.test.tsx` | 13 条领域服务/降级测试 |
| `src/tests/pluginP5aUI.test.tsx` | 6 条 UI slot/插件测试 |
| `docs/plugin-p5-plan.md` | P5 总计划、验收标准、剩余未拆清单与优先级 |
| `docs/plugin-p5a-finer-plugins.md` | 本文档 |

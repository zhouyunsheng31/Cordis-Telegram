# Cordis-Telegram P5.3（P5c）：剩余 UI 大区域插件化（197 个内置插件 / 55 个 UI slot）

> 仓库：`zhouyunsheng31/Cordis-Telegram`（原 `zhouyunsheng31/tweb`，fork 自 `morethanwords/tweb`，GPL-3.0）
> 分支：`plugin-kernel`
> 状态：P5.3 已于 2026-12-19 落地（6 个新 keyed UI slot + **69 个** external 声明式 UI 区域插件；内置 active 插件由 128 增至 **197**；UI slot 由 49 增至 **55**；新增 `pluginP5c` 6 条 + `pluginP5cUI` 3 条 = **9 条新测试**；插件相关 19 个测试文件 **271/271** 通过；全量 `tsc --noEmit` 0 error；`vite build` 成功 + `check-bundle-mangling` 通过；真实 Chromium E2E 通过（197 active / 55 slots / P5.3 URL 过滤 / 0 page error））
> 前置文档：`docs/plugin-architecture.md`、`docs/plugin-p5-plan.md`、`docs/plugin-p5-coverage.md`、`docs/plugin-p5b-message-render.md`

---

## 0. 一句话结论

P5.3 按蓝图和 P5 剩余清单，把设置子页、弹窗主体、输入栏附件菜单、媒体查看器工具栏、表情/贴纸/GIF 面板内容、消息上下文菜单操作项这 6 类剩余 UI 大区域拆成**可独立启停、可配置、失败可回落**的真实 Cordis 插件：

1. **6 个新 keyed `first` slot**（`src/plugin/ui/types.ts`）：`sidebar.tab`、`popup.body`、`composer.attachMenu`、`mediaViewer.toolbar`、`emoticons.tabContent`、`chat.contextMenu.item`，全部默认 `visibility: 'external'`、`keyed: true`、`kind: 'first'`。
2. **69 个 external 声明式 UI 插件**（`src/plugin/plugins/ui/p5c.ts`，全部 `createUISlotPlugin`：`inject:['uiContributions']`、`visibility:'external'`、manifest `contributes.ui` host schema、默认 `{show:true}`）：
   - `sidebar.tab`：**19** 个设置/侧栏子页（general/notifications/data/privacy/language/experimental/activeSessions/webSessions/passkeys/shortcuts/stickers/speakers/folders/editProfile/chatBackground/powerSaving/privacyMessages/quickReaction/twoStep）
   - `popup.body`：**13** 个主要弹窗主体（forward/pickUser/chooseGift/chooseStory/linkQrCode/payment/stars/sendGift/giftPremium/stickers/createPoll/reportAd/storyViewers）
   - `composer.attachMenu`：**13** 个输入栏附件菜单项（media/audio/document/music/location/article/collage/slideshow/editMedia/giftPremium/sendMoney/poll/checklist）
   - `mediaViewer.toolbar`：**8** 个媒体查看器工具栏按钮（edit/delete/forward/copy/download/rotate/zoomin/close）
   - `emoticons.tabContent`：**3** 个表情/贴纸/GIF 面板内容容器（emoji/stickers/gifs）
   - `chat.contextMenu.item`：**13** 个消息上下文菜单操作项（reply/quote/edit/copy/save/translate/pin/unpin/download/forward/report/delete/select）
3. **真实接入点**（全部默认委托原实现，禁用/未加载/出错回落原 UI，`show:false` 隐藏）：
   - `src/components/solidJsTabs/scaffoldSolidJSTab.tsx`：`renderSolidJSTab` 新增可选 `slotKey`（tab 标题 `LangPackKey`），`TabSlotHost` 用 `createSlotFirstAccessor('sidebar.tab', …, key)` 热替换；host 组件 `tabContent` 在相同 `SolidJSHotReloadGuardProvider` / `PromiseCollector` / `SuperTabProvider` 下渲染原组件；两处 scaffold `init` 传入解析后的标题 key。
   - `src/components/popups/indexTsx.tsx`：`PopupElement` 新增可选 `popupKey`，`PopupContextValue.popupKey`；`PopupElement.Body` 用 `createSlotFirstAccessor('popup.body', …, popupKey)`，host 组件 `popupBody` 用 `renderSolidSlotNode` 经 `PopupContext.Provider` 渲染原 children；13 个弹窗文件分别传 `popupKey`（`pickUser` 支持 options.popupKey，`forward` 传 `popupKey:'forward'`）。
   - `src/components/chat/input.ts`：构造 `this.attachMenuButtons` 后调用 `applyAttachMenuSlots(this.attachMenuButtons, this.chat)`；按 `richMessageAction`/音乐项映射 key，host 组件 `attachMenuItem` 返回原 `ButtonMenuItemOptionsVerifiable` 对象；`show:false` 从菜单移除。
   - `src/components/mediaViewer/base.ts`：工具栏按钮循环（`topButtons + download/rotate/zoomin/close`）改为 `resolveMediaViewerToolbarButton(name, 'mediaViewer', buildButton)`；默认 host 返回原 `ButtonIcon`，禁用回落，`show:false` 加 `hide`；原 click/权限/可见性逻辑不变。
   - `src/components/emoticonsDropdown/index.ts`：`init()` 里 `tabsToRender` 容器改为按 `emoji/stickers/gifs` 调 `resolveEmoticonsTabContent`，默认返回原 `tab.container`，`show:false` 加 `hide`。
   - `src/components/chat/contextMenu.ts`：`ChatContextMenuButton.localName` 扩展 13 个 key；主 `this.buttons` 构造后调 `applyContextMenuItemSlots(this.buttons, {chat, message})`；host 组件 `contextMenuItem` 返回原菜单项对象；`show:false` 过滤移除。
4. **辅助桥**（`src/plugin/tweb/p5cIntegrations.ts`，不依赖宿主模块，无活动宿主时自动回落）：`applyAttachMenuSlots`、`applyContextMenuItemSlots`、`resolveMediaViewerToolbarButton`、`resolveEmoticonsTabContent`，以及 `ATTACH_MENU_PLUGIN_KEYS` / `CONTEXT_MENU_SLOT_KEYS` 常量。
5. **`renderSolidSlotNode` 片段修复**（`src/plugin/tweb/UISlotSolid.tsx`）：Solid 工厂返回多根节点/片段时不再只取第一个节点，而是返回带 `display: contents` 的宿主容器（单根节点保持原行为），popup body 等内容安全。
6. **数字**：内置 active 插件 **197** = 1 `app-bridge` + 46 service plugins + 7 message renderers + **143** UI plugins（74 既有 + 69 P5.3）；UI slot **55** = 49 既有 + 6 P5.3；领域服务 token 仍 46（trusted）；消息渲染器仍 7。

---

## 1. 新 slot 定义

`src/plugin/ui/types.ts`（`BUILTIN_UI_SLOT_DEFINITIONS` + `UISlotContexts`）：

| slot | kind | keyed | visibility | contextFields | 说明 |
|---|---|---|---|---|---|
| `sidebar.tab` | first | ✅ | external | `title`, `tab`, `payload` | 侧栏/设置子页内容宿主；key 为 tab 标题 `LangPackKey`；默认 host `tabContent` 委托原 scaffold 组件；禁用回落；`show:false` 隐藏 |
| `popup.body` | first | ✅ | external | `popup` | 弹窗主体内容；key 为 `PopupElement.popupKey`；默认 host `popupBody` 委托原 children；禁用回落；`show:false` 隐藏主体 |
| `composer.attachMenu` | first | ✅ | external | `key`, `chat` | 输入栏附件菜单项；host `attachMenuItem` 返回原菜单选项对象；禁用回落；`show:false` 移除该菜单项 |
| `mediaViewer.toolbar` | first | ✅ | external | `key`, `viewer` | 媒体查看器工具栏按钮；host `mediaViewerToolbarButton` 返回原 `ButtonIcon`；禁用回落；`show:false` 隐藏 |
| `emoticons.tabContent` | first | ✅ | external | `key`, `tab` | 表情/贴纸/GIF 面板内容容器；host `emoticonsTabContent` 返回原 `tab.container`；禁用回落；`show:false` 隐藏 |
| `chat.contextMenu.item` | first | ✅ | external | `key`, `chat`, `message` | 消息上下文菜单操作项；host `contextMenuItem` 返回原菜单选项对象；禁用回落；`show:false` 隐藏该操作 |

新 slot 未加入外部包 `ui.slot:*` 权限映射（外部包仍默认拒绝新增 slot 权限，沿用 P4b 审查流程逐项开放）。

---

## 2. 插件清单（69）

### 2.1 设置/侧栏子页（`sidebar.tab`，19）

| 插件 id | 名称 | tab 标题 key |
|---|---|---|
| `ui.settings.tab.general` | 设置-通用子页 | `Telegram.GeneralSettingsViewController` |
| `ui.settings.tab.notifications` | 设置-通知子页 | `Telegram.NotificationSettingsViewController` |
| `ui.settings.tab.data` | 设置-数据与存储子页 | `DataSettings` |
| `ui.settings.tab.privacy` | 设置-隐私与安全子页 | `AccountSettings.PrivacyAndSecurity` |
| `ui.settings.tab.language` | 设置-语言子页 | `Telegram.LanguageViewController` |
| `ui.settings.tab.experimental` | 设置-实验功能子页 | `Experimental.Title` |
| `ui.settings.tab.activeSessions` | 设置-活跃会话子页 | `SessionsTitle` |
| `ui.settings.tab.webSessions` | 设置-网页会话子页 | `WebSessionsTitle` |
| `ui.settings.tab.passkeys` | 设置-通行密钥子页 | `Privacy.Passkeys` |
| `ui.settings.tab.shortcuts` | 设置-键盘快捷键子页 | `KeyboardShortcuts.Title` |
| `ui.settings.tab.stickers` | 设置-贴纸与表情子页 | `StickersName` |
| `ui.settings.tab.speakers` | 设置-扬声器与摄像头子页 | `AccountSettings.SpeakersAndCamera` |
| `ui.settings.tab.folders` | 设置-聊天文件夹子页 | `ChatList.Filter.List.Title` |
| `ui.settings.tab.editProfile` | 设置-编辑资料子页 | `EditAccount.Title` |
| `ui.settings.tab.chatBackground` | 设置-聊天背景子页 | `ChatBackground` |
| `ui.settings.tab.powerSaving` | 设置-省电模式子页 | `LiteMode.Title` |
| `ui.settings.tab.privacyMessages` | 设置-隐私消息子页 | `PrivacyMessages` |
| `ui.settings.tab.quickReaction` | 设置-双击回应子页 | `DoubleTapSetting` |
| `ui.settings.tab.twoStep` | 设置-两步验证子页 | `TwoStepVerificationTitle` |

### 2.2 弹窗主体（`popup.body`，13）

| 插件 id | popupKey | 弹窗来源 |
|---|---|---|
| `ui.popup.body.forward` | `forward` | `popups/forward.tsx`（经 `showPickUserPopup`） |
| `ui.popup.body.pickUser` | `pickUser` | `popups/pickUser.tsx`（默认） |
| `ui.popup.body.chooseGift` | `chooseGift` | `popups/chooseGiftPopup.tsx` |
| `ui.popup.body.chooseStory` | `chooseStory` | `popups/chooseStoryPopup.tsx` |
| `ui.popup.body.linkQrCode` | `linkQrCode` | `popups/linkQrCode.tsx` |
| `ui.popup.body.payment` | `payment` | `popups/payment.tsx` |
| `ui.popup.body.stars` | `stars` | `popups/stars.tsx` |
| `ui.popup.body.sendGift` | `sendGift` | `popups/sendGift.tsx` |
| `ui.popup.body.giftPremium` | `giftPremium` | `popups/giftPremium.tsx` |
| `ui.popup.body.stickers` | `stickers` | `popups/stickers.tsx` |
| `ui.popup.body.createPoll` | `createPoll` | `popups/createPoll/index.tsx` |
| `ui.popup.body.reportAd` | `reportAd` | `popups/reportAd.tsx` |
| `ui.popup.body.storyViewers` | `storyViewers` | `popups/storyViewers.tsx` |

### 2.3 输入栏附件菜单（`composer.attachMenu`，13）

`ui.composer.attachMenu.{media,audio,document,music,location,article,collage,slideshow,editMedia,giftPremium,sendMoney,poll,checklist}`，分别对应 `ChatInput.attachMenuButtons` 中的照片/视频、音频、文件、音乐、位置、文章、拼图、幻灯片、编辑媒体、赠送 Premium、钱包转账、投票、清单；key 映射表 `ATTACH_MENU_SLOT_KEYS`。

### 2.4 媒体查看器工具栏（`mediaViewer.toolbar`，8）

`ui.mediaViewer.toolbar.{edit,delete,forward,copy,download,rotate,zoomin,close}`，对应 `AppMediaViewerBase` 构造时 `topButtons + download/rotate/zoomin/close` 的 `ButtonIcon` 按钮。

### 2.5 表情/贴纸/GIF 面板内容（`emoticons.tabContent`，3）

`ui.emoticons.tabContent.{emoji,stickers,gifs}`，对应 `EmoticonsDropdown.init()` 中 `EmojiTab` / `StickersTab` / `GifsTab` 的容器。

### 2.6 消息上下文菜单项（`chat.contextMenu.item`，13）

`ui.chat.contextMenu.item.{reply,quote,edit,copy,save,translate,pin,unpin,download,forward,report,delete,select}`，对应 `ChatContextMenu` 主菜单中通过 `localName` 标记的 13 个高频消息操作。

---

## 3. 语义与配置

- **默认全开**：所有 69 个插件默认 `enabled: true`、`config.show: true`，`DEFAULT_PLUGIN_CONFIG` 自动追加（`UI_PLUGIN_IDS` 字母序 143 项）；`ui` bundle 自动包含。
- **禁用回落**：`host.disable(id)` / `?plugins=-<id>` / `?plugins=0` 时贡献注销，接入点回到原实现（原 tab 组件、原弹窗 children、原附件菜单对象、原 ButtonIcon、原 tab.container、原菜单项对象）。
- **隐藏**：`setPluginConfig(id, {show:false})` 时 slot 返回 `null`，接入点隐藏对应区域/按钮/菜单项。
- **失败隔离**：host 组件抛错由 `UISlotRegistry` 捕获记录并继续回落到原实现；测试覆盖禁用/隐藏/回落，E2E 验证 URL 禁用与 0 page error。
- **配置示例**：

```js
__twebPlugins.disable('ui.settings.tab.experimental')          // 设置-实验功能子页回落原组件
__twebPlugins.setConfig('ui.popup.body.stars', {show: false})   // 隐藏 Stars 弹窗主体
__twebPlugins.setConfig('ui.composer.attachMenu.poll', {show: false}) // 附件菜单隐藏投票
__twebPlugins.disable('ui.mediaViewer.toolbar.rotate')         // 媒体查看器回落原旋转按钮
```

URL：`?plugins=-ui.settings.tab.general,-ui.popup.body.stars,-ui.composer.attachMenu.media,-ui.mediaViewer.toolbar.download,-ui.emoticons.tabContent.emoji,-ui.chat.contextMenu.item.reply`（E2E 已验证各 slot 贡献相应减少 1）。

---

## 4. 测试与验证

- 新增 `src/tests/pluginP5c.test.tsx`（6 条）：55 slot 目录、6 个新 keyed/external slot、69 个插件 active/external/inject/默认配置、每 slot 贡献数量与 host 组件名、声明式无 native render、attach menu/context menu 启用/禁用回落/`show:false`、媒体工具栏与表情面板解析/隐藏/回落。
- 新增 `src/tests/pluginP5cUI.test.tsx`（3 条）：`PopupElement.Body` 真实 Solid 渲染（默认 host 委托原 children / 禁用回落 / `show:false` 隐藏 / 未知 key 与无 key 回落）；`renderSolidJSTab` 真实 Solid 渲染 `sidebar.tab`（默认委托原 tab 组件 / 禁用回落 / `show:false` 隐藏 / 无 key 原路径）；`renderSolidSlotNode` 多根片段保留全部节点。
- 回归：现有 17 个插件测试文件 **262/262** 通过（更新 `pluginP5b.test.tsx` slot 总数 49→55；同步 `pluginServices` / `pluginKernel` / `pluginP15` 的期望内置插件清单至 197）+ 新增 2 文件 9 条 = **19 文件 271/271 通过**。
- 全量 `NODE_OPTIONS=--max-old-space-size=2048 tsc --noEmit`：**0 error**。
- `vite build` 成功 + `node scripts/check-bundle-mangling.mjs dist` 通过；若生成 `src/lib/settingsSearch/generated.ts` 变更需在提交前回退。
- 机器覆盖：`node scripts/plugin-coverage.mjs --strict` 通过（0 未分类/0 未知引用/0 警告）；`docs/plugin-p5-coverage.json` 新增 `p5c-ui` 组 8 行（并更新 `ui.chat.context-menu` 行为 implemented 13 插件 + `chat.contextMenu.item`），总计 54 行。
- 真实 Chromium E2E：`scripts/plugin-e2e.mjs` 增加 P5.3 boot 检查（197 active、55 slots、69 个 P5.3 插件 active、6 个新 slot）与 P5c URL 过滤检查（6 个代表插件禁用、贡献数各减 1、191 active、0 page error）；结果写入 `docs/plugin-p4b-e2e-results.json`（含 `checks.boot.p5cActiveCount`、`checks.p5cUrlFilter`）。

---

## 5. 覆盖表与剩余

`docs/plugin-p5-coverage.json`（54 行：P5.2 46 + P5.3 8；overall implemented 38 / merged 16 / dropped 0）：

- `p5c.settings.tab.core` / `account` / `content`：19 个设置子页（`sidebar.tab`）
- `p5c.popups.gift-wallet` / `forward-picker`：13 个弹窗主体（`popup.body`）
- `p5c.composer.attachMenu`：13 个附件菜单项
- `p5c.mediaViewer.toolbar`：8 个媒体查看器按钮
- `p5c.emoticons.tabContent`：3 个面板内容容器
- `ui.chat.context-menu`：13 个消息菜单操作项（从 P5.2 merged 更新为 implemented）

剩余未拆/后续 UI 区域（供 P5.3 下一批或 P5.4/5.5 继续）：

- 设置子页更深内容（`2fa` 各步骤、passcode 键盘、privacy 子规则、autoDownload 子页、business hours/location 等已可通过标题 key 继续扩展，当前按高价值 19 个覆盖）。
- 其余弹窗（aboutAd/ageVerification/birthday/editMemberTag/memberTagInfo/contactDetails/webApp/musicSearch/boost/collectibleInfo/… 等 70+ 个）。
- 媒体编辑器工具（`mediaEditor` 78 文件）、PDF 查看器（`pdfViewer` 12）、媒体预览 `mediaPeek`、音频播放器/波形。
- `stories` viewer/editor/ring/albums/privacy（33 文件）、`call`/`groupCall`/`rtmp` 控制界面（通话/群通话按钮、设备选择、参与者面板）。
- Wallet/Stargifts/Premium/Stars 页面内部（当前覆盖其弹窗主体与设置入口/钱包入口）、`communities`/`forumTab`/`folderTags`/`memberTag`/`news`。
- `wrappers` 剩余（peerTitle/avatar/webPage/emojiStatus/geo/reply 等）、`profile`/`sidebarRight` 字段、`richMessageInput` 13、`passcodeLock` 11、dev sandbox 系（`popupSandbox`/`bubbleSandbox`/`widgetSandbox`/`iconLibrary`）。
- 输入栏其余（语音/视频录制、AI 发送飞行、回复预览、草稿队列、自动补全、录音/定时按钮内部）与 `chatToast`/`pinnedMessage`/`joinChat`/`archiveBanner`。
- 领域服务剩余清单见 `docs/plugin-p5-plan.md` §4.2；P5.4 外部 SDK v1/示例包/新 slot 权限评审/性能预算待做。

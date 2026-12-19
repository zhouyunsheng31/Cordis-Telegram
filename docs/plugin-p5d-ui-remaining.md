# Cordis-Telegram P5.4（P5d）：剩余 UI 区域插件化（269 个内置插件 / 73 个 UI slot）

> 仓库：`zhouyunsheng31/Cordis-Telegram`（原 `zhouyunsheng31/tweb`，fork 自 `morethanwords/tweb`，GPL-3.0）
> 分支：`plugin-kernel`
> 状态：P5.4 已于 2026-12-19 落地（**18 个新 keyed UI slot + 72 个 external 声明式 UI 插件**，其中 5 个为既有 `popup.body` 新增 key；内置 active 插件由 197 增至 **269**；UI slot 由 55 增至 **73**；新增 `pluginP5d` 9 条 + `pluginP5dUI` 2 条 = **11 条新测试**；插件相关 21 个测试文件 **282/282** 通过；全量 `tsc --noEmit` 0 error；`vite build` 成功 + `check-bundle-mangling` 通过；`node scripts/plugin-coverage.mjs --strict` 通过（73 行，0 警告）；真实 Chromium E2E 通过（269 active / 73 slots / P5.4 URL 过滤 / 0 page/console error））
> 前置文档：`docs/plugin-architecture.md`、`docs/plugin-p5-plan.md`、`docs/plugin-p5-coverage.md`、`docs/plugin-p5c-ui-areas.md`

---

## 0. 一句话结论

P5.4 继续按 P5 剩余清单把 P5.3 之后的高价值真实 UI 区域拆成**可独立启停、可配置、失败可回落**的 Cordis 插件：

1. **18 个新 keyed `first` slot**（`src/plugin/ui/types.ts`）：`mediaEditor.tabs`、`mediaEditor.topbar`、`pdfViewer.toolbar`、`stories.viewer.action`、`call.control`、`groupCall.control`、`wallet.menu`、`wallet.section`、`mediaPeek.kind`、`passcodeLock.action`、`memberTag.field`、`folderTags.tag`、`chatTips.card`、`forumTab.menu`、`news.action`、`premium.section`、`profile.field`、`richMessageInput.topbar`，全部默认 `visibility: 'external'`、`keyed: true`、`kind: 'first'`；**均未加入外部包 `ui.slot:*` 权限映射**（`requiredPermissionForUISlot(slot) === null`，外部包默认拒绝）。
2. **72 个 external 声明式 UI 插件**（`src/plugin/plugins/ui/p5d.ts`，全部 `createUISlotPlugin`：`inject: ['uiContributions']`、`visibility: 'external'`、manifest `contributes.ui` host schema、默认 `{show: true}`），并给既有 `popup.body` slot 新增 5 个弹窗主体 key：
   - `mediaEditor.tabs`：5 个媒体编辑器标签（adjustments/crop/text/brush/stickers）
   - `mediaEditor.topbar`：4 个顶栏操作（close/undo/redo/done）
   - `pdfViewer.toolbar`：4 个 PDF 查看器工具（download/findPrev/findNext/zoom）
   - `stories.viewer.action`：6 个故事查看器菜单操作（album/speed/settings/pin/unpin/delete）
   - `call.control`：6 个 1v1 通话控件（camera/screen/mute/hangup/accept/settings）
   - `groupCall.control`：4 个群通话控制栏控件（camera/mute/settings/leave）
   - `wallet.menu`：5 个钱包主屏菜单项（currency/keys/apps/passcode/whatIsWallet）
   - `wallet.section`：3 个钱包主屏区块（actions/parked/earnings）
   - `mediaPeek.kind`：4 个按住预览类型开关（sticker/gif/photo/video）
   - `passcodeLock.action`：2 个密码锁屏操作（submit/logout）
   - `memberTag.field`：2 个成员标签编辑器部件（preview/input）
   - `folderTags.tag`：2 个会话行内文件夹标签部件（list/more）
   - `chatTips.card`：3 个空聊天提示卡片（appearance/stickers/chats）
   - `forumTab.menu`：4 个社群/论坛头部菜单项（edit/mute/unmute/newTopic）
   - `news.action`：5 个新闻入口/帖子菜单项（headerToggle/interesting/notInterested/translate/share）
   - `premium.section`：2 个 Premium/商业内部区块（optionsForm/sponsoredToggle）
   - `profile.field`：3 个资料页主字段开关（phone/username/bio）
   - `richMessageInput.topbar`：3 个富消息编辑器顶栏按钮（undo/redo/expand）
   - `popup.body` 新增 5 个：`ageVerification`、`birthday`、`boost`、`editMemberTag`、`contactDetails`
3. **真实接入点**（默认委托原实现，禁用/未加载/出错回落原 UI，`show:false` 隐藏/移除）：
   - `mediaEditor/tabs/tabs.tsx`：`config.map(...)` 后经 `applyMediaEditorTabSlots` 解析，默认 host `mediaEditorTab` 固定为原标签 DOM，禁用回落、`show:false` 过滤标签；`createEffect` 对 `container/underline` 加空守卫。
   - `mediaEditor/topbar.tsx`：close/undo/redo/done 四个控件经 `P5dSlotHost` 渲染；默认 host 用 `renderSolidSlotNode` 延迟到原按钮/组件，保留原 `doneButton` ref 与 `ripple`（加空守卫）。
   - `pdfViewer/index.tsx`：错误态下载按钮与下载菜单项经 `resolvePdfViewerToolbarButton` / `resolvePdfViewerMenuButton`；搜索栏 prev/next 经 `P5dSlotHost`；缩放菜单项经 `resolvePdfViewerMenuButton`（`show:false` 时 `verify: () => false` 禁用菜单项）。
   - `stories/viewer.tsx`：菜单按钮数组改为 `actionButtons`（带 `slotKey`）并经 `applyStoriesActionSlots` 过滤/替换；`pin`/`unpin` 同时覆盖频道帖子的 SaveToPosts/RemoveFromPosts 两个按钮；`menuButtonsWithSetup` 保留原对象用于 onOpen/onClose。
   - `call/index.tsx`：卡片内 camera/screen/mute/hangup/accept 经 `P5dSlotHost`；右上角 settings 经 `resolveCallControlElement`（`show:false` 返回 null 不追加）。
   - `groupCall/index.tsx`：控制栏 camera/mute/settings/leave 经 `P5dSlotHost`；麦克风按钮被隐藏时 `microphoneBlobs` 使用回退半径且 `before()` 加可选链守卫。
   - `wallet/screens/main.tsx`：`menuButtons()` 经 `applyWalletMenuSlots`；`actions`/`parked`/`earnings` 三个区块经 `P5dSlotHost` 包裹。
   - `mediaPeek/index.tsx`：`getMediaPeekKind` 对四类媒体调用 `isMediaPeekKindEnabled`，`show:false` 时该类型不再触发按住预览。
   - `passcodeLock/passcodeLockScreen.tsx`：Proceed 解锁按钮与退出登录链接经 `P5dSlotHost`。
   - `memberTag/memberTagEditor.tsx`：标签预览与输入框经 `P5dSlotHost`。
   - `folderTags/dialogFolderTags.tsx`：会话行内标签列表与 “+N” 更多徽标经 `P5dSlotHost`。
   - `chatTips/index.tsx`：提示卡片数组经 `applyChatTipsCardSlots` + `createUISlotRevision` 响应式 memo；卡片数量/索引按剩余卡片动态计算。
   - `forumTab/communityForumTab.tsx`：编辑/静音/取消静音菜单经 `applyForumMenuSlots`；`communityForumTab` 原 `buttons` 改名为 `rawButtons` 后解析。
   - `forumTab/groupForumTab.ts`：新建话题菜单项（`slotKey: 'newTopic'`）经 `applyForumMenuSlots`。
   - `news/menu.ts`：帖子菜单 interesting/notInterested/translate/share 带 `slotKey` 后经 `applyNewsMenuSlots`；`news/headerToggle.ts` 经 `applyNewsHeaderToggleSlot`，`show:false` 设置 `display:none`（不被原 `isNewsAvailable` class 切换覆盖）。
   - `premium/promoSlide.tsx`：订阅周期表单与商业赞助开关经 `P5dSlotHost`；`popups/giftPremium.tsx`、`popups/boostsViaGifts.tsx` 中的 `PremiumOptionsForm` 同样接入 `premium.section.optionsForm`。
   - `peerProfile.tsx`：主区块 `PeerProfile.Phone` / `Username` / `Bio` 由 `isProfileFieldEnabled` 的 `<Show>` 门控（默认显示、禁用回落显示、`show:false` 隐藏）。
   - `richMessageInput/index.tsx` 展开按钮与 `toolbar.ts` undo/redo 按钮经 `resolveRichMessageInputTopbarButton`（`show:false` 加 `hide` 类）。
   - 5 个弹窗文件加 `popupKey`：`ageVerification.tsx`、`birthday.tsx`、`boost.tsx`、`editMemberTag.tsx`、`contactDetails.tsx`，复用 P5.3 的 `popup.body` + `PopupElement.Body`。
4. **辅助桥**：
   - `src/plugin/tweb/p5dIntegrations.ts`（纯 TS，不依赖宿组件）：`resolveP5dValue`、`resolveP5dElement`、`isP5dKeyedEnabled`、`applyKeyedMenuSlots`、`applyMediaEditorTabSlots`、`resolveMediaEditorTopbarButton`、`resolvePdfViewerToolbarButton`、`resolvePdfViewerMenuButton`、`applyStoriesActionSlots`、`resolveCallControlElement`、`resolveGroupCallControlElement`、`applyWalletMenuSlots`、`isMediaPeekKindEnabled`、`applyChatTipsCardSlots`、`applyForumMenuSlots`、`applyNewsMenuSlots`、`applyNewsHeaderToggleSlot`、`isProfileFieldEnabled`、`resolveRichMessageInputTopbarButton`。
   - `src/plugin/tweb/P5dSlotHost.tsx`：Solid 版 keyed slot 宿主组件（同 P5.3 `TabSlotHost` 模式：默认 host 用 `renderSolidSlotNode` 渲染原 JSX，禁用回落直接渲染 fallback，`show:false` 不渲染，响应 host/registry revision 热切换）。
5. **数字**：内置 active 插件 **269** = 1 `app-bridge` + 46 service plugins + 7 message renderers + **215** UI plugins（143 既有 + 72 P5.4）；UI slot **73** = 55 既有 + 18 P5.4；领域服务 token 仍 46（trusted）；消息渲染器仍 7。

---

## 1. 新 slot 定义

`src/plugin/ui/types.ts`（`BUILTIN_UI_SLOT_DEFINITIONS`）：

| slot | keys | 默认 host 组件 | 语义 |
|---|---|---|---|
| `mediaEditor.tabs` | adjustments/crop/text/brush/stickers | `mediaEditorTab` | 返回原标签 DOM；隐藏则移除标签 |
| `mediaEditor.topbar` | close/undo/redo/done | `mediaEditorTopbarButton` | 委托原顶栏按钮；隐藏/替换 |
| `pdfViewer.toolbar` | download/findPrev/findNext/zoom | `pdfViewerToolbar` | 返回原按钮/菜单项；隐藏按钮加 `hide`，菜单项 `verify=false` |
| `stories.viewer.action` | album/speed/settings/pin/unpin/delete | `storiesAction` | 返回原 `ButtonMenuItemOptionsVerifiable`；隐藏移除菜单项 |
| `call.control` | camera/screen/mute/hangup/accept/settings | `callControl` | 委托原 `CallButton`/头部按钮；隐藏移除 |
| `groupCall.control` | camera/mute/settings/leave | `groupCallControl` | 委托原 `CallButton`；隐藏移除 |
| `wallet.menu` | currency/keys/apps/passcode/whatIsWallet | `walletMenuItem` | 返回原菜单项对象；隐藏移除 |
| `wallet.section` | actions/parked/earnings | `walletSection` | 委托原 JSX 区块；隐藏不渲染 |
| `mediaPeek.kind` | sticker/gif/photo/video | `mediaPeekKind` | 返回布尔值；隐藏则关闭该类型预览 |
| `passcodeLock.action` | submit/logout | `passcodeLockAction` | 委托原锁屏按钮/链接；隐藏不渲染 |
| `memberTag.field` | preview/input | `memberTagField` | 委托原预览/输入框；隐藏不渲染 |
| `folderTags.tag` | list/more | `folderTag` | 委托原标签列表/更多徽标；隐藏不渲染 |
| `chatTips.card` | appearance/stickers/chats | `chatTipCard` | 返回原卡片组件；隐藏移除卡片 |
| `forumTab.menu` | edit/mute/unmute/newTopic | `forumTabMenuItem` | 返回原菜单项对象；隐藏移除 |
| `news.action` | headerToggle/interesting/notInterested/translate/share | `newsAction` | 按钮/菜单项；隐藏移除或 `display:none` |
| `premium.section` | optionsForm/sponsoredToggle | `premiumSection` | 委托原组件；隐藏不渲染 |
| `profile.field` | phone/username/bio | `profileField` | 返回布尔值；隐藏则隐藏字段 |
| `richMessageInput.topbar` | undo/redo/expand | `richMessageInputTopbar` | 委托原按钮；隐藏加 `hide` 类 |

`popup.body`（既有 slot）新增 keys：`ageVerification`、`birthday`、`boost`、`editMemberTag`、`contactDetails`。

---

## 2. 配置与回退语义

- **默认全开**：72 个插件默认 `enabled: true`、`config.show: true`，`DEFAULT_PLUGIN_CONFIG` 自动追加（`UI_PLUGIN_IDS` 字母序 215 项），`ui` bundle 自动包含。
- **禁用回落**：`host.disable(id)` / `?plugins=-<id>` / `?plugins=0` 时贡献注销，接入点回到原实现（原 DOM 标签/按钮/菜单项对象/组件/行为）。
- **隐藏**：`setPluginConfig(id, {show:false})` 时接入点移除/隐藏该区域、按钮、菜单项或卡片；`mediaPeek.kind` / `profile.field` 关闭对应类型或字段。
- **失败隔离**：host 组件抛错或缺失由 `UISlotRegistry` 捕获记录并回落到原实现（单测覆盖 `missingHostComponent` 抛错回落）。
- **权限边界**：新 slot 全部 `visibility:'external'`（仅表示内置 external 声明式插件可贡献，与其他 UI slot 一致），但**未新增外部包 `ui.slot:*` 权限映射**：`requiredPermissionForUISlot(slot)` 返回 `null`，外部包不能向新 slot 贡献。
- **配置示例**：

```js
__twebPlugins.disable('ui.mediaEditor.tab.brush')          // 媒体编辑器标签回落原样
__twebPlugins.setConfig('ui.wallet.section.parked', {show: false})
__twebPlugins.setConfig('ui.mediaPeek.kind.gif', {show: false})
__twebPlugins.disable('ui.call.control.settings')
__twebPlugins.setConfig('ui.popup.body.boost', {show: false})
```

URL：`?plugins=-ui.mediaEditor.tab.crop,-ui.call.control.mute,-ui.wallet.menu.keys,-ui.profile.field.phone,-ui.popup.body.boost,...`（E2E 已验证 19 个代表插件禁用后各 slot 贡献数相应减 1，active 269→250）。

---

## 3. 测试与验证

- 新增 `src/tests/pluginP5d.test.tsx`（9 条）：
  - 73 slot 目录、18 个新 keyed/external slot、72 个插件 active/external/inject/默认配置/ID 唯一与字母序、每 slot 贡献数量与 host schema、`popup.body` 18 项（含 5 个新 key）；
  - 新 slot 均无 native render、外部包权限映射为 `null`；
  - `mediaEditor` tabs/topbar、`pdfViewer` 按钮与菜单项、故事/钱包/论坛/新闻菜单、`mediaPeek`/`profile` 开关、`chatTips` 卡片与 `richMessageInput` 顶栏、`call`/`groupCall` DOM 节点的默认/禁用/`show:false`/恢复行为；
  - host 组件缺失抛错时隔离并回落原值。
- 新增 `src/tests/pluginP5dUI.test.tsx`（2 条）：真实 Solid `P5dSlotHost` 渲染默认回退 → `show:false` 隐藏 → 禁用回落 → 重新启用恢复；未知 key 回落。
- 回归：原 19 个插件测试文件 271/271（同步 `pluginP5b`/`pluginP5c` slot 总数 55→73、`pluginP5c` popup.body 贡献 13→18、`pluginKernel`/`pluginServices`/`pluginP15` 内置 ID 清单 197→269）+ 新增 2 文件 11 条 = **21 文件 282/282 通过**。
- 全量 `NODE_OPTIONS=--max-old-space-size=2048 tsc --noEmit`：**0 error**。
- `vite build` 成功 + `node scripts/check-bundle-mangling.mjs dist` 通过（460 chunks，无默认参数错误/字符串丢失）；`src/lib/settingsSearch/generated.ts` 构建后已回退。
- 机器覆盖：`node scripts/plugin-coverage.mjs --strict` 通过（73 行，0 未分类/0 未知引用/0 警告）；`docs/plugin-p5-coverage.json` 新增 `p5d-ui` 组 19 行。
- 真实 Chromium E2E：`scripts/plugin-e2e.mjs` 更新 boot 断言（269 active / 73 slots / 18 P5.4 slot / 72 P5.4 插件 / 5 个新 popup body）并新增 P5d URL 过滤检查（禁用 19 个代表插件，19 个 slot 贡献各减 1，`popup.body` 18→17，active 269→250，0 page/console error）；结果与截图写入 `docs/plugin-p4b-e2e-results.json`、`docs/plugin-p4b-e2e-*.png`。

---

## 4. 覆盖表与剩余

`docs/plugin-p5-coverage.json`（73 行：P5.2 46 + P5.3 8 + P5.4 19；overall implemented 57 / merged 16 / dropped 0）：

- `p5d.mediaEditor.tabs` / `p5d.mediaEditor.topbar`
- `p5d.pdfViewer.toolbar`
- `p5d.stories.viewer.action`
- `p5d.call.control` / `p5d.groupCall.control`
- `p5d.wallet.menu` / `p5d.wallet.section`
- `p5d.mediaPeek.kind`
- `p5d.passcodeLock.action`
- `p5d.memberTag.field` / `p5d.folderTags.tag`
- `p5d.chatTips.card`
- `p5d.forumTab.menu` / `p5d.news.action`
- `p5d.premium.section`
- `p5d.profile.field`
- `p5d.richMessageInput.topbar`
- `p5d.popup.body.extra`

剩余未拆/后续（建议 P5.5 及之后继续）：

- `stories` 发布/编辑器与 ring 列表内部（当前已覆盖 viewer 菜单操作、chooseStory/storyViewers 弹窗与故事设置入口）；`stories/albums` 弹窗、`stories/profileList` ring 条目。
- `rtmp` 推流/录制弹窗主体（当前仅 `chooseStory`/`storyViewers` 等），`mediaEditor` 内部各 tab 内容与画笔/贴纸工具条，`pdfViewer` 页计数/新标签打开。
- `wallet` 各子屏幕（receive/amount/confirm/keys/phrase/restore/currency/quiz/collectible 等）与 `wallet/card` 内部、`stars` 交易历史/余额组件、`stargifts` 网格/预览/转移预览、`premium` 特性轮播/限额列表/星标动画、`star3D`。
- `communities` 社群发现/聊天列表/管理弹窗与 `communityDialog` 头像/徽标、`forumTab` 头部标题/列表容器、`folderTags` 颜色选择区、`news` 卡片/头部布局/更多菜单、`foldersTabs` 文件夹标签页与 `archiveDialog` 归档页区块。
- `wrappers` 系列（peerTitle/avatar/webPage/emojiStatus/geo/reply/formatDuration 等）与 `chat` 其余提示条/顶栏标题/录制/发送飞行/自动补全；`richMessageInput` 内部工具栏/AI 按钮/media 插入仍部分沿用 P2a `composer.toolbar` 与原有实现。
- dev/preview 工具（`popupSandbox`/`bubbleSandbox`/`widgetSandbox`/`iconLibrary`）按覆盖口径在 P5.5 统一标 `implemented (dev profile)` 或 `dropped`；全蓝图 ≈300 条覆盖补齐。
- 原 P5 计划中的外部 SDK v1 / 示例扩展 / 新 slot 权限评审 / 安全与性能预算验收 / 业务代码最小启动壳验收顺延到 P5.5 总验收。

# Cordis-Telegram P5 覆盖统计（P5.2 消息渲染 + P5.3 UI 大区域切片）

> 机器可读数据：`docs/plugin-p5-coverage.json`；统计/校验脚本：`scripts/plugin-coverage.mjs`
> 用法：`node scripts/plugin-coverage.mjs`（人类可读）、`--json`（CI/机器）、`--strict`（警告也非零退出）

## 当前输出（P5.3 落地后）

| 指标 | 数值 |
|---|---|
| 内置 active 插件 | **197**（app-bridge 1 + service plugins 46 + message renderers 7 + UI slot plugins 143） |
| 领域服务 token | **46**（P1 9 + P3a 9 + P5.1 28；全部 trusted） |
| 消息渲染器插件 | **7**（markdown / latex / a2ui + code-highlight / instant-view / quote / placeholder） |
| UI slot | **55**（P2a 13 + P3b 7 + P5.1 7 + P5.2 22 + P5.3 6） |
| UI 插件 | **143**（P2a 12 + P3b 15 + P5.1 27 + P5.2 20 + P5.3 69） |
| 覆盖表行数 | **54**：P5.2 切片 46（`ui.chat.*` 24 + `renderer.*` 12 + `p5b-extra` 10）+ P5.3 切片 8（`p5c-ui`） |
| 分组状态 | ui.chat: implemented 16 / merged 8 / dropped 0；renderer: implemented 5 / merged 7 / dropped 0；p5b-extra: implemented 9 / merged 1 / dropped 0；p5c-ui: implemented 8 / merged 0 / dropped 0 |
| 总计 | implemented 38 / merged 16 / dropped 0（0 未分类） |
| 校验结果 | OK（0 未分类、0 未知插件/slot 引用、0 重复 blueprintId、0 警告） |

### P5.3 覆盖行（`p5c-ui` 8 行 + 更新 `ui.chat.context-menu`）

| blueprintId | 覆盖插件 | slot |
|---|---|---|
| `p5c.settings.tab.core` | 5 个设置子页（general/language/chatBackground/powerSaving/quickReaction） | `sidebar.tab` |
| `p5c.settings.tab.account` | 8 个设置子页（notifications/data/privacy/activeSessions/webSessions/passkeys/twoStep/editProfile） | `sidebar.tab` |
| `p5c.settings.tab.content` | 6 个设置子页（experimental/shortcuts/stickers/speakers/folders/privacyMessages） | `sidebar.tab` |
| `p5c.popups.gift-wallet` | 6 个弹窗主体（chooseGift/linkQrCode/payment/stars/sendGift/giftPremium） | `popup.body` |
| `p5c.popups.forward-picker` | 7 个弹窗主体（forward/pickUser/chooseStory/stickers/createPoll/reportAd/storyViewers） | `popup.body` |
| `p5c.composer.attachMenu` | 13 个附件菜单项 | `composer.attachMenu` |
| `p5c.mediaViewer.toolbar` | 8 个媒体查看器工具栏按钮 | `mediaViewer.toolbar` |
| `p5c.emoticons.tabContent` | 3 个表情/贴纸/GIF 面板内容容器 | `emoticons.tabContent` |
| `ui.chat.context-menu`（已更新） | 13 个消息上下文菜单操作项 | `chat.contextMenu.item` |

新增 UI 插件全部来自 `src/plugin/plugins/ui/p5c.ts`（69 个，均被覆盖行引用）；新增 6 个 slot 均被引用。脚本对 P5.2 与 P5.3 的插件/slot 引用做交叉校验。

## 口径

- **implemented**：映射到真实内置插件 id 或真实接入 slot（`plugins`/`slots` 列具体 id）；
- **merged**：合并到现有插件/宿主能力或 UI slot（写明目标与原因，如纯文本渲染器无法承载媒体/投票 → 合并到对应 `bubble.*` UI slot）；
- P5.2/P5.3 之外的全蓝图 ≈300 条覆盖表按 `docs/plugin-p5-plan.md` 在 P5.5 前继续补全；脚本已校验引用合法性并输出 active 插件/slot/服务真实计数。
- 剩余 UI 大区域（stories viewer/editor/ring、call/groupCall/rtmp、wallet/stars/gifts/premium 页面内部、mediaEditor/pdfViewer/mediaPeek、communities/forumTab/folderTags/memberTag/news、wrappers/profile 字段、richMessageInput/passcodeLock、dev sandbox、其余弹窗与输入栏部件）见 `docs/plugin-p5-plan.md` §4.3 与 `docs/plugin-p5c-ui-areas.md` §5。

## 覆盖表字段

`docs/plugin-p5-coverage.json` 每行：`blueprintId`, `group`, `status` (`implemented|merged|dropped`), `plugins[]`, `slots[]`, `services[]`, `note`；`groups` 声明分组预期总数，脚本对账。

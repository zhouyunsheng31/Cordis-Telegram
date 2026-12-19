# Cordis-Telegram P5.5 External SDK / 权限与安全验收

> 仓库：`zhouyunsheng31/Cordis-Telegram`（分支 `plugin-kernel`）；相关：`docs/plugin-p2b-external-runtime.md`、`docs/plugin-p4b-ecosystem.md`、`docs/plugin-p5-coverage.md`
> 验证：`src/tests/pluginExternalSdk.test.ts`（11）、`src/tests/pluginExternalRuntime.test.tsx`（15）、`src/tests/pluginP4b.test.tsx`（11）、`src/tests/pluginP5eSecurity.test.ts`（4）

## 1. 一句话结论

- 外部插件 SDK 保持 **v1 稳定边界**：QuickJS Worker 沙箱、Capability Broker 默认拒绝、声明式 UI schema、Ed25519 + SHA-256 静态签名索引、IndexedDB 持久化；**2 个示例包（word-count / message-card）仍可用**并有单测覆盖。
- **新 slot 权限评审结论**：P5.1–P5.5 新增的 **58 个 UI slot 均不开放给外部包**；`requiredPermissionForUISlot(slot)` 返回 `null`（默认拒绝）。同时修复了旧代码 `slot.startsWith('bubble.')` 的过宽匹配——只保留 P2a 原有 7 个气泡元数据 slot（`bubble.time/edited/views/status/replies/parts/after`）的 `ui.render:message` 映射，P5.2 新增的 `bubble.reply/forward/media/...` 全部回到 `null`。
- 外部清单声称信任字段、native 运行时、注入 trusted/internal 服务、或向未映射 slot 投稿均被拒绝；审计表与回归测试见下。

## 2. External SDK v1 摘要（稳定面）

| 项 | 约定 |
|---|---|
| `schemaVersion` | `1`（`EXTERNAL_PLUGIN_SCHEMA_VERSION = 1`） |
| `apiVersion` | semver 范围（宿主 `PLUGIN_API_VERSION = 1.0.0`，示例 `^1.0.0`） |
| `runtime` | 仅 `quickjs`（优先专用 Worker，降级 inline；`native` 返回 `E_RUNTIME_UNSUPPORTED`） |
| `entry` | 包内入口路径字符串（静态单文件包 `{manifest, source}`） |
| 权限模型 | 默认拒绝（安装 `grantedPermissions: []`）；能力目录封闭；新增权限需显式重新授权；撤销即重载失效 |
| 错误码 | `E_MANIFEST_INVALID` / `E_MANIFEST_TRUST_FIELD` / `E_PERMISSION_DENIED` / `E_PERMISSION_FORBIDDEN` / `E_RUNTIME_UNSUPPORTED` / `E_ENGINE_CRASHED` / `E_TIMEOUT` / `E_VERIFICATION_FAILED` / `E_INDEX_INVALID` / `E_VERSION_DOWNGRADE` / `E_VERSION_CONFLICT` / `E_PLUGIN_REVOKED` / `E_NO_ROLLBACK` 等（`src/plugin/sdk/external/errors.ts`） |
| 声明式 UI | 只允许 schema/data；禁止 render 回调/tokens 函数/HTML/style/on*；host 组件仅 `composer.toolbar.extra` 的 `externalCommandButton` |
| 沙箱边界 | 无 DOM/网络/Telegram session/消息发送/聊天历史/联系人；仅 `tweb` SDK 的 commands/renderers/declarative UI/storage(配额 KV)/settings/events |
| 示例 | `examples/external-plugins/word-count/`（选中文字→工具栏动作→字数卡片）；`examples/external-plugins/message-card/`（`/todo` 匹配→声明式卡片+action 事件） |

## 3. 示例可用性验证（至少在 2 个）

| 示例 | 包路径 | 权限 | 验证 |
|---|---|---|---|
| `org.example.word-count` | `examples/external-plugins/word-count/{manifest.json,dist/main.js}` | `commands.register`, `ui.render:message`, `ui.slot:toolbar`, `message.read:selected`, `settings.read` | `pluginExternalSdk` / `pluginExternalRuntime` / `pluginE2E`（默认拒绝→显式授权→toolbar 贡献 1→命令输出「字数统计…」卡片） |
| `org.example.message-card` | `examples/external-plugins/message-card/{manifest.json,dist/main.js}` | `ui.render:message`, `message.read:matched`, `storage.private`, `settings.read`, `events.subscribe:external` | `pluginExternalSdk` / `pluginExternalRuntime`（`/todo` 匹配→声明式卡片；按钮只派发 action 事件，不自动发消息） |

## 4. 新 slot 权限评审与审计表（78 slots）

评审原则：外部包只能向**经过逐项安全评审、映射到低风险能力**的 slot 贡献纯声明式节点；P5 新增的复杂区域 slot（气泡部件、编辑器、弹窗主体、侧栏/钱包/通话/故事等）含更复杂的宿主上下文与交互，**本批一律不开放**，保持 `requiredPermissionForUISlot === null`（`validateExternalPluginManifest` 与 HostAdapter 均按 `null` 拒绝）。
同时修复：旧的 `slot.startsWith('bubble.')` 会把 P5.2 新增的 `bubble.*` slot 一并映射到 `ui.render:message`，现改为仅白名单 P2a 的 7 个气泡 slot。
| # | slot | kind | 外部权限映射 | 结论 |
|---:|---|---|---|---|
| 1 | `bubble.time` | first | `ui.render:message` | 已开放（legacy/P3b） |
| 2 | `bubble.edited` | first | `ui.render:message` | 已开放（legacy/P3b） |
| 3 | `bubble.views` | first | `ui.render:message` | 已开放（legacy/P3b） |
| 4 | `bubble.status` | first | `ui.render:message` | 已开放（legacy/P3b） |
| 5 | `bubble.replies` | first | `ui.render:message` | 已开放（legacy/P3b） |
| 6 | `bubble.parts` | first | `ui.render:message` | 已开放（legacy/P3b） |
| 7 | `bubble.after` | keyed | `ui.render:message` | 已开放（legacy/P3b） |
| 8 | `composer.toolbar` | keyed | `ui.slot:toolbar` | 已开放（legacy/P3b） |
| 9 | `composer.toolbar.extra` | keyed | `ui.slot:toolbar` | 已开放（legacy/P3b） |
| 10 | `sidebar.section` | keyed | `ui.slot:settings` | 已开放（legacy/P3b） |
| 11 | `sidebar.section.extra` | keyed | `ui.slot:settings` | 已开放（legacy/P3b） |
| 12 | `settings.page` | keyed | `ui.slot:settings` | 已开放（legacy/P3b） |
| 13 | `settings.subtab` | keyed | `ui.slot:settings` | 已开放（legacy/P3b） |
| 14 | `settings.section` | keyed | `ui.slot:settings` | 已开放（legacy/P3b） |
| 15 | `emoticons.tabs` | keyed | `ui.slot:emoticons` | 已开放（legacy/P3b） |
| 16 | `chat.topbar.tools` | keyed | `ui.slot:topbar` | 已开放（legacy/P3b） |
| 17 | `sidebar.menu` | keyed | `ui.slot:sidebar` | 已开放（legacy/P3b） |
| 18 | `profile.actions` | keyed | `ui.slot:profile` | 已开放（legacy/P3b） |
| 19 | `popup.closeButton` | first | `ui.slot:popup` | 已开放（legacy/P3b） |
| 20 | `theme.tokens` | keyed | `ui.render:message` | 已开放（legacy/P3b） |
| 21 | `dialog.badges` | keyed | **null** | 未开放（默认拒绝 null） |
| 22 | `sidebar.header.actions` | keyed | **null** | 未开放（默认拒绝 null） |
| 23 | `sidebar.newChatButton` | first | **null** | 未开放（默认拒绝 null） |
| 24 | `settings.versionButton` | first | **null** | 未开放（默认拒绝 null） |
| 25 | `profile.closeButton` | first | **null** | 未开放（默认拒绝 null） |
| 26 | `popup.title` | keyed | **null** | 未开放（默认拒绝 null） |
| 27 | `composer.actionButtons` | keyed | **null** | 未开放（默认拒绝 null） |
| 28 | `bubble.reply` | first | **null** | 未开放（默认拒绝 null） |
| 29 | `bubble.forward` | first | **null** | 未开放（默认拒绝 null） |
| 30 | `bubble.media` | first | **null** | 未开放（默认拒绝 null） |
| 31 | `bubble.sticker` | first | **null** | 未开放（默认拒绝 null） |
| 32 | `bubble.roundVideo` | first | **null** | 未开放（默认拒绝 null） |
| 33 | `bubble.poll` | first | **null** | 未开放（默认拒绝 null） |
| 34 | `bubble.botKeyboard` | first | **null** | 未开放（默认拒绝 null） |
| 35 | `bubble.dice` | first | **null** | 未开放（默认拒绝 null） |
| 36 | `bubble.geo` | first | **null** | 未开放（默认拒绝 null） |
| 37 | `bubble.webpage` | first | **null** | 未开放（默认拒绝 null） |
| 38 | `bubble.service` | first | **null** | 未开放（默认拒绝 null） |
| 39 | `bubble.reactions` | first | **null** | 未开放（默认拒绝 null） |
| 40 | `bubble.gift` | first | **null** | 未开放（默认拒绝 null） |
| 41 | `bubble.richMessage` | first | **null** | 未开放（默认拒绝 null） |
| 42 | `bubble.avatar` | first | **null** | 未开放（默认拒绝 null） |
| 43 | `bubble.sender` | first | **null** | 未开放（默认拒绝 null） |
| 44 | `date.separator` | first | **null** | 未开放（默认拒绝 null） |
| 45 | `bubble.scheduledBadge` | first | **null** | 未开放（默认拒绝 null） |
| 46 | `bubble.comments` | first | **null** | 未开放（默认拒绝 null） |
| 47 | `bubble.pinnedBadge` | first | **null** | 未开放（默认拒绝 null） |
| 48 | `message.parts` | first | **null** | 未开放（默认拒绝 null） |
| 49 | `message.shell` | keyed | **null** | 未开放（默认拒绝 null） |
| 50 | `sidebar.tab` | keyed | **null** | 未开放（默认拒绝 null） |
| 51 | `popup.body` | keyed | **null** | 未开放（默认拒绝 null） |
| 52 | `composer.attachMenu` | keyed | **null** | 未开放（默认拒绝 null） |
| 53 | `mediaViewer.toolbar` | keyed | **null** | 未开放（默认拒绝 null） |
| 54 | `emoticons.tabContent` | keyed | **null** | 未开放（默认拒绝 null） |
| 55 | `chat.contextMenu.item` | keyed | **null** | 未开放（默认拒绝 null） |
| 56 | `mediaEditor.tabs` | keyed | **null** | 未开放（默认拒绝 null） |
| 57 | `mediaEditor.topbar` | keyed | **null** | 未开放（默认拒绝 null） |
| 58 | `pdfViewer.toolbar` | keyed | **null** | 未开放（默认拒绝 null） |
| 59 | `stories.viewer.action` | keyed | **null** | 未开放（默认拒绝 null） |
| 60 | `call.control` | keyed | **null** | 未开放（默认拒绝 null） |
| 61 | `groupCall.control` | keyed | **null** | 未开放（默认拒绝 null） |
| 62 | `wallet.menu` | keyed | **null** | 未开放（默认拒绝 null） |
| 63 | `wallet.section` | keyed | **null** | 未开放（默认拒绝 null） |
| 64 | `mediaPeek.kind` | keyed | **null** | 未开放（默认拒绝 null） |
| 65 | `passcodeLock.action` | keyed | **null** | 未开放（默认拒绝 null） |
| 66 | `memberTag.field` | keyed | **null** | 未开放（默认拒绝 null） |
| 67 | `folderTags.tag` | keyed | **null** | 未开放（默认拒绝 null） |
| 68 | `chatTips.card` | keyed | **null** | 未开放（默认拒绝 null） |
| 69 | `forumTab.menu` | keyed | **null** | 未开放（默认拒绝 null） |
| 70 | `news.action` | keyed | **null** | 未开放（默认拒绝 null） |
| 71 | `premium.section` | keyed | **null** | 未开放（默认拒绝 null） |
| 72 | `profile.field` | keyed | **null** | 未开放（默认拒绝 null） |
| 73 | `richMessageInput.topbar` | keyed | **null** | 未开放（默认拒绝 null） |
| 74 | `rtmp.action` | keyed | **null** | 未开放（默认拒绝 null） |
| 75 | `wallet.header.button` | keyed | **null** | 未开放（默认拒绝 null） |
| 76 | `foldersTabs.tab` | keyed | **null** | 未开放（默认拒绝 null） |
| 77 | `stories.album.menu` | keyed | **null** | 未开放（默认拒绝 null） |
| 78 | `chat.pinned.action` | keyed | **null** | 未开放（默认拒绝 null） |

统计：共 **78** slots；已映射外部能力 **20**（legacy/P3b：`bubble.time`, `bubble.edited`, `bubble.views`, `bubble.status`, `bubble.replies`, `bubble.parts`, `bubble.after`, `composer.toolbar`, `composer.toolbar.extra`, `sidebar.section`, `sidebar.section.extra`, `settings.page`, `settings.subtab`, `settings.section`, `emoticons.tabs`, `chat.topbar.tools`, `sidebar.menu`, `profile.actions`, `popup.closeButton`, `theme.tokens`）；未映射 **58**（全部返回 `null`，含 P5.1–P5.5 新增 58 个 slot）。

## 5. 安全回归测试（`src/tests/pluginP5eSecurity.test.ts`，4 条）

1. **权限映射审计**：78 slots 中仅 20 个 legacy/P3b slot 有映射；58 个 P5 新 slot 全为 `null`；外部能力目录中 `ui.slot:*` 仍只有 7 个（无通配/新增 P5 权限）。
2. **未授权投稿拒绝**：外部 manifest 对任意 P5 新 slot（`rtmp.action` / `wallet.header.button` / `foldersTabs.tab` / `stories.album.menu` / `chat.pinned.action` / `bubble.reply` / `sidebar.tab` / `popup.body` / `mediaViewer.toolbar` / `composer.attachMenu` / `chat.contextMenu.item`）投稿，即使声明全部已知权限也被 `E_MANIFEST_INVALID` 拒绝。
3. **无绕过路径**：manifest 注入信任字段（`visibility`/`trust`/`grantedVisibility` 等 8 个）→ `E_MANIFEST_TRUST_FIELD`；`runtime: native` → `E_RUNTIME_UNSUPPORTED`；外部插件 inject 新 trusted 服务（`lang.pack`/`storage.indexeddb`/`worker.port`）或 provide `lang.pack` → plan `visibility-denied` 禁用；外部声明贡献仍仅 `uiContributions`。
4. **公开面检查**：`svc.langpack`/`svc.worker-port` 为 trusted，`ui.rtmp.action.*` 为 external；5 个新 slot 注册表中不存在 `ext.*` 贡献。

## 6. 已知边界与后续

- 未实现外部包向 P5 新 slot 的开放；如未来开放需要逐 slot 安全评审（上下文数据最小化、声明式 schema 子集、撤销重载测试、XSS/DoS 预算）并更新本审计表。
- 外部插件仍无网络/消息发送/DOM/Telegram session 权限；静态索引无后端市场、无自动更新调度；本地包不签名；`crypto.subtle` 不可用环境 fail-closed。
- 本次未新增后端/市场相关能力，保持 GPL-3.0 兼容与 Telegram ToS 边界（不做绕过/自动化滥用）。

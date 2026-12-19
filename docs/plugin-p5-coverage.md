# Cordis-Telegram P5 全蓝图覆盖统计（300 条：内核 16 + 领域 114 + UI 170）

> 机器可读数据：`docs/plugin-p5-coverage.json`（300 行，逐条含 `blueprintId` / `layer` / `group` / `status` / `plugins` / `slots` / `services` / `files` / `evidence` / `note`）
> 校验脚本：`scripts/plugin-coverage.mjs`；命令：`node scripts/plugin-coverage.mjs --strict`

## 当前输出（P5.5 落地后，2026-12-19）

| 指标 | 数值 |
|---|---|
| 内置 active 插件 | **300**（`app-bridge` 1 + 领域服务 62 + 消息渲染器 7 + UI slot 插件 230） |
| 领域服务 token | **62**（P1 9 + P3a 9 + P5.1 fine 28 + P5.5 p5e 16；全部 trusted） |
| 消息渲染器插件 | **7**（markdown / latex / a2ui / code-highlight / instant-view / quote / placeholder） |
| UI slot | **78**（P2a 13 + P3b 7 + P5.1 7 + P5.2 22 + P5.3 6 + P5.4 18 + P5.5 5） |
| UI slot 插件 | **230**（P2a 12 + P3b 15 + P5.1 27 + P5.2 20 + P5.3 69 + P5.4 72 + P5.5 15） |
| 覆盖表行数 | **300**（kernel 16 / domain 114 / ui 170） |
| 状态总计 | implemented **176** / merged **117** / dropped **7**（0 未分类） |
| 校验结果 | **OK（0 errors / 0 warnings）**：无未知插件/slot/token、无重复 blueprintId、无缺失文件/证据、每个内置插件/slot/token 均被覆盖行引用、分组总数对账通过 |

## 分组统计

| 层级 | 蓝图分组 | implemented | merged | dropped | 合计 |
|---|---|---:|---:|---:|---:|
| kernel | `kernel` | 15 | 1 | 0 | 16 |
| domain | `domain.api` | 2 | 9 | 0 | 11 |
| domain | `domain.account` | 3 | 6 | 0 | 9 |
| domain | `domain.messages` | 8 | 8 | 0 | 16 |
| domain | `domain.chats` | 3 | 4 | 0 | 7 |
| domain | `domain.users` | 7 | 3 | 0 | 10 |
| domain | `domain.stories` | 5 | 0 | 0 | 5 |
| domain | `domain.files` | 5 | 7 | 0 | 12 |
| domain | `domain.stickers` | 2 | 4 | 0 | 6 |
| domain | `domain.calls` | 4 | 3 | 0 | 7 |
| domain | `domain.notifications` | 1 | 2 | 0 | 3 |
| domain | `domain.settings` | 4 | 2 | 0 | 6 |
| domain | `domain.payments` | 5 | 3 | 0 | 8 |
| domain | `domain.ai` | 0 | 3 | 0 | 3 |
| domain | `domain.dialogs` | 6 | 0 | 0 | 6 |
| domain | `domain.helpers` | 0 | 4 | 1 | 5 |
| ui | `ui.shell` | 2 | 6 | 0 | 8 |
| ui | `ui.chat` | 16 | 8 | 0 | 24 |
| ui | `ui.renderer` | 5 | 7 | 0 | 12 |
| ui | `ui.composer` | 7 | 7 | 0 | 14 |
| ui | `ui.sidebar-left` | 7 | 5 | 0 | 12 |
| ui | `ui.sidebar-right` | 8 | 4 | 0 | 12 |
| ui | `ui.popups` | 17 | 7 | 0 | 24 |
| ui | `ui.media` | 4 | 6 | 0 | 10 |
| ui | `ui.stories` | 4 | 2 | 0 | 6 |
| ui | `ui.calls` | 5 | 1 | 0 | 6 |
| ui | `ui.settings` | 9 | 0 | 0 | 9 |
| ui | `ui.emoticons` | 4 | 1 | 0 | 5 |
| ui | `ui.foldersForum` | 6 | 0 | 0 | 6 |
| ui | `ui.theme` | 2 | 2 | 0 | 4 |
| ui | `ui.wallet` | 8 | 0 | 0 | 8 |
| ui | `ui.widgets` | 2 | 2 | 2 | 6 |
| ui | `ui.dev` | 0 | 0 | 4 | 4 |

## P5.5 新增覆盖（本批落地）

- **内核缺口（7 个新服务）**：`core.i18n` → `svc.langpack`（`lang.pack`）；`core.theme-tokens` → `svc.themes`（`theme.core`）；`core.storage` 补齐 `svc.storage-indexeddb`（`storage.indexeddb`）/`svc.storage-cache`（`storage.cache`）/`svc.storage-runtime`（`storage.runtime`）；`core.worker-bridge` → `svc.worker-port`（`worker.port`）；`core.telemetry-logging` → `svc.telemetry`（`telemetry.log`）。
- **剩余领域服务（9 个新服务，与内核缺口 7 个合计 16）**：`svc.stories-viewer`（`stories.viewer`）、`svc.stories-albums`（`stories.albums`）、`svc.stories-stealth`（`stories.stealth`）、`svc.group-calls`（`group.calls`）、`svc.rtmp`（`call.rtmp`）、`svc.premium`（`pay.premium`）、`svc.stars-balance`（`stars.balance`）、`svc.profiles`（`user.profiles`）、`svc.boosts`（`boost.core`）。
- **剩余 UI 区域（5 个新 keyed slot / 15 个 external 声明式插件）**：`rtmp.action`（copyUrl/copyKey/revoke）、`wallet.header.button`（close/back）、`foldersTabs.tab`（all/archive）、`stories.album.menu`（copyLink/addStories/rename/reorder/delete）、`chat.pinned.action`（pinlist/unpin/hide），接入 `rtmpData.tsx`、`wallet/parts.tsx`、`foldersTabs.tsx`、`stories/profileList.tsx`、`chat/pinnedMessage.tsx`。
- **全量收口**：其余蓝图条目按真实差距标 `merged`（合并到现有服务/插件/宿主启动壳，保留 manager/helper 单例或上游 UI 宿主）或 `dropped`（dev/preview 工具与不适合作为可启停产品插件的库）。

## dropped 条目（7 条，均写明理由）

| blueprintId | 分组 | 理由 |
|---|---|---|
| `domain.helpers.widget-sandbox` | `domain.helpers` | 剔除独立插件：widgetSandbox 是外部沙箱引擎库（346 文件，dev/preview 与外部包宿主共用），不适合作为可启停产品服务；保留库与外部运行时。 |
| `ui.widget.sandbox` | `ui.widgets` | 剔除：widgetSandbox 属外部沙箱引擎与 dev/preview 工具，非生产插件；保留库代码由外部运行时/开发页面使用。 |
| `ui.games` | `ui.widgets` | 剔除：游戏/小应用管理为实验性 manager，无独立生产 UI 入口，不单列插件。 |
| `ui.dev.popup-sandbox` | `ui.dev` | 剔除：弹窗 sandbox 为本地开发/预览工具，不进生产插件清单（上游组件保留）。 |
| `ui.dev.bubble-sandbox` | `ui.dev` | 剔除：气泡 sandbox 为开发/预览工具，无生产插件价值。 |
| `ui.dev.widget-sandbox` | `ui.dev` | 剔除：widget sandbox 为开发/预览工具，保留上游组件。 |
| `ui.dev.popup-gallery` | `ui.dev` | 剔除：弹窗 gallery 为开发/预览工具。 |

## 口径与诚实边界

- **implemented**：映射到真实内置插件 id / 真实 UI slot / 真实服务 token，且 `files` 至少一个文件在仓库存在，`evidence` 标注测试或接入点；非 kernel 行必须至少引用一个 plugin/slot/service。
- **merged**：合并进现有插件/服务/slot/启动壳（`note` 写明目标与原因）。这意味着该蓝图条目**没有独立可启停插件**，而是由既有服务门面、manager 单例（经 `app-bridge` 懒代理）、上游组件宿主或 slot 插件承接；`scripts/plugin-coverage.mjs` 不接受没有说明的 merged/dropped。
- **dropped**：dev/preview 沙箱工具（`ui.dev.*`、`ui.widget.sandbox`）与外部引擎库（`domain.helpers.widget-sandbox`）明确不进入生产插件目录，上游代码保留为库/开发工具。
- **active 校验**：脚本把覆盖行引用的每个插件与 `src/plugin/plugins` 真实内置清单（`UI_PLUGIN_IDS` / `FINE_DOMAIN_PLUGIN_IDS` / `P5E_DOMAIN_PLUGIN_IDS` / `DOMAIN_PLUGIN_IDS` / 渲染器 ids / 服务 provider ids）核对；未覆盖任何内置插件、slot 或服务 token 会作为 strict 警告失败。当前 **0 warnings**。
- **剩余差距（如实）**：领域 114 中有 50+ 条 merged/dropped（api/mtproto 信令、账号/密码/商业/组件管理器、钱包 TON、AI/听写/转写、部分文件/贴纸/通话子项等仍以 manager 单例 + `app-bridge` 懒代理存在，未拆成独立可启停插件）；UI 170 中大量行是「区域/宿主」粒度，实际由 slot 插件 + 上游宿主共同承担（例如故事编辑器主体、钱包子屏表单、社群管理弹窗主体、聊天/侧栏容器仍是上游壳）；内核 8 项为内核内建而非独立 active 插件。详见 `docs/plugin-p5-plan.md` 与 `docs/plugin-p5-shell-scan.md`。

## 覆盖表字段

`docs/plugin-p5-coverage.json` 每行：`blueprintId`, `layer` (`kernel|domain|ui`), `group`, `status` (`implemented|merged|dropped`), `plugins[]`, `slots[]`, `services[]`, `files[]`, `evidence`, `note`；顶层 `summary` 声明 blueprintTotal/kernel/domain/ui，`groups` 声明每个分组预期总数，脚本对账。

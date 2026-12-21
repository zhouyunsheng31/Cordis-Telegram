# Intelligent UI M2 客户端（adapter / source / actions / SSE）

日期：2026-12-19　｜　仓库：`tweb`（fork `zhouyunsheng31/Cordis-Telegram`，分支 `plugin-kernel`）　｜　客户端实现按 `/root/.pots/bots/astra/workspace/intelligentui-plan/adapter/CLIENT-CONTRACT.md`（`intelligentui-m2/1.0`）与最新 adapter（`GET /v1/ui/{uiId}` 根级 `botMessageId`）对齐。所有能力仍在现有 `a2ui` 插件内，无新增内置插件 id（保持 300 active）。**无 adapter 的旧 envelope / 裸 A2UI / M0/M1/M1-H 消息完全走原路径，行为不变。**

## 1. 交付摘要

- **`envelope.adapter`**：解析校验 `{baseUrl, cap, actions?, sse?}`；`baseUrl` 必须绝对 http(s)（`http` 仅回环 localhost/127.0.0.1/::1 本地测试），禁止相对页面 origin / 凭据；`cap` 必填；`actions` 默认 `/v1/actions`、`sse` 默认 `/v1/ui/{id}/events`，均相对 `baseUrl` 解析且必须与 `baseUrl` 同源；`sse:false/null` 可显式关闭订阅；可经 a2ui 插件配置 `trustedHtmlBotIds`（HTML 门禁）与 `fetchTimeoutMs`/`sseReconnectBaseMs`/`sseReconnectMaxMs` 调整。
- **M2 信封防御解析**：带 `adapter` 字段的 envelope 按契约严格校验（顶层仅 `version/id/revision/blocks/fallback/adapter`、`version="1.0"`、`id` 匹配 `^ui_[A-Za-z0-9_-]{4,}$`、`revision>=1` 整数、顶层/每块非空 `fallback`、1–16 个唯一 id 块、原文 ≤4000 UTF-16 code units）。HTML 块 M2 只接受 `source`（内联 html 在 M2 降级该块）；A2UI 块 `payload` 与 `source` 恰一（同时出现或都缺失降级该块显示 fallback，绝不任选）；兼容 `payload` 单层或单次 `{a2ui:{...}}` 包装（双重包装/多余键/结构不符拒绝）；`html` 块 `bridge` 只取 `events`（`resize`/`submit`）与 `showSource`。
- **`source` 长块（M2）**：`html.source` / `a2ui.source` 严格 4 键 `{url,sha256,bytes,mime}`；`url` 只允许相对 `adapter.baseUrl` 的规范路径 `/v1/blocks/<sha256>` 或与 `baseUrl` 同源的绝对 URL（路径相同、无 query/hash/凭据）；sha256 64 位小写 hex、bytes 1..1 MiB、mime 严格（a2ui=`application/json`，html=`text/html` 或 `text/html;…`）；取回后校验响应 Content-Type、字节上限、精确 `bytes`、`crypto.subtle` SHA-256 与 mime，全部通过才渲染/执行；成功按 sha256 缓存（同一 renderer 共享，最多 24 项）。
- **同源 cap / 跨源安全**：只有与 `adapter.baseUrl` 同源的 source/actions/snapshot/SSE 请求携带 `Authorization: Bearer <cap>`；永远不把 cap 放进 URL query；`redirect:'manual'`，同源重定向最多 3 跳仍只向同源发 cap，跨源重定向直接拒绝并记诊断（不跟随、不发 cap）；source URL 非同源在解析阶段直接降级。
- **动作提交**：A2UI Button 事件动作与 HTML 确认层后的 `twebSubmit` 走 `POST <baseUrl>/v1/actions`；请求体严格 12 字段（顺序与契约一致）：`accountId,botId,conversationId,messageId,uiId,blockId,surfaceId,revision,submissionId,event,values,snapshot`；`Authorization: Bearer cap` + `Content-Type: application/json`；`submissionId` 复用 M1 `sub_<uuid>`（符合 `^sub_[A-Za-z0-9_-]{6,}$`）；`values`/`snapshot` 非对象时按 `{value:...}`/`{}` 防御包装；仅用户点击且确认后上传，本地 `host:"copy"` 不上传、不调用 POST。
- **HTML 提交确认与 `bridge.events` 门禁**：M2 HTML 块仍保持 M1-H 确认层：`twebSubmit(data)` 只弹确认层，取消不发任何请求；确认后才 POST（`event:"submit"`, `surfaceId:""`, `blockId` 为 HTML 块 id, `values=data`, `snapshot` 取消息内 A2UI 当前草稿/`{}`）。**M2 契约要求该块 `envelope.blocks[].bridge.events` 必须显式包含 `"submit"`**：未声明时（包括无 bridge/仅 `["resize"]`）收到 submit 只显示提示「该 HTML 块未声明 submit 事件（仅本地交互，不会上传）」，不弹确认层也不 POST；`copy`/`resize`/`ready` 等本地类型永不上传；A2UI Button 事件名始终取当前 Button `action.event.name` 透传，不写死。**适配器模式绝不回退 `actions.sendText` 或发送 `[A2UI:…]` / `[IntelligentUI:…]` 机器文本**（即使网络失败/401/409）。
- **ack / 错误 / 重试**：ACK 200 在块内显示摘要（`summary`）与状态 `[data-role="m2-action-status"][data-state=…]`；`duplicate:true` 标记 `duplicate` 并仍按提交确认清理；成功 ack 调用 `A2UISurface.acknowledgeSubmission` 清理**本次提交覆盖且提交后未再改动**的 dirty paths、写入 `lastSubmittedModel`（提交后新编辑保留 dirty，不丢草稿）。网络失败/超时/429/5xx（含 `wake_failed`/`submission_upstream`/`submission_in_progress`）显示可重试按钮，重试**复用完全相同的 12 字段 body 与 submissionId**；409 `stale_revision` 显示“不会自动重放旧提交”并自动 `GET /v1/ui/{uiId}` 刷新快照、保留本地草稿/冲突；400 `local_only_event` 不重试并提示本地动作不应上传；401 `unauthorized` 显示“界面连接已过期/失效”+ fallback 横幅并阻止后续提交（不退回聊天发送）；403/404/413/409 `idempotency_conflict` 等非重试错误只提示。
- **`dataModels` 覆盖层 + 草稿合并**：`GET /v1/ui/{uiId}` 的 `ui.dataModels[blockId]` 与 SSE `updateBlocks.dataModels` 作为已提交 dataModel 基础，优先于 A2UI `createSurface.dataModel`；SSE `updateDataModel.ops` 增量应用到该覆盖层与对应 surface 的 base；本地未提交 dirty paths 始终叠加在 base 之上并保留输入焦点；若服务器改动了本地 dirty path，保留本地草稿并记录冲突（`surface.getConflicts()`，UI 仍显示本地值）。**提交 ack 只清确认范围内且当前值未变动的 dirty paths。**
- **SSE**：`fetch` + `ReadableStream` + 手写 SSE 解析（不用 `EventSource`）：`GET /v1/ui/{uiId}/events?since=<revision>`，`Authorization: Bearer cap`、`Accept: text/event-stream`、`Last-Event-ID: <revision>`；处理 `event/id/data/retry`、多行 data、注释/keepalive、任意分片/CRLF/LF、未知事件忽略记诊断；断线按 1s→2s→…→30s（含抖动）退避重连并带最新 `since`/`Last-Event-ID`；`resync` 触发 `GET /v1/ui/{uiId}` 快照同步；`updateDataModel` 仅应用 `revision > 当前`（忽略旧/同 revision）到指定 `blockId/surfaceId`；`updateBlocks` v1 整组替换块 + `dataModels`，同 id/同 source 块复用 iframe/surface（保留焦点/草稿/动画），新/变更 source 先拉取校验再切换，失败保留旧版+fallback/错误提示；删除块销毁 iframe/surface 并中止其 source 拉取；消息卸载/替换/关闭时 `AbortController` 取消 SSE 与进行中的 source/snapshot/action 请求。
- **快照**：`GET /v1/ui/{uiId}` 带 cap（同源重定向规则），解析 `{ok:true, ui:{version,id,revision,blocks,fallback,dataModels}, botMessageId}`；用于首屏 bootstrap、409 后刷新、`resync`、手动刷新与消息编辑后的 dataModels 对账；旧于当前 revision 的快照保留较新状态；同 revision 内容哈希不一致触发快照校正。
- **`botMessageId`（统一字段）**：**唯一用于 `POST /v1/actions` 的 `messageId` 来源是快照响应根级 `botMessageId`（字符串，与 `ui` 同级），绝不使用本地 `peerId:mid`/本地 mid 猜测；也不读取/应用其他身份字段覆盖本地 identity/草稿 key/原卡定位。** 首次 snapshot 缺少 `botMessageId` 时自动重新 `GET /v1/ui/{uiId}` 一次；第二次仍缺失则保留本地草稿、阻止提交并提示“无法取得服务端消息绑定，请重试/刷新”（banner + 提交时状态提示，可点 banner 重试/刷新重新取快照）。`botMessageId` 只影响动作 body 的 `messageId`；本地状态 key/草稿仍用现有 `tweb:intelligent-ui:v1:…` 格式（M2 填实 `accountId`/`botId`，messageId 槽仍为本地 `${peerId}:${mid}` 以兼容旧草稿；块内 surface 的本地 `messageId` 仍是 `<peerId>:<mid>#<blockId>`）。
- **本地身份派生（不编造）**：
  - `accountId = String(app.account.getMyId())`（a2ui 插件 hook 从 `ctx.get('app.account').getMyId()` 取值，失败回退 `app.rootScope.myId/getMyId`，再失败保留 stateStore `anon` 约定并记 `m2-identity` 诊断）。
  - `botId = String(message.fromId ?? message.peerId ?? 'bot')`（私聊为 Bot 数字 ID）。
  - `conversationId = tg:<message.peerId>:<threadId|0>`（私聊即 `tg:<botId>:0`）。
  - `messageId`（动作 body）：**仅**快照根级 `botMessageId`；本地 `mid` 只用于本地显示/状态 key。
  - `blockId`/`surfaceId`：目标块；非 A2UI 块（HTML/E2E submit）`surfaceId=""`。
  - `revision`：当前已应用的文档 revision（不是 A2UI `contentVersion`）。
- **M2 信封锁文件优先级**：adapter 模式的 envelope 不再走旧 `actions.sendText` 机器文本路径；`tweb/a2ui-action`、`tweb/intelligent-ui-submission` 等本地结构化事件仍保持发出（不产生聊天文本）。无 adapter 的旧 envelope / 裸 A2UI 完全走 M0/M1/M1-H 旧路径（`actions.sendText` 文本 `[A2UI:<surfaceId>] ...` 保持兼容）。

## 2. 契约对照（对 `CLIENT-CONTRACT.md` 与 adapter 实装）

| 契约项 | 客户端实现 |
|---|---|
| 12 字段 action body | `src/plugin/plugins/a2ui/m2Client.ts` `buildM2ActionBody` 固定 12 键顺序；测试断言 `Object.keys(body)` 精确匹配与 `length===12` |
| Bearer cap / 同源头 | `m2Source.guardedFetch` 只在 `url.origin === adapter.baseOrigin` 加 `Authorization`；跨源/跨源重定向拒绝且不跟随；SSE/action/snapshot 共用同类规则（SSE 自有 fetch 循环） |
| 根级 `botMessageId` | `m2Client.getM2Snapshot` 只读根级 `botMessageId`；bootstrap 缺字段自动刷新一次；仍缺阻止提交并提示；本地 key 不受影响（测试覆盖有/缺失刷新成功/仍缺失阻止 + 手动刷新） |
| M2 信封校验 | `envelope.ts` 带 adapter 的 envelope 严格顶层/块数/唯一 id/fallback/4000 上限；M1-H 无 adapter 保留宽松旧规则 |
| A2UI 单层 payload | `parseA2UIObject` 兼容单层与单次 `{a2ui:{...}}`；`envelopeView.validateM2A2uiPayload` M2 下拒绝双重包装/混合键/多余键/结构不符；`surfaceId`/`catalogId` 与 block 校验一致 |
| payload ⟂ source | 块解析：同时存在或都缺失 → 该块 `error` + `fallback`，不拉取/不渲染；测试覆盖 inline+source、source-only、payload+source |
| html 仅 source（M2） | M2 envelope 的 inline html 块降级错误+fallback（M1-H 无 adapter 仍兼容内联）；html 块同时内联+source 按格式错误降级 |
| source URL/描述符/1MiB/mime | `m2Source.validateSourceDescriptor` 严格 4 键、根相对仅规范 `/v1/blocks/<sha256>`、绝对 URL 同协议/同源/同路径/无 query/hash/凭据、sha 小写 64 hex、bytes 1..1 MiB、mime 限制；`fetchVerifiedSource` 校验 Content-Type/字节/sha、`crypto.subtle`、缓存 |
| `dataModels` 覆盖层 | 快照与 `updateBlocks` 写入 `controller.dataModels`；A2UI surface 构造/更新以覆盖层为 base；`updateDataModel.ops` 增量更新覆盖层与 base；本地 dirty 叠加；冲突记录 |
| ack/duplicate/error | 200 显示 summary/status/delivery/duplicate；`status:"done"` 摘要/result 记录（等待 SSE/快照落地）；401/403/404/409 stale/idempotency/400 local_only/unknown/413/429/5xx 映射与重试按钮策略见下 |
| 409 stale | 状态行明确提示“不会自动重放旧提交”，自动 `GET /v1/ui/{uiId}` 刷新并对账；本地草稿保留（`getConflicts()` 标记冲突） |
| retry 同 body | 网络/超时/429/5xx 重试复用完全相同 `M2ActionBody`（同 submissionId、同 revision、同 values/snapshot） |
| local_only | `host:"copy"` 本地执行不上传；若服务端对本地事件返回 400 `local_only_event` 不重试并提示 |
| SSE 协议 | `GET /events?since=` + Bearer + Accept + Last-Event-ID；手写解析；事件 id/rev 单调；`updateDataModel` ops/`updateBlocks` 整组替换/`resync` GET 快照；忽略 `<=当前`；未知事件诊断；断开退避重连带 since/Last-Event-ID；卸载 abort |
| 无刷屏 | adapter 动作只发 HTTPS POST；不调用 `actions.sendText` / 不产生 `[A2UI:…]`/`[IntelligentUI:…]` 聊天文本；测试断言 `scope.sent.length===0` |
| 旧兼容 | 无 adapter envelope / 裸 A2UI / M0/M1/M1-H 全部旧路径；旧测试通过 |

## 3. 与草案/实现差异及说明

- **`source` 大小上限**：采用契约 `1 MiB`（`M2_MAX_SOURCE_BYTES = 1048576`）；M1-H 内联 HTML 仍保持 200KB 上限（`ENVELOPE_LIMITS.maxHtmlChars`）。
- **M2 `html` 块内联**：M2 envelope 带 adapter 时内联 html 降级（契约只允许 source）；M1-H 无 adapter 的旧卡片继续支持内联 html（并保留 `trustedHtmlBotIds` 门禁/确认层）。
- **`botMessageId` 缺失 fallback**：按最新要求不猜本地 mid；snapshot 首次缺→重试一次→仍缺阻止提交并提示；不读取 `binding`/`identity` 覆盖本地身份或草稿 key（adapter 当前返回根级 `botMessageId`，本地身份字段仍由 `app.account`/message 派生）。
- **`ack` 的 `revision`**：客户端仅在 SSE/快照/消息编辑真正应用内容时推进文档 revision；ack 中更大 revision 只显示/等待 SSE 或快照落地，不会凭空把本地 revision 前移（避免把旧画面当新 revision 提交）。`status:"done"` 的 `result` 不直接盲拼进 `dataModel`，由后续 `updateDataModel` SSE/快照应用（`summary` 立即显示）。
- **同 revision 双路**：M2 下收到同 revision 但块哈希不同 → 不直接覆盖，触发一次 `GET /v1/ui/{uiId}` 快照校正；M1-H 无 adapter 仍按旧逻辑同 revision 合并（保持旧测试）。
- **SSE 重连**：使用 `fetch` 手动重连（退避 1s 起、上限 30s、含抖动）；`retry:` 字段只记诊断，不改变退避策略；`AbortController` 在卸载/替换/dispose 时 abort（source/action/snapshot 共用 lifetime abort，SSE 独立 abort）。
- **source 更新失败**：旧 iframe/surface 保持，新增/更新 fallback + `.iui-html-source-note[data-state=error]` / `.iui-a2ui-source-note[data-state=error]`，并记录 `m2-source` 诊断；没有自动重试按钮（再次更新/重新打开可重试）。HTML 新 source 校验成功才替换 iframe；A2UI 新 source 校验+payload shape 校验成功才 `applyParsed`。
- **`GET /v1/ui` 的 ETag/X-IUI-Doc-Sha256**：未保存/展示（契约允许忽略）；快照 `ui.docHash` 不用于本地持久化。
- **错误显示**：状态区域为块内 `[data-role="m2-action-status"]` + `data-state`（submitting/accepted/done/duplicate/error/stale）；重试按钮 `[data-role="m2-retry"]`，手动刷新 `[data-role="m2-resync"]`；连接/绑定横幅 `[data-role="m2-connection-status"]`（state `expired`/`error`/`binding-missing`，401 含 `[data-role="m2-fallback"]` 整条消息 fallback）。
- **HTML `twebSubmit` 事件名**：M2 上传 `event:"submit"`（M1-H 桥消息无事件名；`values` 为提交的 data，`snapshot` 取消息内 A2UI 当前草稿或 `{}`）。

## 4. 测试与验证

### 4.1 自动化测试（加入云 CI）

`src/tests/pluginIntelligentUIM2.test.tsx`（**12 条**，jsdom 真实渲染链 `TwebPluginHost` + 300 内置插件 + `createSolidMessageText` → `PluginMessageMount` → `a2ui`；mocked fetch/router + ReadableStream SSE；已加入 `.github/workflows/plugin-ci.yml`）：

1. adapter 解析/校验（https 默认 actions/sse、loopback http、缺失 cap、相对 baseUrl、http 非回环、跨源 actions/sse 拒绝、`sse:false`）+ M2 信封严格校验（id/version/revision/顶层 fallback/额外顶层键/每块 fallback/重复 id/17 块/超 4000 字符；legacy 兼容；M2 html 内联降级、html inline+source 降级、a2ui payload+source 降级、a2ui source 有效）+ 块级 A2UI payload shape（单层/单包装）。
2. source 描述符严格校验（4 键、URL 根相对/同源绝对、路径/query/hash/凭据、sha 大小写、bytes 上限 1MiB、mime 限制）；同源 GET 带 Bearer cap；sha256/bytes/mime 校验；缓存命中不再 fetch；sha 不符/字节不符/响应 mime 不符/HTTP 401/跨源重定向拒绝（只请求 1 次、不跟随、不泄露 cap）；跨源绝对 source 请求前拒绝。
3. M2 envelope 真实链：snapshot 先于 source 拉取（调用顺序/since=1/头校验）→ A2UI/HTML source 拉取校验 → `dataModels` 覆盖 createSurface 初始值（cpu 2→5）→ 本地编辑草稿 → 点击提交 POST 12 字段（accountId 42、botId 9089737807、conversationId `tg:9089737807:0`、messageId 根级 botMessageId `4242` 而非本地 mid 9001、uiId/blockId/surfaceId/revision/event/values/snapshot）→ ack 摘要显示/状态 accepted/无 sendText → dirty 清理+lastSubmittedModel → 本地 scopeKey 保留本地 mid 且不含 botMessageId。
4. `botMessageId` 缺失：首次缺失第二次有 → 2 次 snapshot、动作使用第二次值；两次都缺 → 恰好 2 次 GET、banner binding-missing + 点击提交不 POST 且提示无绑定、草稿保留 dirty；手动 banner 刷新取得绑定后提交使用新值且草稿仍在。
5. ack 清理语义：提交后待 ack 期间修改字段 → ack 后仅清未再改动的字段，保留新编辑 dirty；`lastSubmittedModel` 为提交快照；同签名 in-flight 重复点击（超过 A2UI 800ms 去重窗）不产生第二次 POST。
6. 网络失败重试：第一次 POST 拒绝 → error 状态+重试按钮；重试后第二次 POST 的 body（含 submissionId/revision/values/snapshot）与第一次**逐字节相同**；duplicate ack 显示摘要并清 dirty、`data-state=duplicate`、无 sendText。
7. 409 stale：状态 stale + “不会自动重放旧提交”；自动第二次 GET snapshot（rev2）应用；本地草稿保留、base 更新、`getConflicts()` 含冲突 path；POST 仍 1 次；400 local_only_event 无重试按钮；401 unauthorized → expired banner + fallback + 阻止后续提交，无 sendText。
8. M2 HTML source 块（`bridge.events:["resize","submit"]`）：真实 iframe 渲染；确认层取消不发 POST；确认后 POST 12 字段（`event:"submit"`, `surfaceId:""`, `blockId:"wave"`, `values:{angle:45}`, `snapshot:{}`），显示 ack 摘要，无 sendText。
9. SSE 综合：真实 ReadableStream 推送 `updateDataModel` rev2（ops 改 cpu/name）→ surface base 更新、本地 dirty 草稿保留、冲突记录、焦点保持；`updateBlocks` rev3（改 markdown/新增块/同 source）→ iframe/surface 节点复用，`dataModels` 覆盖层更新、无重复 source 拉取；旧 rev2/未知事件忽略且有诊断；`resync` 触发 GET snapshot rev12 全量同步并保留草稿；关流后按退避重连（URL `since=12`、`Last-Event-ID:12`、Bearer），重连后 rev13 应用；dispose abort SSE signal。
10. SSE `updateBlocks` 新 source 失败（503）→ 保留旧 iframe + 新 fallback + 错误提示 `保留上一版`；同 source 新 revision 成功 → 校验后替换 iframe 并移除错误；旧 source 不再重拉。
11. M2 HTML 无 `bridge.events` 未声明 submit：收到 submit 只显示提示/状态 `blocked`，不弹确认层、不 POST；`copy`/`resize`/`ready` 全部本地处理不触发 POST；scope.sent 为空。
12. legacy 无 adapter envelope：A2UI 按钮仍 `actions.sendText`（`[A2UI:legacy-s] legacy_submit {"ok":true}`）；source-only 无 adapter 降级错误+fallback 无 iframe。

**本地定向运行**：`pluginIntelligentUIM2.test.tsx` **12/12 通过**；`pluginIntelligentUIM2Adapter.test.tsx` **1/1 通过**；现有 `pluginIntelligentUIM0/1/1H` 回归保持通过（见交付汇报最终数字）。

### 4.2 真实 adapter dry-run 跨端联调（本机实测）

外部 adapter 路径：`/root/.pots/bots/astra/workspace/intelligentui-plan/adapter`。

- `cd adapter && npm test` → **29 tests / 29 pass / 0 fail**（真实 HTTP/SSE/SQLite/假 Pots socket，不联网/不调 Telegram）。
- 本地 `src/tests/pluginIntelligentUIM2Adapter.test.tsx`（依赖本机外部 adapter 路径，未加入云 CI 测试清单；存在该路径时运行，本机 **1/1 通过**；缺少路径时 describe 自动 skip）：
  - 启动真实 `createAdapterService`（dry-run，临时 SQLite/secret，不调 Telegram/模型/网络），通过真实 `/internal/blocks` 上传 6321B 级 A2UI JSON 与 HTML 块，真实 `/internal/publish` 发布 `ui_real_integration`（target `accountId=100000001, botId=9089737807, conversationId=tg:9089737807:0`），从 dry-run Telegram 端口取得含真实 `adapter.cap`/`baseUrl` 的 minified envelope（根级 botMessageId 由发布绑定生成 `1000`，与客户端本地 mid `9001` 不同）。
  - 客户端真实链挂载（fake scope `myId=100000001`）→ 先 `GET /v1/ui/ui_real_integration` 快照（根级 botMessageId `1000`）→ 带 Bearer cap 从真实 `/v1/blocks/{sha}` 拉取 A2UI/HTML source 并校验 → 渲染 surface 与 iframe（`data-html-trust=trusted-bot`）→ 本地编辑草稿 → 点击提交 → 真实 `POST /v1/actions` 12 字段（`messageId="1000"` 非本地 `9001`，identity 与绑定一致，`values` 为推导后的当前值）→ 真实 ack accepted 摘要显示（无 `sendText`；adapter dry-run `wake` 1 次 `iui:<submissionId>` 去重记录）。
  - 真实 `/internal/commit` rev 1→2（blocks 更新：改正文 + 新增 analysis 块 + dataModelOps `/name`、`/derived/total`）→ adapter 真实 SSE 推送 `updateBlocks` → 客户端原地更新正文/新块、iframe 节点保持、文档 revision=2。
  - 真实 `/internal/commit` rev2→3（仅 dataModelOps `/cpu`=8）→ 真实 SSE `updateDataModel` → 客户端 `CPU 8` 更新、baseDataModel.cpu=8、本地草稿 name 保持。
  - 真实 `GET /v1/ui` 验证根级 `botMessageId:"1000"`、revision=3、dataModels.cpu=8、含 analysis 块；同一 submissionId/相同 body 再次 POST 真实返回 `duplicate:true` 且 dry-run wake 仍 1 次。
  - 全程无 `[A2UI:…]` 机器文本发到聊天（scope.sent=0），无 m2-error 诊断；未发送任何真实 Telegram 消息/未唤醒模型/未联网。
- 真实 Chromium 回放 + 独立 adapter dry-run 后续已通过四组完整链路，见 [Chromium E2E 实测](plugin-intelligentui-m2-e2e.md)。仍未执行真实 Telegram 发送/编辑、真实 Pots `/call`/`/wake` 与真实模型推理；`readonly-server`/m2-bot 样例由 adapter 仓库自带测试覆盖。

## 5. 遗留与未做

- **无 token 级流式**：M2 只做分阶段完整 revision（Telegram 编辑 + SSE），不是逐 token 打字机；`updateDataModel`/`updateBlocks` 事件粒度由服务端决定。
- **429 Retry-After**：客户端显示可重试按钮并复用同一 submissionId/body，但未解析/展示 `Retry-After` 秒数或自动定时重试；由用户点重试或重新提交。
- **SSE 退避参数**：默认 1s→2s→…→30s + 抖动；`retry:` 服务端字段仅记录诊断；未做页面隐藏/离屏自动暂停（页面关闭即卸载 abort）。
- **source 更新无自动重试**：更新失败保留旧版+fallback+错误提示；新 revision/重开可重试，未加自动重试按钮。
- **`ack status:"done" result`**：只显示 summary，不直接合并任意 result 到 dataModel（等待 SSE/快照，避免猜测字段映射）；若服务端 commit 未把用户提交值写入 `dataModels`，后续 `updateBlocks` 以服务端覆盖层为准（客户端已清 dirty 的已提交值会被服务端值覆盖；真实联调中由 commit 的 dataModelOps 写入 `/name` 等）。
- **ETag/X-IUI-Doc-Sha256/docHash**：忽略/不持久化，仅按 revision 单调与哈希冲突快照校正。
- **离线队列/跨设备草稿**：仍只 sessionStorage（按 accountId/botId/peerId/mid/messageId/surfaceId 隔离），无后台离线发送；页面关闭不运行 SSE。
- **群聊安全**：contract 只承诺私聊测试 Bot；cap 明文在消息文本中，客户端未做额外群聊限制/权限提示。
- **配置项**：`trustedHtmlBotIds`、`fetchTimeoutMs`、`sseReconnectBaseMs`、`sseReconnectMaxMs` 可通过 a2ui 插件配置覆盖；`fetchImpl` 仅编程注入（测试用），不暴露到用户配置 UI。
- **`GET /v1/ui` 绑定字段**：按最新统一字段仅使用根级 `botMessageId`，不消费未来可能添加的 `binding/identity` 其他字段；若 adapter 后续只给 `ui.binding` 而不给根级 `botMessageId`，客户端按契约仍会重试一次后阻止提交并提示（等待 adapter 保持根级 `botMessageId`）。
- **其他**：未做多 tab 同步/SSE leader 选举、未做 IndexedDB 草稿持久化、未做 source 校验失败自动重新拉取、未做 source 响应 ETag/If-None-Match 条件请求。

## 6. Wire fixtures 与文件

- 新增 wire fixtures（来自 adapter 官方 samples，可直接对照）：
  - `docs/plugin-intelligentui-m2-mixed-example.json`（混合块：markdown + A2UI source + HTML source + markdown + adapter，revision 9，含 dataModels 约定说明）
  - `docs/plugin-intelligentui-m2-inline-example.json`（内联 A2UI payload 块 + adapter，revision 1）
- 新增源文件：`src/plugin/plugins/a2ui/m2Adapter.ts`、`m2Source.ts`、`m2Sse.ts`、`m2Client.ts`。
- 修改：`envelope.ts`（M2 严格解析/source/ adapter/信任单源 `TRUSTED_HTML_BOT_IDS`）、`envelopeView.ts`（bootstrap/snapshot/source 拉取/action/ack/状态/SSE/dataModels/冲突/超时 abort）、`surface.ts`（`baseDataModel` 覆盖层、`applyServerBase`/`applyServerDataModel`/`applyServerDataModelOps`/`acknowledgeSubmission`/conflicts/dirtyPaths 快照）、`htmlBlock.ts`（M2 adapter 确认提交回调、meta 原地更新保留 iframe）、`index.ts`（renderer 配置、getAccountId hook、服务暴露 `trustedHtmlBotIds`）、`stateStore.ts`（submission dirtyPaths）、`src/tests/pluginIntelligentUIM2.test.tsx`、`src/tests/pluginIntelligentUIM2Adapter.test.tsx`、`.github/workflows/plugin-ci.yml`、`README.md`。
- 未新增内置插件 id；仍 300 active。

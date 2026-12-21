# Intelligent UI M2：Chromium × 独立 adapter E2E

2026-12-21 UTC，验证客户端 `214c27481e5f6e7fd5e9bfe3bca30683fac593d2`（包含 `61b9ed7` 的 M2 实现和后续 iframe 配色修复）。**4/4 组合跑完整流程通过**。真实 Chromium `160.0.8195.19` 与真实 loopback HTTP/SSE/SQLite；Telegram 和模型唤醒均是 adapter 内存 dry-run 边界。没有访问生产 adapter/数据库、Telegram、Pots 控制 socket 或模型。

## 环境与夹具

- 临时 Vite harness（`TWEB_PREVIEW=1 TWEB_E2E=1`；`vite.e2e.config.ts`，仅回环）启动真实 `TwebPluginHost`，300 个内置插件 active；消息经 `createSolidMessageText → PluginMessageMount → a2ui → envelopeView`。仅合成消息及账号 scope，`sendText` 有独立记录，不替换网络或渲染实现。
- 每个组合启动全新 `createAdapterService`、随机端口、临时 SQLite、签名 secret 和内部 token。真实 `/internal/blocks` 上传 source，真实 `/internal/publish` 绑定账号 `100000001` / Bot `9089737807` / `tg:9089737807:0`。真实挂载 dry-run `sendMessage` 的 rev1 原文本（1369 UTF-16 code units、1533 UTF-8 bytes）；Bot 侧 `messageId='1000'`，客户端 `mid=9001`。
- 块顺序 `intro`（Markdown）→ `config`（A2UI `intelligent.ui.v1`, source-only；Ark UI NumberField、TextField、Button）→ `wave`（HTML source-only，自适应 SVG）→ `defaults`（HTML source-only，未声明配色）→ `tail`（Markdown）。宿主文档仅按矩阵设置背景 `#fff`/`#0b1220`，无主题 meta 或 `night`，浏览器偏好固定为 light；合成消息气泡独立提供 tweb 消息正文通常继承的前景/背景。SSE 字节通过 Chromium DevTools Protocol 观察，未替换 `fetch` 或注入事件。

## 矩阵

| 视口 | SVG 外框 (CSS px) | 自适应 iframe 正文 / 按钮对比度 | 默认 iframe 正文 / 按钮对比度 | A2UI / HTML / 重开后动作 ACK（ms） | 原卡 SSE/DOM 更新（ms） |
|---|---:|---:|---:|---:|---:|
| 360 light | 300×96 | 15.07 / 10.25 | 21 / 18.26 | 120.1 / 96.3 / 88.7 | 132.4 |
| 360 dark | 300×96 | 15 / 9.16 | 21 / 18.26 | 99.2 / 105.3 / 94.8 | 73.5 |
| 720 light | 660×96 | 15.07 / 10.25 | 21 / 18.26 | 106.1 / 79.5 / 87.9 | 71.3 |
| 720 dark | 660×96 | 15 / 9.16 | 21 / 18.26 | 106.6 / 65.8 / 91.7 | 69.0 |

时延是这次本机 Playwright 观测的点击/提交到 DOM/网络断言时间，不代表线上延迟。每组测量的外层正文/控件对比度下限为 `11.77:1`；两个 iframe 都没有水平溢出和内容裁切，SVG 波形/标记有可见、非零的 DOM 几何。展开细节触发实际 iframe ResizeObserver，高度 `360→388px`，`scrollHeight=388`，没有 POST。两个 iframe 均为 `sandbox="allow-scripts"`、opaque origin；CSP `default-src 'none'; connect-src 'none'`，不含 `unsafe-eval`。0 console error / 0 page error / 0 非允许来源请求；浏览器只可访问当次 Vite 与 adapter 回环端口。

## 实际交互与协议结果

1. **Bootstrap/source**：初次 `GET /v1/ui/ui_m2_chromium` 返回根级 `botMessageId:"1000"`。Chromium 从同一 adapter origin 成功取得三条 source，响应 MIME、字节数、SHA-256 逐一与描述符一致，之后才显示 A2UI/HTML。快照、source、SSE、动作请求均观测到正确 Bearer，URL 不含 cap。
2. **静默 A2UI**：两次实点增量钮 `2→3→4`，TextField 输入 `草稿名`。真实 `POST /v1/actions` 发送 `apply_config`，`values` 为最新 `{cpu:4,name:"草稿名",status:"rev1-ready"}`，`snapshot` 为草稿对象；回执 `data-state=accepted` 与摘要显示在原块，已提交 dirty path 清除。每个动作请求键顺序严格是 `accountId,botId,conversationId,messageId,uiId,blockId,surfaceId,revision,submissionId,event,values,snapshot`，均用服务端 `"1000"` 而非 `9001`。
3. **静默 HTML**：点 iframe 的 `twebSubmit` 弹宿主确认；取消无 POST，重开并确认才提交 `blockId:"wave",surfaceId:"",event:"submit",values:{angle:45,shape:"wave"}`。真实剪贴板由 `twebCopy` 写入 `波形 45°`，复制、resize、ready 均未上传。A2UI、HTML 和重开后各一个动作，每个对应一次内存 `wake(iui:<submissionId>)`；真实内部提交查询记录与请求体相等。整个过程 `scope.sent=0`，无 `[A2UI:…]` / `[IntelligentUI:…]` 聊天文本，Telegram dry-run 仅首次 `sendMessage`。
4. **原卡更新**：模拟 Bot 调用 `/internal/commit`，在 revision 1 上更换 Markdown/加块，写 `/cpu=6`、`/status=rev2-updated`。只出现绑定消息 `100000001/1000` 的 `editMessageText`（新外壳 rev2）；浏览器收到真实 `updateBlocks` SSE 事件，不额外 GET 快照或 source。原 envelope、surface、两个 input 和两个 iframe 都复用同一 DOM 节点；无 iframe reload，无 blur，无 loading 占位，焦点及未提交 `未提交的原卡草稿` 保留并可续写。
5. **重开**：真实 dispose 后 SSE 订阅归零。用旧 rev1 外壳重挂，GET 返回 rev2 并恢复 Markdown/`cpu=6`/status 和 `重开草稿`，随后的 `apply_config` 确认 `revision:2,messageId:"1000"`。再用最新 rev2 外壳在页面 reload 后重挂，另一未提交草稿仍从 `sessionStorage` 恢复（非 JS 内存缓存）；关闭期间 commit rev3，只改 dataModel，再用旧 rev1 外壳重挂得到 rev3 / `cpu=7`，保留 rev2 Markdown 及本地草稿。每组四次快照依序为 `[1,2,2,3]`，SSE `since` 和 `Last-Event-ID` 同序。最终每组 dry-run 记录是 `sendMessage×1 / editMessageText×2 / wake×3`。

## 证据与边界

- [原始 JSON 证据](plugin-intelligentui-m2-e2e-result.json)：各组的实际动作体、ACK、快照、source/布局/SSE 核验及原节点引用比较结果；Bearer 和内部 token 不写入证据。
- 本机完整截图：`../intelligentui-blindtest/out/m2-e2e-{360,720}-{light,dark}{,-rev2,-reopen}.png`；另有 `m2-e2e-rev2.png` 和 `m2-e2e-reopen.png` 索引图。未提交临时 harness、数据库或截图。
- 本次未使用真实 Telegram 投递/编辑、真实 Bot/模型，未把冒烟测试冒充生产验证。草稿恢复范围仅当前浏览器 tab 的 `sessionStorage`。既有负例与重试覆盖仍见 [M2 客户端说明](plugin-intelligentui-m2-client.md)；本回执的 source 检查是成功路径，不替代篡改/拒绝/重试测试。未发现影响此次 M2 干跑验收的客户端缺陷，未改产品代码。

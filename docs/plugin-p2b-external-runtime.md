# Cordis-Telegram（插件化 Telegram）P2b：外部插件最小运行时（P4a MVP）

> 仓库：`zhouyunsheng31/Cordis-Telegram`（原 `zhouyunsheng31/tweb`，fork 自 `morethanwords/tweb`，GPL-3.0）
> 分支：`plugin-kernel`
> 状态：P2b（外部插件最小运行时 MVP）已于 2026-12-19 落地；P0 / P1 / P1.5 / P2a 既有行为保持兼容。
> 前置文档：`docs/plugin-architecture.md`、`docs/plugin-p1-services.md`、`docs/plugin-p1.5-config-visibility.md`、`docs/plugin-p2a-ui-slots.md`
> 依据：`workspace/telegram-hack/p4-gpt-advice.md`（P4a/P2b 路线与安全边界）
> 后续（本阶段不做）：P4b 静态签名索引 / 市场后端 / 安装 UI（P3b 已加插件中心/本地包安装 UI，P4b 已加持久化/Ed25519 验签/静态签名索引，见 `docs/plugin-p3b-ui-panels-plugin-center.md` 与 `docs/plugin-p4b-ecosystem.md`）

---

## 0. 一句话结论

P2b 在现有 Cordis 4 装配系统上加入**第二种执行模型**：外部插件以 `external` visibility 的 **Host Adapter 插件**注册进同一个插件计划（可配置、启停、重载、调试），但代码只在 **QuickJS 沙箱**中运行（浏览器优先 **专用 Worker**，无 Worker 时退回同进程 QuickJS 仅用于测试/降级），宿主拥有 DOM、Telegram 会话/账号、网络和所有特权资源。外部插件只能通过**窄 JSON RPC**（Capability Broker，默认拒绝、按资源/操作/范围授权、每次调用重检）拿到最小 DTO、私有限额 KV、自己的 settings 和少量事件；所有 UI 输出都是 **P2a 声明式 schema 数据**（不传组件 / HTML / CSS / DOM / JS 回调），宿主校验后渲染，失败/超时/越权一律回落原组件。

本阶段交付：

1. 外部插件 manifest v1 最小集 + v0 SDK（`tweb` 全局，仅 commands / declarative renderers / declarative UI / KV / settings / limited events）；
2. Host Adapter + Capability Broker + Worker + QuickJS 运行时（限时、限内存、消息大小限制、超时取消、引擎销毁重建、降级）；
3. 两个本地包示例：`examples/external-plugins/word-count`（选中文字→工具栏动作→字数统计声明式卡片）与 `message-card`（命中消息→声明式卡片，按钮只派发事件不自动发消息）；
4. 26 条新测试（11 SDK/权限/配额/校验单测 + 15 运行时/示例/Worker/降级集成测试），复跑既有 134 条测试全通过；隔离 `tsc --noEmit` **0 error**。

---

## 1. 架构

```text
                        Profile / Bundles / Patch / ?plugins=
                                      │
                              ResolvedPluginPlan
                                      │
                         Cordis Plugin Kernel (TwebPluginHost)
                          /                          \
              Trusted Runtime                 External Runtime (P2b)
             内置 Cordis/Solid 插件            每个外部插件 = Host Adapter 插件
             inject/provide/app.*/tg.*                │
             DOM / SolidJS / Telegram                 │ 同一 plan / config / enable / disable / reload
                                                      ▼
                                        ┌─────────────────────────────┐
                                        │  Host Adapter (host 主线程)  │
                                        │  - 权限门控声明式贡献/渲染器  │
                                        │  - 最小 DTO 整形 + 超时/降级  │
                                        │  - 校验返回的 UI schema       │
                                        └──────────────┬──────────────┘
                                                       │ 窄 JSON RPC（每次重检）
                                        ┌──────────────▼──────────────┐
                                        │  Capability Broker           │
                                        │  - 资源/操作/范围 grant       │
                                        │  - 私有 KV（限额）            │
                                        │  - 只读 settings              │
                                        │  - grant epoch / 撤权失效     │
                                        └──────────────┬──────────────┘
                                                       │ Worker postMessage
                                        ┌──────────────▼──────────────┐
                                        │  Dedicated Worker            │
                                        │    └─ QuickJS (WASM)         │
                                        │       - 插件入口 dist/main.js │
                                        │       - SDK `tweb`（闭包）    │
                                        │       - 无 DOM/网络/宿主全局  │
                                        └──────────────┬──────────────┘
                                                       │ 声明式 UI schema（纯数据）
                                                       ▼
                                        P2a 声明式渲染器（tag/attr 白名单）
                                        → 原组件 / 消息气泡 / 工具栏结果区
```

要点：

- **一个装配系统、两种执行模型**：`ExternalPluginRuntime.installPackage()` 会把外部 manifest 包装成一个 `visibility: 'external'` 的 Host Adapter 插件注册进 `TwebPluginHost`；它出现在同一 `ResolvedPluginPlan`、`host.list()`、配置树（`setPluginConfig` / profile / localPatch / `?plugins=...`）和启停/重载生命周期中。Adapter 的 `apply(ctx, config)` 是宿主可信代码，负责与 Broker/Engine 对接；外部代码永远不进入宿主 JS Realm。
- **复用 P1.5 可见性**：Adapter 插件只 `inject: ['uiContributions']`（声明渲染器时加 `messageRenderers`），二者都是 `external` 级服务；外部插件无法注入 `app.*` / `tg.*` / Cordis 任意服务（P1.5 计划阶段即拒绝），SDK 也不暴露任何服务对象。
- **复用 P2a 声明式 UI**：外部插件只提交 `UISlotDeclarativeNode` 数据；`externalCommandButton` 是宿主在 `composer.toolbar.extra` 提供的唯一 host 组件（静态 manifest 贡献用），动态卡片/渲染器结果禁止 `host` 节点。
- **默认拒绝**：安装时 `grantedPermissions` 默认 `[]`；manifest 只能声明 `permissions` / `optionalPermissions`，不能声明信任级别；URL 与远程配置永远不能授予权限。

### 为什么复用 `@telegram/widget-sandbox-quickjs` 而不是 `src/lib/widgetSandbox`

`src/lib/widgetSandbox` 是 Telegram HTML widget 的完整沙箱（DOM shim、renderer、CSS/布局校验器、协议、Shadow DOM/iframe 渲染器等），不是通用的「JS 插件模块 + 窄 RPC」运行时；直接复用会把整套 HTML widget 概念带进外部插件。我们复用了它底层的同一个 QuickJS WASM 构建 **`@telegram/widget-sandbox-quickjs`**（TelegramMessenger/quickjs fork + `quickjs-emscripten-core`），实现最小的 **QuickJS-in-Worker** 运行时：

| 能力 | 实现 |
|---|---|
| Worker 隔离 | 浏览器 `new Worker(new URL('./worker.ts', import.meta.url), {type:'module'})`；主线程只收发 JSON 消息；超时后 `worker.terminate()` 硬杀 |
| QuickJS 隔离 | 独立 QuickJS context；只注入一个宿主函数 `__twebHostCall`（bootstrap 捕获到闭包后立刻 `delete globalThis.__twebHostCall`）；无 DOM / `fetch` / `XMLHttpRequest` / `WebSocket` / `process` / `require` / 模块加载器 / Cordis 全局；`__twebDispatch` 句柄由宿主持有并随即从全局删除 |
| 同进程 inline 模式 | `engineMode: 'auto' | 'worker' | 'inline'`；无 `Worker` 或测试时退回同进程 QuickJS，隔离边界仍是 QuickJS 语境（不是宿主 Realm）；浏览器正常路径始终走 Worker |
| 内存上限 | 每个引擎创建带 `maximum` 的 `WebAssembly.Memory`（基础 16 MiB + `memoryLimitBytes`）并配合 `setMemoryLimit` / `setMaxStackSize`。注：该 QuickJS fork 在 Emscripten 下 `malloc_usable_size` 返回 0，`setMemoryLimit` 只能拦截单次超大分配，所以总内存由 Wasm memory 上限兜底（与 widget-sandbox 的结论一致） |
| CPU/超时 | `setInterruptHandler` + 每次 invoke 的 deadline；主线程另有 `timeoutMs + workerKillGraceMs` 的硬杀定时器；超时/OOM/崩溃后销毁引擎，下次调用自动重建（KV/权限在宿主侧，不丢） |
| 消息大小 | `params`/result/hostCall 双向 JSON UTF-8 字节上限 `maxMessageBytes`（默认 64 KiB）；源码上限 `maxSourceBytes`（默认 256 KiB） |
| 实例状态 | 每个外部插件一个 Adapter/Broker/引擎；调用串行化，互不共享 QuickJS 实例；卸载/禁用销毁引擎与 Worker |

---

## 2. Manifest 与 SDK v0（experimental）

### 2.1 Manifest

实现：`src/plugin/sdk/external/types.ts`、`manifest.ts`；校验失败抛 `ExternalRuntimeError`（`E_MANIFEST_INVALID` / `E_MANIFEST_TRUST_FIELD` / `E_RUNTIME_UNSUPPORTED` / `E_API_VERSION_UNSUPPORTED` / `E_PERMISSION_FORBIDDEN`）。

```json
{
  "schemaVersion": 1,
  "id": "org.example.word-count",
  "name": "字数统计",
  "version": "1.0.0",
  "apiVersion": "^1.0.0",
  "runtime": "quickjs",
  "entry": "dist/main.js",
  "description": "...",
  "author": "...",
  "license": "MIT",
  "homepage": "...",
  "publisherKeyId": "...",
  "permissions": ["commands.register", "ui.render:message", "ui.slot:toolbar", "message.read:selected", "settings.read"],
  "optionalPermissions": [],
  "contributes": {
    "commands": [{"id": "wordCount", "title": "字数统计", "input": "selection"}],
    "renderers": [{"id": "todo", "title": "Todo Card", "priority": 70, "match": {"textPrefix": "/todo "}}],
    "ui": [{"slot": "composer.toolbar.extra", "id": "word-count-button", "priority": 50,
            "schema": {"type": "host", "component": "externalCommandButton",
                       "props": {"command": "wordCount", "label": "字数统计"}}}],
    "settings": {"title": "...", "fields": [{"key": "previewLength", "type": "number", "default": 60}]}
  },
  "defaultConfig": {"previewLength": 60},
  "configSchema": {"type": "object", "properties": {"previewLength": {"type": "number", "default": 60}}}
}
```

约束与拒绝规则：

- **信任字段拒绝**：`visibility` / `trust` / `grantedVisibility` / `grant` 等出现在 manifest 一律 `E_MANIFEST_TRUST_FIELD`；`runtime` 必须是 `quickjs`，`native` 等返回 `E_RUNTIME_UNSUPPORTED`；未知顶层字段拒绝。
- **apiVersion**：按宿主 plugin API 版本（`1.0.0`）做 semver 范围检查，不兼容返回 `E_API_VERSION_UNSUPPORTED`。
- **contributions 必须声明权限**：`ui` 槽位映射到所需 capability；`renderers` 需要 `ui.render:message` + `message.read:matched`；`commands` 需要 `commands.register` + `ui.render:message`（`input: 'selection'` 还需 `message.read:selected`），否则 manifest 校验失败。
- **match 规则由宿主执行**：v0 只支持 `textPrefix` / `textIncludes`（明确拒绝 `regex`，避免宿主 ReDoS）；插件永远拿不到未命中的消息。
- **声明式 UI 校验**：静态 `contributes.ui` schema 与消息渲染/命令返回的动态 schema 都走严格校验（标签/属性白名单、禁止 `style`/`on*`/`html`/`innerHTML`/`render`/`tokens` 等、深度 ≤ 12、节点 ≤ 120、子节点 ≤ 32、字符串 ≤ 4096、payload ≤ 2048 字节、schema ≤ 32 KiB、action id 格式）；静态 manifest 中只有 `composer.toolbar.extra` 允许 `host` 节点，且组件只能是 `externalCommandButton`；动态结果不允许 `host` 节点。
- **本地包**：`{manifest, source}`，`entry` 仅作安全相对路径元数据（源码由宿主传入）；`origin` / `integrity` / `signature` 与运行时 `verifyPackage` 是留给 P4b 静态签名索引的扩展位（见 §5）。

### 2.2 SDK v0（QuickJS 内 `tweb`）

Bootstrap：`src/plugin/runtime/external/bootstrap.ts`。插件 `dist/main.js` 是同步顶层脚本（IIFE 包装），通过全局 `tweb` 注册处理器（处理器可 async），顶层调用宿主是未定义行为（会被丢弃）。

```ts
tweb.sdkVersion // '0.1.0'
tweb.plugin     // {id, version, apiVersion}（frozen）

tweb.commands.register(id, async (input) => DeclarativeSchema | null)

tweb.renderers.register(id, async (input) => DeclarativeSchema | null)

tweb.storage.get(key): Promise<JsonValue | null>
tweb.storage.set(key, value): Promise<true>
tweb.storage.delete(key): Promise<boolean>

tweb.settings.get(): Promise<JsonObject>

tweb.events.on('action' | 'settings.changed' | 'lifecycle', handler): {dispose()}
// 其他事件名抛 E_EVENT_DENIED
```

- 处理器输入只有最小 DTO：`selection` 命令 `{selectionText, truncated}`（裁剪到 `maxSelectionChars`）；消息渲染器 `{text, truncated}`（裁剪到 `maxMessageChars`）；`none` 命令 `{}`。**没有**消息实体、peer/chat 信息、账号/session、历史查询对象。
- 处理器返回声明式 UI schema 数据（或 `null` 表示放弃/回落）；命令/渲染器的返回值由宿主严格校验后渲染。
- `storage` / `settings` 在宿主 Broker 侧执行，每次调用都重检权限与配额；SDK 通过闭包里的单一宿主函数 `__hostCall` 收发 JSON envelope（外层 Promise 永远 resolve envelope，避免 QuickJS rejected promise 泄漏）。
- `events.on('action')` 接收声明式按钮点击派发的 `{action, payload, slot, contributionId, pluginId, rendererId?, commandId?}`；`settings.changed` / `lifecycle` 为预留事件。

### 2.3 事件与动作

- 声明式 `element.action` 点击：宿主只做两件事 —— 发出 Cordis `session/ui-action` 事件（P2a 已有 external 可见域），并在插件拥有 `events.subscribe:external` 时向沙箱投递 `action` 事件。**不会**自动发送聊天消息，也不存在消息发送能力。
- 静态 UI slot 的点击走 `UISlotRegistry` 的 action dispatcher：宿主发 `session/ui-action` 后，`TwebPluginHost` 调用 `externalRuntime.handleUISlotAction(payload)` 转发给对应外部插件的 `event.dispatch`（仍重检 `events.subscribe:external`）。
- `live/*` / `cap/*` 事件对 external 插件不可见（P1.5 既有守卫），SDK 没有 `on` 任意事件入口。

---

## 3. 权限模型（Capability，默认拒绝）

实现：`src/plugin/sdk/external/permissions.ts`、`src/plugin/runtime/external/broker.ts`。

权限字符串格式为 `resource.operation:scope`，目录是**封闭**的：

| capability | 资源 / 操作 / 范围 | 风险 | 说明 |
|---|---|---|---|
| `commands.register` | commands / register / plugin | low | 注册用户触发的命令 |
| `ui.render:message` | ui / render / message | low | 返回声明式卡片 schema（渲染器/命令结果） |
| `ui.slot:toolbar` | ui / slot / toolbar | low | `composer.toolbar` / `composer.toolbar.extra` 声明式贡献 |
| `ui.slot:settings` | ui / slot / settings | low | `settings.page` / `sidebar.section` 声明式贡献 |
| `storage.private` | storage / private / plugin | low | 插件自己的限额 KV |
| `settings.read` | settings / read / plugin | low | 读取本插件解析后的配置（只读） |
| `events.subscribe:external` | events / subscribe / external | low | 仅 `action` / `settings.changed` / `lifecycle` 事件 |
| `message.read:matched` | message / read / matched | medium | 宿主命中规则后的最小消息文本 DTO |
| `message.read:selected` | message / read / selected | medium | 用户主动选中并触发命令的文本快照 DTO |

**永久禁止**（manifest 声明即拒绝；Broker 对内建/原始 hostCall 方法同样返回 `E_PERMISSION_FORBIDDEN`）：`network.fetch` / `network.*`、`message.send`、`chat.history`、`contacts.read`、`account.session`、`session.read`、`account.read`、`dom.access`、`service.inject`、`plugin.call`、`plugin.install`，以及 `app.*` / `tg.*` / `rootScope` / `managers` / `cordis` 等资源前缀。**session/account 永不暴露**。

授权流程与重检：

1. `installPackage(pkg, {grantedPermissions})` 默认 `[]`；只能授予 manifest 的 `permissions` / `optionalPermissions` 中声明过的 capability，且每一项都要通过封闭目录与禁止表检查（`E_PERMISSION_NOT_DECLARED` / `E_PERMISSION_FORBIDDEN`）。
2. 每个 Adapter 的 `CapabilityBroker` 持有 declared / granted 集合与 `epoch`；`runtime.grant(pluginId, perms)` / `runtime.revoke(pluginId, perms)` 是显式授权入口（调试 API `__twebPlugins.external.grant/revoke`）。grant/revoke 会递增 epoch 并在宿主插件已启用时 `reload`（重建引擎、按新权限重装声明式贡献/渲染器）。
3. **每次调用都重检**：Host Adapter `invoke` 前后校验所需 capability；Broker `handleHostCall`（`storage.*` / `settings.get`）每次都按方法所需 capability + 当前 grant 检查；事件投递检查 `events.subscribe:external` 与允许事件集合。
4. **撤权失效**：`revoke` 立即销毁当前引擎（取消在途调用）并 bump epoch；`invokeNow` 在调用完成后再次比较 epoch，若变化一律返回 `E_PERMISSION_DENIED`，即使插件在沙箱内吞掉了 hostCall 错误或已拿到中间数据也不会返回结果。
5. 贡献按权限门控：没有 `ui.slot:toolbar` 时工具栏贡献不注册（回落原工具栏）；没有 `ui.render:message` + `message.read:matched` 时消息渲染器不注册/不匹配（回落原文本组件）。
6. URL/配置层不能授权：`?plugins=` 只能启用/禁用已安装插件（例如 `?plugins=-org.example.word-count`），不能授予 capability；`?plugins=0` 仍完全不加载内核。

---

## 4. 限额、消息边界与降级

默认值（`src/plugin/runtime/external/limits.ts`，可通过 `PluginHostOptions.externalRuntime.limits` / `kvQuota` 覆盖）：

| 项 | 默认 | 执行位置 |
|---|---|---|
| `memoryLimitBytes` | 8 MiB（Wasm 内存上限 = 16 MiB 基础 + 8 MiB） | QuickJS 运行时 + `WebAssembly.Memory` maximum + `setMemoryLimit` |
| `maxStackBytes` | 512 KiB | QuickJS `setMaxStackSize` |
| `invocationTimeoutMs` / `commandTimeoutMs` / `rendererTimeoutMs` / `eventTimeoutMs` | 500 / 500 / 300 / 300 ms | QuickJS interrupt handler + 主线程 Worker 硬杀（`workerKillGraceMs: 200`） |
| `initTimeoutMs` | 2000 ms | 插件初始化与 Worker ready 超时 |
| `maxMessageBytes` | 64 KiB | 引擎 ↔ Worker ↔ Broker 双向 JSON 字节检查（E_MESSAGE_TOO_LARGE） |
| `maxSourceBytes` | 256 KiB | 安装时检查入口源码大小 |
| `maxMessageChars` / `maxSelectionChars` | 4096 / 4096 字符 | DTO 裁剪（带 `truncated` 标志） |
| KV 配额 | 64 项 / key 128 B / 单值 4096 B / 总值 16 KiB | `ExternalKVStore` 宿主侧（E_QUOTA_EXCEEDED）；按插件 id 命名空间隔离 |
| 声明式 schema | 深度 12 / 节点 120 / 子节点 32 / 字符串 4096 / attrs 16 / payload 2048 B / schema 32 KiB | `validateDeclarativeSchema`（E_INVALID_SCHEMA） |

故障处理与降级：

| 故障 | 行为 |
|---|---|
| 处理器抛异常 | QuickJS dispatch 捕获成 `E_PLUGIN_ERROR` envelope；命令返回错误结果；渲染器返回 `undefined` → `PluginMessageMount` 回落原 `SolidInlineText` |
| 死循环/超时 | QuickJS interrupt 抛 interrupted，引擎销毁并返回 `E_TIMEOUT`；Worker 由主线程硬杀兜底；下次调用自动重建 New QuickJS/Worker；消息组件回落原组件，宿主可继续操作 |
| 内存超限 | `E_MEMORY_LIMIT`，销毁引擎（OOM 的 inline QuickJS 跳过 runtime dispose 以免 Emscripten abort），下次调用重建 |
| 非法/越权 UI schema | 动态结果 `E_INVALID_SCHEMA`，不渲染任何节点，命令失败/渲染器回落原组件；静态 manifest 非法 schema 在安装/校验时拒绝 |
| 权限不足/未授权 | Adapter 在调用引擎前返回 `E_PERMISSION_DENIED`；渲染器不注册/不匹配；贡献不注册 → 原组件/原工具栏 |
| 实例崩溃/Worker 错误 | 拒绝所有挂起调用，销毁 worker，返回 `E_ENGINE_CRASHED`；不影响聊天与宿主 |
| 超大消息 | 输入/输出任一侧超过 `maxMessageBytes` 返回 `E_MESSAGE_TOO_LARGE`，不解析/不渲染 |
| 卸载/禁用/重载 | Cordis fiber dispose → Adapter 停引擎（terminate Worker）、注销渲染器/贡献；`uninstall` 清理 KV 与注册记录 |
| 撤销权限 | 即时销毁引擎 + epoch bump；在途调用返回 `E_PERMISSION_DENIED`，旧句柄失效 |

---

## 5. 示例、加载与配置

### 5.1 示例一：`word-count`（选中文字→工具栏动作→字数统计声明式卡片）

- 文件：`examples/external-plugins/word-count/manifest.json`、`dist/main.js`。
- 权限：`commands.register`、`ui.render:message`、`ui.slot:toolbar`、`message.read:selected`、`settings.read`。
- 流程：manifest `contributes.ui` 在 `composer.toolbar.extra` 声明 `externalCommandButton`（`command: "wordCount"`, `label: "字数统计"`）→ 用户点击 → 宿主从编辑器读取**选中文本快照**（`ChatInputEditor.getSelectedText()`）→ `runtime.runCommand(pluginId, 'wordCount', {selectionText})` → QuickJS 处理器读取 `settings.get()`（`previewLength`）并返回声明式 `section` 卡片 → 宿主校验后渲染在工具栏下方的 `tweb-external-command-result` 容器。
- 只接收 `{selectionText, truncated}`，没有全量消息历史/peer/账号；不发送任何消息。

### 5.2 示例二：`message-card`（命中消息→声明式卡片；动作只派发事件）

- 文件：`examples/external-plugins/message-card/manifest.json`、`dist/main.js`。
- 权限：`ui.render:message`、`message.read:matched`、`storage.private`、`settings.read`、`events.subscribe:external`。
- manifest `renderers: [{id:'todo', match:{textPrefix:'/todo '}, priority:70}]`；宿主编译匹配规则并在 `messageRenderers` 注册渲染器：匹配在宿主完成，命中后才把 `{text, truncated}` 交给 QuickJS 处理器，返回声明式卡片（标题取 `settings.cardTitle`，已完成次数取 KV）。
- 卡片按钮 `{action:'complete', payload:{body}}`：点击只发 `session/ui-action` 并投递 `action` 事件到插件；插件把 KV `completed` +1；**不调用任何消息发送路径**。

### 5.3 加载方式

本地包是纯数据（`manifest` + `source`，即 `manifest.json` 与 `dist/main.js` 内容），无市场/URL 自动安装：

```ts
const host = new TwebPluginHost({
  externalPlugins: [{package: {manifest, source}, grantedPermissions: manifest.permissions}]
});
// 或 boot 之后：
const runtime = host.getExternalRuntime();
await runtime.installPackage({manifest, source}, {grantedPermissions: manifest.permissions});
```

调试 API（`window.__twebPlugins.external`，仅在浏览器启动并挂载 host 时存在）：

```js
await __twebPlugins.external.install({manifest, source}, {permissions: manifest.permissions});
__twebPlugins.external.list();
__twebPlugins.external.inspect('org.example.word-count');
__twebPlugins.external.commands();
__twebPlugins.external.renderers();
await __twebPlugins.external.runCommand('org.example.word-count', 'wordCount', {selectionText: 'hello'});
await __twebPlugins.external.grant('org.example.word-count', ['ui.slot:toolbar']);
await __twebPlugins.external.revoke('org.example.word-count', ['message.read:selected']);
__twebPlugins.external.kv('org.example.message-card');
__twebPlugins.external.kvStats('org.example.message-card');
__twebPlugins.external.uninstall('org.example.message-card');
```

配置/启停：

- 外部插件与内置插件共用配置计划：`host.setPluginConfig(pluginId, patch)` 会合并配置并重载 Adapter，插件通过 `tweb.settings.get()` 读到合并后的 `defaultConfig + 配置行`；
- 配置行 / `localStorage['tweb.plugins.config']` / `window.__TWEB_PLUGIN_CONFIG__` / `?plugins=` 可启用/禁用已安装插件（如 `?plugins=-org.example.word-count`）；`?plugins=0` 跳过内核；
- 外部插件不加入 `DEFAULT_PLUGIN_CONFIG`，不会被默认 bundle 静默安装；安装必须显式调用 `installPackage` / `externalPlugins` / 调试 API，并显式传入 `grantedPermissions`（默认 `[]`）。

### 5.4 面向 P4b 静态签名索引的扩展位（本阶段不实现；P4b 已落地，见 `docs/plugin-p4b-ecosystem.md`）

- `ExternalPluginPackage` 预留 `origin`（`local` / `static-index` / `builtin`）、`integrity.sha256`、`signature`（`ed25519` + `publisherKeyId`），`normalizeExternalPackage` 只做形状校验，不把它们当信任依据；
- 宿主安装记录（`ExternalPluginInstallRecord`）保存 `packageHash`（WebCrypto 可用的 SHA-256）、`origin`、`verification`、声明/授予权限、安装时间；默认 `verification.status: 'unverified'`（本地包未签名）；
- `ExternalRuntimeOptions.verifyPackage(pkg, {packageHash, manifest})` 是未来静态索引验签/公钥信任的注入点；返回 `ok:false` 时安装抛 `E_VERIFICATION_FAILED`。当前只提供扩展位，没有市场后端、签名索引抓取或自动更新。

---

## 6. 安全边界与已知限制

**保证的边界**

- 外部代码只在 QuickJS 内运行；在 Worker 模式下宿主主线程只处理 JSON 消息；无法访问 `window` / `document` / `fetch` / `XHR` / `WebSocket` / `process` / `require` / `app.*` / `tg.*` / Cordis 服务 / `rootScope` / `managers` / 会话账号 / DOM / 网络；原始宿主桥函数已从全局删除，即使泄漏也会被 Broker 按方法目录 + 权限逐次拒绝。
- 宿主只向插件提供最小 DTO（选中文本/命中文本的裁剪快照 + `truncated`）、自己的 settings、自己的 KV、少量允许事件；不发消息、不读历史、不联网、互调（插件间无共享状态/调用 API）、插件不能安装插件。
- 外部 UI 只能是声明式数据：无 HTML/CSS/DOM/JS 回调/任意 URL/图片；`element.action` 只派发事件；非法 schema 一律拒绝并回落。
- 超时/OOM/崩溃/越权/撤权均可隔离并回落原组件；撤权立即取消在途调用。

**限制与取舍（可接受/后续）**

1. **inline 模式不提供线程隔离**：无 `Worker` 或测试时 `engineMode: 'auto'` 退回同进程 QuickJS，仍受 QuickJS 隔离与 interrupt 限时保护，但同步死循环会阻塞宿主线程直到 deadline（浏览器环境有 `Worker` 时走 Worker，不会阻塞；`engineMode` 可显式指定 `worker`/`inline`）。
2. **Worker 化浏览器构建（P2b 阶段未验证；P4b 已验证并修复）**：P4b 完成生产 `vite build` + 真实 Chromium E2E；修复了 `workerTransport.ts` 的 worker 字面量打包与 `quickjsEngine.ts` 的 QuickJS 静态导入（消除循环 chunk 导致 worker 入口在带查询串 URL 下二次求值），真实浏览器 Worker + QuickJS wasm 正常运行；详见 `docs/plugin-p4b-ecosystem.md` §4。
3. **KV 仅内存存储（P2b 阶段；P4b 已加 IndexedDB/localStorage 持久化**：KV 有配额与插件命名空间隔离，P4b 刷新/重启后恢复并重检配额；宿主 `dispose` 保留持久化数据，`uninstall` 清理；见 `docs/plugin-p4b-ecosystem.md` §1）。
4. **字典型审批 UI 尚未实现**：当前由宿主代码/调试 API 显式传 `grantedPermissions` 或调用 `grant/revoke`；没有安装弹窗、权限风险文案、权限变更重新同意 UI（P4b/安装 UI 阶段）。
5. **消息渲染为异步串行调用**：同一插件引擎的 invoke 串行化；渲染器未命中时宿主只做规则匹配、不跨 Worker RPC；超时/OOM 后下一次调用会在同一进程内重建 QuickJS（Worker 模式重建 Worker），首屏性能回归测试留待后续。
6. **正则匹配规则被拒绝**：v0 只支持 `textPrefix`/`textIncludes`，避免宿主侧 ReDoS；后续若支持需加长度/复杂度限制或在原子化环境中执行。
7. **没有 iframe 富页面 / 自定义样式**：外部 UI 只有 P2a 声明式白名单 schema（无任意 CSS/HTML）；`className` 仅做字符与长度限制（不绑定新样式），界面欺骗的完整防护需要更严格的样式命名空间策略，留在后续。
8. **插件互调/依赖、动态安装、网络、消息发送、历史、联系人、账号 session 均未开放且权限目录永久禁止**；`storage.private` + 读取消息的组合也因无网络出口而不能外传。
9. **调试 API 无鉴权**：`window.__twebPlugins.external` 与现有 `__twebPlugins` 一样仅用于开发调试，不应暴露给不可信页面脚本；它仍是授权入口，但外部沙箱内代码无法访问 `window`。
10. **内联视频/媒体/多消息实例复用缓存**未实现：渲染结果未按 `message + pluginVersion + config` 缓存，快速滚动时每个命中消息各自调用一次引擎（PluginMessageMount 会丢弃过期 generation 结果）。

---

## 7. 测试与验证结果（2026-12-19）

命令（Node 24 在 `/root/.pots/node/bin`）：

```bash
./node_modules/.bin/vitest run \
  src/tests/pluginExternalSdk.test.ts src/tests/pluginExternalRuntime.test.tsx \
  src/tests/pluginKernel.test.tsx src/tests/pluginServices.test.tsx src/tests/pluginP15.test.tsx \
  src/tests/pluginUI.test.tsx src/tests/pluginUIToolbar.test.ts \
  src/tests/solidMessageText.test.tsx src/tests/solidMessageBody.test.tsx
```

结果：

- `pluginExternalSdk.test.ts`：**11/11 通过**
  - 权限目录/资源-操作-范围三元组、禁止/未知/未声明 capability fail-closed、UI 槽位与 host 方法权限映射；
  - manifest 校验：两个示例通过、信任字段/`native` runtime/apiVersion/禁止权限/未知权限/未声明贡献权限/regex match/原生回调/非法 UI schema 拒绝；
  - 声明式 schema 严格校验：允许安全数据与白名单 host 节点；拒绝 HTML/CSS/DOM/JS 夹带、超长字符串、超量节点/属性、超深树、非法 action/payload、未授权 host 组件；
  - KV 配额（key/value/entry/total/隔离/清理）；Broker 默认拒绝、逐次重检、epoch、禁止方法（`app.managers`/`tg.rootScope`/`account.session`/`message.send`/`chat.history`/`network.fetch`/`dom.access`/`service.call`）、超大/非法参数、事件权限、本地包与 P4b 元数据形状。
- `pluginExternalRuntime.test.tsx`：**15/15 通过**
  - 两个示例端到端：`word-count` 工具栏按钮点击→选中文本→声明式卡片、settings 修改、无历史/无消息发送；`message-card` 宿主匹配→声明式卡片→按钮动作→KV 更新、`session/ui-action`、无 `message-action`/无发送；
  - 权限默认拒绝、按贡献门控、grant/revoke 重载、撤销权限使在途调用失败并替换引擎、settings/DTO 仅含最小字段（5000 字符选择裁剪 4096 + truncated）；
  - QuickJS 隔离：`window/document/self/fetch/XMLHttpRequest/WebSocket/process/require/app/tg/rootScope/managers/cordis/__twebHostCall/__twebDispatch` 均为 undefined，未声明 hostCall/事件被拒绝且宿主 managers/账号方法未调用；
  - 超时/崩溃/OOM/非法 schema/超大结果/引擎恢复；Solid `createSolidMessageText` 崩溃与超时均回落原文本组件且宿主仍可用；
  - KV 配额与插件间隔离；fake Worker + 真实 `createWorkerEndpoint`/QuickJS 的 Worker 运输、超时重启、卸载 terminate；不回复 Worker 的主线程硬杀；启动时本地包加载、`?plugins=-id` 禁用、URL 不授权、重复/未声明/禁止授权/超大源码/验签 hook/撤销校验拒绝；调试 API 安装/查询/命令/损坏插件不拖垮宿主。
- 既有回归（7 个文件）：`pluginKernel` 24/24 + `pluginServices` 9/9 + `pluginP15` 27/27 + `pluginUI` 19/19 + `pluginUIToolbar` 2/2 + `solidMessageText` 39/39 + `solidMessageBody` 14/14 = **134/134 通过**。
- 合计 **160/160 通过**。
- 隔离 `tsc --noEmit`：临时 `tsconfig.plugin-p2b.tmp.json` 包含 `src/plugin/**/*`、两个新测试与全局 d.ts、`src/lib/widgetSandbox/vendor.d.ts`（对 `?url` 使用 vite/client 类型；为 Node 测试类型临时链接 `@types/node`，已删除/还原），**0 error**。
- 未跑全量 `tsc` / 完整 `vite build`（本机约 3.8 GB 内存、sparse checkout 缺部分 vendor 文件；全量构建与真实浏览器 Worker wasm 资产加载留待 CI/后续环境）。

---

## 8. 代码位置

| 路径 | 说明 |
|---|---|
| `src/plugin/sdk/external/types.ts` | 外部 manifest/package/SDK 类型、DTO、事件、限额类型、错误码、P4b 扩展字段 |
| `src/plugin/sdk/external/permissions.ts` | 封闭 capability 目录（resource/operation/scope）、禁止表、槽位/host 方法映射、grant 校验 |
| `src/plugin/sdk/external/schema.ts` | 外部声明式 UI schema 严格校验（白名单/深度/节点/长度/字节/host 组件/payload） |
| `src/plugin/sdk/external/manifest.ts` | manifest 校验与归一化（信任字段/`native` 拒绝、apiVersion、贡献权限声明、regex 拒绝） |
| `src/plugin/sdk/external/json.ts` / `errors.ts` | JSON 安全/字节长度/裁剪工具；`ExternalRuntimeError` |
| `src/plugin/runtime/external/limits.ts` / `kv.ts` | 默认限额与 KV 配额存储（按插件命名空间隔离） |
| `src/plugin/runtime/external/broker.ts` | Capability Broker：逐次权限检查、grant epoch、KV/settings RPC、禁止方法拒绝 |
| `src/plugin/runtime/external/bootstrap.ts` | QuickJS 内 SDK v0 引导源码（闭包捕获并删除宿主函数，`__twebDispatch` envelope 化） |
| `src/plugin/runtime/external/quickjsEngine.ts` | QuickJS 沙箱核心：Wasm 内存上限、interrupt 超时、消息大小限制、异步 hostCall bridge、销毁清理 |
| `src/plugin/runtime/external/engine.ts` / `engineTypes.ts` / `workerTransport.ts` / `workerProtocol.ts` / `worker.ts` | 引擎抽象、inline/Worker 运输、Worker 消息协议与主线程硬杀、Worker 入口 |
| `src/plugin/runtime/external/hostAdapter.ts` | Host Adapter：Cordis 适配生命周期、权限门控贡献/渲染器、最小 DTO、超时/降级/引擎重建、动作事件 |
| `src/plugin/runtime/external/runtime.ts` | `ExternalPluginRuntime`：本地包安装/卸载、grant/revoke、调试 API、验签 hook、安装记录 |
| `src/plugin/runtime/external/localPackage.ts` | 本地包归一化、SHA-256、P4b `origin/integrity/signature` 形状校验 |
| `src/plugin/runtime/external/schemaRender.ts` | 宿主侧动态 schema 渲染（复用 P2a `renderDeclarativeNode`）与渲染器 match 编译 |
| `src/plugin/host.ts` / `types.ts` / `hostLike.ts` / `index.ts` | Host 集成：`externalRuntime` 选项、`externalPlugins` 启动加载、`getExternalRuntime()`、`uninstall` 注销、UI slot action 转发、调试 API `.external`、导出 |
| `src/plugin/tweb/externalRuntimeBridge.ts` | 无 Cordis 依赖的 UI 热路径桥（工具栏调用外部命令） |
| `src/components/richMessageInput/toolbarSlots.ts` / `toolbar.ts` | `externalCommandButton` host 组件、选中文本快照、结果卡片容器（`tweb-external-command-result`） |
| `examples/external-plugins/word-count/`、`message-card/`、`README.md` | 两个可运行本地包示例与加载说明 |
| `src/tests/pluginExternalSdk.test.ts` / `src/tests/pluginExternalRuntime.test.tsx` | 11 + 15 条新测试 |
| `docs/plugin-p2b-external-runtime.md` | 本文档 |

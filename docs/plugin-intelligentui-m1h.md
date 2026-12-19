# Intelligent UI M1-H：混排外层、自由 HTML 沙箱与通用 A2UI 能力

日期：2026-12-19　｜　仓库：`tweb`（fork `zhouyunsheng31/Cordis-Telegram`，分支 `plugin-kernel`，基线 `015def6`）　｜　范围：项目混排外层、自由 HTML 沙箱块（M1-H）、通用 A2UI 能力（`@expr` / `visible` / `Repeat` / 键控列表）与测试/样例/文档。未新增内置插件 id（仍是 300 个内置插件，全部能力在现有 `a2ui` 插件内，renderer id 仍为 `a2ui`）。

## 1. 交付摘要

- **混排外层**：整条消息 JSON 或 ```` ```intelligentui ```` 围栏，格式 `{"version":"1.0","id":"reply-xxx","revision":1,"blocks":[...]}`；支持 `markdown` / `html` / `a2ui` 块按顺序渲染，未知/非法块显示错误与 fallback，不白屏；无 `blocks`/格式错回落原路径；旧 `{"a2ui":{...}}` 与 ```` ```a2ui ```` 完全兼容。
- **`block.a2ui` 标准单层**：`{"version":"v1.0","surfaceId":"...","catalogId":"intelligent.ui.v1","messages":[...]}`（兼容双层 `{a2ui:{...}}` 但不是协议）。每个 a2ui 块的嵌套 surface 使用 `messageId = <原 messageId>#<blockId>`，与同消息其他块及旧消息互不冲突；草稿/提交隔离。
- **自由 HTML 沙箱块**：`<iframe sandbox="allow-scripts" srcdoc="...">`（不设置 `allow`，不授予同源/弹窗/表单/顶层导航），强制 CSP（无 `'unsafe-eval'`），宿主注入最小桥脚本；`twebSubmit(data)` 经宿主确认层后才会 `actions.sendText` 并派发结构化事件，`twebCopy(text)` 仅本地复制；支持 resize/ready 与严格来源/token 校验。
- **自动执行门禁**：只有消息直接原发且 `fromId` 精确等于 @a2uibot 数字 ID **`9089737807`** 时才自动运行 HTML；其他 fromId、viaBotId 代替、来源不明、转发、自己发出、代码教学一律手动（显示标题、fallback、原因提示与显式「仍要运行（沙箱）」按钮）。可信 ID 为常量 `TRUSTED_HTML_BOT_IDS = ['9089737807']`（`envelope.ts`），也可通过 a2ui 插件配置 `trustedHtmlBotIds` 覆盖。
- **通用 A2UI 能力**：任意组件 `visible`（bool/`@path`/`@expr`）为 false 时不渲染且不占位；任意 Dynamic prop 支持 `{"@expr":"..."}` 安全表达式（手写解析器，无 `eval`/`Function`，三角函数弧度制，`path("/...")` 显式读数据）；泛型 `Repeat` 键控列表（`items`/`children`/`keyField`/`emptyText`，`@item`/`@index` 作用域贯穿动态值、Table、action context）。
- **Catalog**：`intelligent.ui.v1` 增加 `Repeat`、所有组件 `visible` 属性与 `@expr`/`@item`/`@index` 说明；`buildCatalogPromptSummary()` 自动生成给 Bot 的使用摘要。
- **自包含样例**：`docs/plugin-intelligentui-m1h-trig-example.json`（单位圆可拖角度 SVG，纯原生 JS；M3 修复后 HTML 2491 字符 ≤2500、紧凑线格式 3070 字符 < Telegram 4096；SVG 属性全部加引号、几何元素非零、窄屏不裁切、亮/暗主题适配，见 `docs/plugin-intelligentui-m3-fixture-fix.md`）。

## 2. 混排外层协议

线格式（整条消息 JSON，或 ```` ```intelligentui\n{...}\n``` ```` 围栏）：

```json
{
  "version": "1.0",
  "id": "reply-xxx",
  "revision": 1,
  "blocks": [
    {"id": "b1", "kind": "markdown", "text": "**说明**：..."},
    {"id": "b2", "kind": "html", "title": "可拖动单位圆", "fallback": "文字摘要（也会显示在 iframe 下方）", "height": 360, "html": "<!doctype html>..."},
    {"id": "b3", "kind": "a2ui", "a2ui": {"version": "v1.0", "surfaceId": "config", "catalogId": "intelligent.ui.v1", "messages": [{"createSurface": {"surfaceId": "config", "catalogId": "intelligent.ui.v1", "dataModel": {}, "components": []}}]}}
  ]
}
```

规则：

- **识别**：整条文本是 JSON 或 ```` ```intelligentui ```` 围栏；必须含非空 `blocks` 数组，且 `version` 为字符串或至少一个块有字符串 `kind`。普通 JSON（如 `{"hello":"world"}`）、空 `blocks`、旧 `{"a2ui":{...}}`/```` ```a2ui ```` 不会进入本路径；非法 `intelligentui` 围栏 JSON 回落 Markdown 代码块。
- **块顺序**：按 `blocks` 数组顺序渲染；块节点为 `.iui-block[data-block-id][data-block-kind][data-block-index]`，稳定按 `block.id` 复用（重复 id 自动加 `~2` 后缀；缺失 id 回退 `block-<index>`）。
- **markdown 块**：复用 `src/plugin/plugins/markdown/renderMarkdown.ts` 的 `renderMarkdownToFragment`（纯 DOM、无 `innerHTML`）；HTML 标签作为文字显示，不解析；渲染异常时显示错误卡片 + 原文 `<pre>`。
- **html 块**：见第 3 节；`html` 缺失/为空/超过 200KB 时显示错误卡片 + fallback，不创建 iframe；`title` 截断到 160 字符、`fallback` 截断到 400 字符、`height` 限制 80–1600（默认 360）。
- **a2ui 块**：`a2ui` 必须是对象，按单层 `{version, surfaceId, catalogId, messages}` 解析（也兼容 `{a2ui:{...}}` 包装）；无效时显示错误 + fallback。嵌套 `A2UISurface` 的 `messageId` 为 `<原 messageId>#<blockId>`，surface 注册/草稿/提交均与旧消息及同消息其他块隔离；块内 A2UI 动作文本仍为 `[A2UI:<surfaceId>] <action> <context-json>`。
- **未知块**：显示 `未知块类型：<kind>` 错误、可选 `title` 与 `fallback`/`text`，不白屏。
- **`source`（M2 预留规则，M1-H 未实现拉取）**：
  - 同一个 `html` 块同时出现内联 `html` 与 `source` 视为**格式错误**：必须降级该块、不创建 iframe，显示错误与 `fallback`，**不能任选其一**（解析器返回 `error:"HTML 块同时包含内联 html 与 source（格式错误，已降级）"`、`html:""`）。
  - M1-H 仅支持内联 `html`；只带 `source` 的块在 M1-H 降级为错误卡片 + `fallback`（`HTML source 拉取属于 M2 能力，M1-H 仅支持内联 html`），不自动拉取。
  - M2 实现 `source` 时：仅允许与 `adapter.baseUrl` **同源**的 URL；跨源（含跨源重定向）不得携带 `cap` 或 `Authorization`；收到完整版本并校验后才启动，失败保留上一版/摘要。
- **上限**：`blocks` 最多 40 个（超出部分省略并追加一条「超过上限」提示块）；Markdown 文本上限 200KB（超限截断并标注）；HTML 上限 200KB；提交载荷上限 12,000 字符；复制文本上限 10,000 字符；表达式长度上限 2000、token 240、解析/求值嵌套 64。
- **revision 合并**：同一 `id` 的更新：
  - `revision` 小于当前版本 → 忽略（保留较新 UI）；
  - `id` 变化 → 返回不兼容，由消息挂载层整体重挂；
  - 同 `block.id` 且同 `kind` 复用块容器；Markdown 仅在文本变化时重渲染；A2UI 块同 surface 走 `applyParsed` 增量合并；
  - HTML 块按内容键（`title`/`fallback`/`height`/`html`/`error`/`sourceOnly`/信任状态）比较：**相同则完全不重建 iframe**（保留拖动位置、Canvas、动画、内部变量状态），变化才替换该块 iframe；移除块则销毁对应 iframe/监听器；重排只移动块容器。

## 3. 自由 HTML 沙箱块（M1-H）

### 3.1 隔离与 CSP

- iframe 属性：`sandbox="allow-scripts"`（**只有** `allow-scripts`；无 `allow-same-origin`、`allow-popups`、`allow-top-navigation`、`allow-forms`、`allow-downloads` 等；不设置 `allow` 属性）；`referrerpolicy="no-referrer"`；有 `title`。
- `srcdoc` 由 `buildSandboxSrcdoc(html, token, blockId)` 构建：在模型文档 `<head>` 开始处（无 `<head>` 时在 `<html>` 后插入 `<head>`；无 `<html>` 的片段包装成完整文档）最先注入 CSP meta 与桥脚本，保证 CSP 早于模型样式/脚本生效。模型自带 `<style>`/`<script>` 保持不变。
- 强制 CSP 字符串（`HTML_SANDBOX_CSP`）：

```
default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; media-src data: blob:; form-action 'none'; frame-src 'none'; base-uri 'none'
```

  - 只允许内联样式/内联脚本；**没有 `'unsafe-eval'`**：模型 HTML 自己也不能用 `eval` / `new Function`。
  - `connect-src 'none'` 阻断 fetch/XHR/WebSocket 等联网；`default-src 'none'` + 无外部 `script-src`/`style-src` 来源阻断外部脚本、样式、图片、字体；`img-src data: blob:`、`media-src data: blob:`、`font-src data:` 仅允许内联数据；`form-action 'none'`、`frame-src 'none'`、`base-uri 'none'` 阻断表单、嵌套 iframe、`<base>`。
  - 外部 http(s) 资源引用不需要预扫描拒绝：CSP 会在加载时阻止并可在浏览器控制台看到拦截；宿主保留静态诊断（见下）但不会因正文出现 URL 文本而误拒整块。
- 宿主 DOM/Telegram 登录态/本地存储因 sandbox 唯一不透明源隔离，iframe 无法读取或修改父页面。

### 3.2 宿主注入桥 API

桥脚本在每个 iframe 内先于模型脚本执行：

- `window.twebSubmit(data)`：向宿主发送 `submit` 请求（`data` 会被 JSON 序列化；不是直接发送）。
- `window.twebCopy(text)`：向宿主发送 `copy` 请求（仅本地复制）。
- 自动上报：`ready`（桥初始化时）、`resize`（`ResizeObserver` + `load` + `resize` + 400ms 轮询，测量文档/`body` 最大高度，变化 ≥2px 才发）。
- 所有消息为 `parent.postMessage({channel:'tweb-intelligent-ui', token, blockId, type, ...}, '*')`；`token` 是每 iframe 随机生成（`crypto.getRandomValues`，回退 `Math.random`），不同 iframe/消息 token 不同。

宿主监听 `window` 的 `message` 事件并校验：

1. `event.source === iframe.contentWindow`（其他窗口/iframe 的消息静默忽略）；
2. `data` 是对象；
3. `data.channel === 'tweb-intelligent-ui'`、`data.blockId === blockId`、`data.token === token`（不匹配即忽略并记录 bridge 诊断）。

通过校验后的处理：

| type | 载荷 | 宿主行为 |
|---|---|---|
| `ready` | — | 标记 `.iui-html-block[data-html-ready="true"]` |
| `resize` | `{height:number}` | 非有限数记录诊断；高度限制在 80–1600，更新 iframe `height`/style 与 `data-html-height` |
| `copy` | `{text:string}`（≤10000 字符） | 仅本地复制（`navigator.clipboard.writeText`，失败回退 textarea+`execCommand`），状态栏反馈「已复制/复制失败」，派发 `tweb/intelligent-ui-action`（`type:"copy"`, `copied`）；**不调用 `sendText`** |
| `submit` | `{data:any}`（JSON ≤12000 字符） | **不直接发送**：在块内打开确认层（标题、摘要预览、完整 JSON 预览）；用户点「确认发送」后才 `actions.sendText` 并派发事件；点「取消」关闭且不发送、不派发提交事件 |
| 其他/非法 | — | 忽略并记录诊断（`getEnvelopeDiagnostics(node)` 可读，最多 80 条去重；同时不抛异常、不白屏） |

**提交确认与固定文本格式**：

- 确认后发送文本：`[IntelligentUI:<msgId>:<blockId>] submit <JSON>`（`msgId` 为 `renderContext.messageId`，如 `1:2`；JSON 为紧凑 `JSON.stringify(data)`）。
- 同时通过 `actions.sendText` 调用（meta 带 `source:"intelligent-ui-html"`, `messageId`, `blockId`）并派发 `tweb/intelligent-ui-action`（及 `session/intelligent-ui-action`）结构化事件：
  `{kind:"html", source:"html", type:"submit", action:"submit", messageId, blockId, title, payload, json, text, confirmed:true, at}`。
- 旧 A2UI `Button` 事件动作行为保持不变（M0/M1 测试继续通过，文本仍 `[A2UI:<surfaceId>] ...`），不经过 HTML 确认层。
- 未知类型/非法载荷（非对象、token/channel/blockId 不匹配、超大 submit/copy、非有限高度、无法序列化数据）全部忽略并记诊断，不调用 `sendText`。

### 3.3 自动执行门禁（可信来源 = 精确 @a2uibot ID 9089737807）

`classifyHtmlTrust(renderContext, envelope, block, trustedBotIds?)` 按可获得的 `MessageRenderContext` 字段判定：

- **唯一自动运行条件**：消息对象存在、非转发、非自己发出、非教学/源码展示，且**原发 `fromId` 精确等于 @a2uibot 数字 ID `9089737807`**（`fromId` / `message.fromId` / `message.from_id`；number 或 string 形式都按字符串比较，如 `9089737807` 与 `"9089737807"` 等价）。可信 ID 列表来自常量 `TRUSTED_HTML_BOT_IDS = ['9089737807']`（`src/plugin/plugins/a2ui/envelope.ts`），可通过 a2ui 插件配置 `trustedHtmlBotIds`（字符串/数字数组）覆盖；服务 `a2ui.trustedHtmlBotIds` 也会暴露默认值。
- **不自动运行（全部手动门禁）**：
  - `untrusted-sender`：`fromId` 是其他值（哪怕 `viaBotId` 指向 @a2uibot 也不算；**不使用 `viaBotId` 代替 `fromId`**）；
  - `unknown-origin`：无 message、缺少 `fromId`/`from_id`（即使带 `viaBotId`），或 `fromId` 为空；
  - `forwarded`：`message.fwd_from` / `fwdFromId` / `fwd_from_id` / context `forwarded`（即使 fromId 是 9089737807 也手动）；
  - `outgoing`：`message.pFlags.out` / `is_outgoing` / `message.out` / context `isOut` / `fromMe`（即使 fromId 是 9089737807 也手动）；
  - `teaching`：envelope 标记 `teaching:true`、任一 markdown 块含 ```` ```html ```/`svg`/`js`/`css` 围栏、或块 `sourceOnly:true`/`executable:false`/`mode:"source"`。
- 未自动运行时**不创建 iframe**，只显示 `title`、`fallback`、原因提示与按钮「仍要运行此交互内容（沙箱）」；用户显式点击后才创建同样的沙箱 iframe（`data-html-user-ran="true"`）。块容器与 `.iui-html-block` 的 `data-html-trust` 记录信任原因：可信为 `trusted-bot`，其余为 `untrusted-sender` / `forwarded` / `outgoing` / `unknown-origin` / `teaching`。
- 已补充 `MessageRenderContext` 字段：`isOut`、`fromMe`、`forwarded`、`fromId`、`fwdFromId`、`viaBotId`（`buildMessageRenderContext` 从 `message.pFlags.out`、`fwd_from`、`fwdFromId`、`fromId` 等派生，并在 renderer 更新时重新判定）。
- 普通 Markdown/```` ```html ```` 代码围栏永远不会触发 HTML 执行，只有混排外层的结构化 `html` 块才可能自动运行；测试 Bot 换号或需要多 Bot 白名单时改 `TRUSTED_HTML_BOT_IDS` 或配置 `trustedHtmlBotIds`。

### 3.4 异常与降级

- iframe 不存在/无脚本/加载被 CSP 阻断时，iframe 下方始终显示 `fallback` 文字（`.iui-html-block__fallback[data-role="html-fallback"]`）与标题，不会只留空白。
- HTML 超限/缺失显示 `.a2ui-error[data-role="html-error"]` + fallback；未知块显示错误 + 标题/fallback。
- 诊断可通过 `getEnvelopeDiagnostics(node)` 读取（`kind:"html-bridge"` / `"html-block"`）；`A2UISurface.getDiagnostics()` 返回表达式/动态值诊断。
- 未做离屏暂停（IntersectionObserver）与 iframe 崩溃重置按钮：iframe 在消息卸载/替换时销毁，滚动重开不恢复 iframe 内部状态（文档列为后续项）。

## 4. 通用 A2UI 能力（`intelligent.ui.v1` / 旧消息兼容）

### 4.1 受限表达式 `{"@expr":"..."}`

任何 Dynamic prop 都可写成 `{"@expr":"..."}`；`resolveValue` / `resolveDeep` 递归解析数组、对象与其动态指令（`@path` / `@expr` / `@item` / `@index`），用于标题/文本、前缀/后缀、Table rows/列、Button action context、disabled、`visible`、Repeat `items` 等。表达式引擎在 `src/plugin/plugins/a2ui/expr.ts`，**手写 tokenizer + 递归下降 parser + AST 求值器**，不使用 `eval` / `Function`，无属性访问语法、无循环。

语法：

- 字面量：数字（十进制/小数/科学计数法）、单/双引号字符串（支持 `\n \t \r \\ \" \' \uXXXX`）、`true`、`false`、`null`。
- 运算符：`+ - * / % **`（`**` 右结合，`-2 ** 2 = -4`）；比较 `== != < <= > >=`（兼容 `===`/`!==` 写法，同 `==`/`!=`）；逻辑 `&& || !`（短路）；三元 `?:`；括号 `( )`。`+` 任一侧是字符串时做字符串拼接。
- 路径与作用域：
  - `path("/cpu")`：读 dataModel JSON Pointer（**裸 `/` 只作除法**，不用 `/cpu`）；
  - `path("@item.name")` / `path("@item.code")` / `path("@item")` / `path("@index")`：Repeat 作用域；
  - `item("field")` / `item()`：Repeat 当前项字段 / 原值；
  - `index()`：Repeat 当前索引。
- 函数：`min max abs round floor ceil sqrt sin cos tan asin acos atan atan2 pow clamp len if`（加上 `path item index`）。`round(x[, digits])`、`clamp(x,min,max)`、`len(str|array|object)`、`if(cond,a,b)` 惰性求值；`min/max` 可变参数。
- 常量：`pi`（`PI` 也可）与 `e`。
- **三角函数/反三角函数统一用弧度**：`sin(pi/2)=1`、`cos(pi)=-1`、`tan(pi/4)=1`、`asin(1)=pi/2`；`tan(pi/2)`（|cos|<1e-12）视为无定义。
- 出错处理：未知函数/标识符、语法错误、非有限数字操作数、除零/模零、`sqrt` 负数、定义域外、嵌套超限等 → 返回 `undefined` 并记录诊断（去重，最多 40 条/表面），绝不抛进渲染器。缺失指针返回 `undefined`。
- 示例：
  - `{"@expr":"path('/base') * path('/factor') > 15 ? '高' : '低'"}`
  - `{"@expr":"'合计 ' + (path('/base') + path('/factor'))"}`
  - `{"@expr":"clamp(round(path('/v'), 1), 0, 100)"}`
  - `{"@expr":"path('@index') + ': ' + path('@item.name')"}`

### 4.2 `visible`

- 任意组件都可加 `visible`: `DynamicBoolean`（布尔、`{"@path":"/show"}`、`{"@expr":"... && ..."}`）；缺省/未提供视为可见；解析为 false/0/空串/null/undefined 时该组件及其整个子树不渲染、不占位（Solid `Show` 不创建节点；旧 DOM 路径返回 `null` 不插入）。
- 隐藏节点不继续渲染子树（不会因隐藏子树中的未知/循环组件报错；可见时仍完整执行深度上限 14、循环引用检测）。
- 非法 `visible` 表达式解析为 undefined → 视为 false 并记录表达式诊断。
- 旧 `loom.basic.v1` 也支持 `visible`（通过同一解析器）。

### 4.3 泛型 `Repeat`

```json
{
  "id": "repeat",
  "component": "Repeat",
  "items": {"@path": "/todos"},
  "children": ["row"],
  "keyField": "id",
  "emptyText": "暂无条目"
}
```

- `items`：DynamicArray — 数组字面量（可包含动态子项）、`{"@path":"/todos"}` 或 `{"@expr":"..."}`；非数组按空数组处理；最多渲染 100 项（超出截断并记录诊断）。
- `children`：`ComponentId[]`，每项渲染一次子树，使用该组件在 `components` 中的定义；保留嵌套深度（14）与循环引用检测。
- 项作用域：
  - `{"@item":"field"}`：取当前项字段（也支持 `{"@item":"$"}` 或 `{"@item":true}` 取原值、点路径/JSON Pointer）；
  - `{"@index":true}`：当前索引（0 起）；
  - 表达式里用 `path("@item.field")`、`path("@index")`、`item("field")`、`index()`；
  - 以上作用域适用于所有动态 prop、Table rows/列、Button action context（`{"@item":"id"}` / `{"@index":true}` / `{"@expr":"path('@item.qty')*2"}`）和 `visible`（如 `visible:{"@item":"done"}` 只显示已完成项）。
- `keyField`：默认 `"id"`；若 item 是该字段的字符串/数字且非空，以其值作为 DOM key（`data-key`），否则回退索引（`"0"`、`"1"`…）。重复 key 自动附加 `#2`。DOM 属性：容器 `.iui-repeat[data-key-field][data-item-count]`，每项 `.iui-repeat__item[data-repeat-item][data-key][data-index][data-item-index]`。
- 更新/重排：同 key 的项复用同一 DOM 子树与信号（item/index 更新为响应式信号），仅内容更新，不重建节点；被移除 key 的节点销毁；重排只移动节点。
- 空数组：渲染 `.iui-repeat__empty[data-role="repeat-empty"]`，文本为 `emptyText`（缺省 `暂无条目`）。
- 保留旧 `BudgetSummary` / `List` 实现与行为不变。

### 4.4 Catalog 更新与模型提示

`src/plugin/plugins/a2ui/catalog.ts`：

- `intelligent.ui.v1` 组件增至 17 个（旧 10 + Slider/SegmentedControl/NumberField/BudgetSummary/Table/List + **Repeat**）；每个组件 props 自动带 `visible: DynamicBoolean?`。
- `instructions` 与 `buildCatalogPromptSummary()` 自动输出：混排/绑定约定、`visible`、`@expr` 语法与函数（含弧度制与 `path("/...")`）、`Repeat` 用法与 `keyField`、`@item`/`@index` 作用域、错误降级说明。摘要格式仍为 `- Component(props): description`，`buildPromptSummary('loom.basic.v1')` 仍可用。
- `getCatalog` / `promptSummary` / `parseEnvelope` / `htmlSandboxCsp` 通过 `a2ui` 服务暴露。

## 5. Bot 输出说明（给模型/测试 Bot）

- 普通问答仍用普通文本，不要为了展示而插入界面。
- 需要混排时发送整条 JSON（无 `parse_mode`，不要包解释文字）或 ```` ```intelligentui ```` 围栏；解释放进 `markdown` 块，控件用 `a2ui` 块（`block.a2ui` 为标准单层 payload），需要全新布局/绘图/动画时用 `html` 块。
- `html` 块需自包含文档（HTML+内联 CSS+内联 JS，无外部资源、无 `eval`/`new Function`）、`title`、`fallback` 文字摘要、`height`（80–1600）。交互中需要把结果交给 Bot 时调用 `window.twebSubmit(data)`（用户确认后宿主以 `[IntelligentUI:<msgId>:<blockId>] submit <JSON>` 发回）；复制用 `window.twebCopy(text)`（只本地复制）。
- 用户提交后依据提交快照/最新值回答，不沿用旧参数；普通拖动/筛选/计算由客户端本地完成，不调用模型。
- 目录摘要仍固定在客户端 catalog，与 Bot 侧提示词同版本发布；模型按需挑选组件，不要声称未注册组件已支持。
- **Telegram 长度限制**：单条 `sendMessage` 4096 字符；本样例 HTML 2464 字符、紧凑整条 JSON 2974 字符可单条发送。超长 HTML/文档（客户端解析上限 200KB）在 M1 无自适应传输，留待 M2 适配器（上传/分块/完整性校验、收到完整版本才启动）；不要试图把超长 JSON 切段发送（会产生残缺协议）。

## 6. 样例与可复现验证

- **fixture**：`docs/plugin-intelligentui-m1h-trig-example.json`
  - 一条消息：`b1` Markdown 说明 → `b2` HTML 可拖动单位圆（SVG 圆、点、sin/cos 投影线、tan 切线、角度/弧度/sin/cos/tan 实时读数、`twebSubmit` 按钮，height 360）→ `b3` Markdown 观察与确认说明。
  - HTML 2491 字符（≤2500），紧凑整条 JSON 3070 字符（<4096）；纯原生 JS、无外部 URL、无 eval/Function、无硬编码产品组件；M3 修复后所有 SVG/HTML 属性加引号、几何元素 `p/ra/co/si/ta` 均为正尺寸 `rect`/`circle`、`getBBox()` 非零、360/720 宽亮/暗主题读数与按钮不裁切（证据 `docs/plugin-intelligentui-m3-fixture-evidence.json`、脚本 `scripts/plugin-intelligentui-m3-fixture-check.mjs`）。
- **jsdom 真实渲染链测试**（`src/tests/pluginIntelligentUIM1H.test.tsx`，真实 `TwebPluginHost` + 300 内置插件 + `createSolidMessageText` → `PluginMessageMount` → `a2ui`；已加入 `.github/workflows/plugin-ci.yml`）：新增 **10 条**：
  1. `@expr` 算术/优先级/逻辑/三元/函数/弧度制与常量；
  2. `path()`/Repeat 作用域/非法表达式诊断（除零、定义域、未知函数、注入字符串等）；
  3. 混排 markdown+HTML+单层 a2ui 顺序、markdown 安全（不解析 HTML）、iframe 属性/CSP 无 `unsafe-eval`/桥脚本/fallback、a2ui 块动作与同 surfaceId 旧消息隔离；
  4. HTML 桥：来源/token/channel/blockId 校验、随机 token 不复用、resize 夹取 [80,1600]、ready、copy 仅本地、submit 确认/取消/确认后固定格式发送与结构化事件、超大载荷拒绝、诊断；
  5. HTML 自动执行门禁：只有 `fromId === 9089737807`（number 或 string）自动运行；其他 fromId（777）→ `untrusted-sender`、仅 `viaBotId` 指向可信 ID 而 fromId 为别的值/缺失 → 手动、转发/自己发出（含可信 ID）/来源不明/代码教学/显式 `teaching` 均不建 iframe，显示标题+fallback+原因并记录 `data-html-trust`；显式点击后沙箱运行；`TRUSTED_HTML_BOT_IDS` 与 `classifyHtmlTrust` 第 4 参数自定义白名单有断言；
  6. 上限与降级：HTML 超 200KB、缺失 html、title/fallback 截断、未知块、blocks 数量超限、空 blocks/普通 JSON/非法围栏回退、旧 A2UI 兼容、服务元数据；**inline+source 回归**：同一块同时有内联 `html` 与 `source`（包括空字符串内联 html）一律格式错误→`html:""`/不创建 iframe/显示错误+fallback，不任选其一；`source`-only 明确 M2 待做→错误+fallback 无 iframe；`source` 相关的 `TRUSTED`/`fromId` 规则见上；
  7. revision 合并：相同 HTML 内容同 revision 更新保留同一 iframe 节点与状态、内容变化只替换该 iframe、旧 revision 忽略、同 revision 内容变更合并、块移除/重排、a2ui 块原地更新、envelope id 变化重挂；
  8. fixture 结构与限制（≤2500 字符 / <4096 握手格式）、真实链渲染、srcdoc 注入顺序与无 `unsafe-eval`；
  9. Repeat/visible/@expr 综合：键控列表 `@item`/`@index`、`keyField`（id 与自定义 code）、空列表 `emptyText`、项内 `visible:{"@item":"done"}`、Table rows `@expr`、Button action context、重排/修改/增删后同 key DOM 节点与子节点复用、旧 key 销毁、模型变更实时重算；
  10. 空 Repeat fallback、`visible:false` 不占位、catalog 摘要包含 `Repeat`/`visible`/`@expr`/`path("/cpu")`/radians/keyField。
- **本机定向验证**（遵守资源约束，未跑全量 tsc/全量 vitest/vite build）：
  - `pluginIntelligentUIM1H.test.tsx`：**10/10 通过**；
  - `pluginIntelligentUIM0.test.tsx`：**4/4 通过**；
  - `pluginIntelligentUIM1.test.tsx`：**6/6 通过**；
  - 三文件定向合跑：**3 files / 20 tests 通过**。
  - 全量 `tsc` / 全量插件测试 / `vite build` / 部署由 push 后 GitHub Actions（云端 16GB，见 `.github/workflows/plugin-ci.yml`）执行。
- **真实 Chromium 回放（fixture）**：临时轻量 Vite dev harness + Chromium 1259（`/root/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome`）完成真实回放，证据在 `docs/plugin-intelligentui-m1h-e2e.json`（`ok: true`）与 `docs/plugin-intelligentui-m1h-e2e.png`（临时 harness 文件用后已删除）：
  - 真实渲染链启动 300 插件全部 active；`.tweb-plugin-message[data-plugin-renderer="a2ui"]` 内按序渲染 `b1 markdown → b2 html → b3 markdown`。
  - iframe 属性：`sandbox="allow-scripts"`、无 `allow` 属性、height 320、srcdoc 含 CSP、无 `unsafe-eval`；iframe 内 `parent.document` 访问抛 `SecurityError`；`window.twebSubmit`/`window.twebCopy` 存在。
  - 初始读数 `0° / 0.00 / sin 0.000 / cos 1.000 / tan 0.000`；用真实鼠标从 `(230,140)` 拖到 `(140,50)` 后读数变为 `90° / 1.57 / sin 1.000 / cos 0.000 / tan 未定义`，圆上点与投影线 `d` 同步更新（本地 0 模型调用）。
  - 回放消息 `fromId = 9089737807`（@a2uibot）；点「把当前角度发给助手」先出现确认层（`confirmed` 前 sent=0）；点取消 sent 仍为 0、无提交事件；再次点发送并确认后 `actions.sendText` 收到 `[IntelligentUI:1:8801:b2] submit {"deg":90,"rad":1.571,"sin":1,"cos":0,"tan":null}`，`tweb/intelligent-ui-action` 收到提交事件（`confirmed:true`）。
  - iframe 内调用 `window.twebCopy('单位圆示例复制')` 仅本地复制（状态「已复制」、`copied:true`、sent 仍 1）；0 console error / 0 page error。
- **未做的验证（不伪造）**：未接真实 Telegram 测试 Bot / 真实登录聊天页端到端（等星协调 Bot 身份/发送链路）；未向方妍/星发送测试/截图/验收消息。

## 7. 测试文件与改动清单

- 新增：`src/plugin/plugins/a2ui/pointer.ts`、`expr.ts`、`dynamic.ts`、`envelope.ts`、`htmlBlock.ts`、`envelopeView.ts`、`src/tests/pluginIntelligentUIM1H.test.tsx`、`docs/plugin-intelligentui-m1h-trig-example.json`、`docs/plugin-intelligentui-m1h.md`、`docs/plugin-intelligentui-m1h-e2e.json`、`docs/plugin-intelligentui-m1h-e2e.png`。
- 修改：`src/plugin/plugins/a2ui/{protocol,catalog,surface,index}.ts`、`intelligent/solidSurface.tsx`、`src/plugin/{events,types}.ts`、`src/plugin/tweb/messagePartSlots.ts`、`.github/workflows/plugin-ci.yml`。
- 未新增内置插件 id；内置插件数量保持 300。

## 8. 遗留与后续（M2+）

- **Telegram 4096 限制**：单条混排消息与 HTML 需保持紧凑；超长 HTML 传输/分块/完整性校验/适配器更新原卡留 M2（当前客户端上限 200KB 仅防御，不代表 Telegram 能单条发送）。
- **`source` 资源块**：M1-H 未实现拉取（仅内联 `html`；`source` 单独出现降级，内联与 `source` 同时出现按格式错误降级并显示 fallback）。M2 接入 `source` 时遵循：与 `adapter.baseUrl` 同源才允许拉取，跨源重定向不携带 `cap`/`Authorization`；完整版本校验后启动，更新失败保留上一版与摘要。
- **HTML 来源可信度**：无法从当前 renderContext 验证发送者是 Bot（仅能排除转发/自己/无名发送者/教学消息）；M2 接入 Bot 元数据白名单后可收紧。
- **HTML 状态与生命周期**：iframe 内部状态只在同消息 revision 同内容时保留；滚动卸载/重开、离屏暂停、崩溃重置按钮、`twebGetState`/草稿持久化未做；token 校验防止跨 iframe/窗口伪造，但模型脚本自身按设计可调用桥 API（不能直接 `sendText`，必须用户确认）。
- **Expression/Repeat 扩展**：无函数自定义/日期/字符串方法；Repeat 作用域目前为单层 item/index（嵌套 Repeat 内层覆盖外层作用域）；Table 排序/筛选/分页与 Chart.js 未接；完整 A2UI 1.0 schema 校验/函数/RPC/Tabs/Modal 等仍未做。
- **真实 Bot 端到端**：待星协调真实测试 Bot 身份及 Telegram 发送链路后补做；fixture 已完成真实 Chromium 本地回放，但本轮不声称真实 Telegram 聊天页端到端通过。

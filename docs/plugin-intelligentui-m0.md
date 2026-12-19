# Intelligent UI M0 客户端回放验证与修复

> 2026-12-19 M1 前回归修复：星指出「不能仅凭 `inputMode` 把字符串强转 number」。已改为仅按 ①绑定原值是 JSON number 或 ②组件显式声明 `valueType:"number"`（兼容 `inputType:"number"`）判定数字字段；`inputMode` 只作为键盘提示。字符串邮编/编号/`"007"` 即使 `inputMode:"numeric"` 仍保持 string 并保留前导零；空值保持 `""`（不会变成 0），非法文本保留 string。详见文末「M1 前回归修复」与 `src/tests/pluginIntelligentUIM0.test.tsx`。

日期：2026-12-19　｜　仓库：`tweb`（fork `zhouyunsheng31/Cordis-Telegram`，分支 `plugin-kernel`，基于 `25b2ad0`）　｜　范围：只做客户端回放、修复与文档；不改协议、不引入 Ark UI、不做新 Bot、不部署 Vercel、不联系方妍或改其他 Bot。

## 结论

- **客户端回放通过**：真实插件宿主（300 builtin 全启用）+ 真实消息渲染链 `SolidMessageText` → `SolidMessageTextBody` → `createPluginMessageCandidate` → `PluginMessageMount` → `MessageRendererRegistry` → `a2ui` 插件 → `A2UISurface`，在 jsdom 与真实 Chromium 中都跑通了「渲染表单 → 修改字段 → 提交最新值 → 两条消息隔离 → 降级不白屏」。
- **真实 Bot 端到端未做**：等星协调的独立测试 Bot 身份/权限与真实 Telegram `sendMessage` 链路（本轮不涉及测试 Bot 身份/token）。没有发送真实 Bot 消息，也没有在登录后的 Telegram 聊天页里验证整条真实消息气泡；**本轮不谎称真实 Bot 端到端通过**。
- 浏览器 E2E 使用临时 Vite harness 页面（真实源码、真实 host 和 `createSolidMessageText` 链，非组件 imitation；测试后已删除临时页面），在真实 Chromium 里用真实键盘输入与点击完成交互，结果和截图保存在 `docs/`。

## M0 样例 payload

由测试 Bot 通过 Telegram `sendMessage` 发送整条 JSON（纯 JSON，无 ```a2ui 围栏也可解析；客户端同时兼容 ```a2ui 围栏）。

```json
{
  "a2ui": {
    "version": "v1.0",
    "surfaceId": "learning-prefs",
    "messages": [
      {
        "createSurface": {
          "surfaceId": "learning-prefs",
          "catalogId": "loom.basic.v1",
          "dataModel": {"name": "", "dailyMinutes": 30},
          "components": [
            {"id": "root", "component": "Column", "children": ["title", "intro", "nameField", "minutesField", "submit"]},
            {"id": "title", "component": "Heading", "text": "登记学习偏好", "level": 2},
            {"id": "intro", "component": "Text", "text": "请填写你的称呼和每天计划学习的分钟数。", "tone": "muted"},
            {"id": "nameField", "component": "TextField", "label": "称呼", "placeholder": "你的名字", "value": {"@path": "/name"}},
            {"id": "minutesField", "component": "TextField", "label": "每天学习分钟数", "placeholder": "30", "inputMode": "numeric", "value": {"@path": "/dailyMinutes"}},
            {
              "id": "submit",
              "component": "Button",
              "text": "提交",
              "variant": "primary",
              "action": {
                "event": {
                  "name": "submit_preferences",
                  "context": {
                    "name": {"@path": "/name"},
                    "dailyMinutes": {"@path": "/dailyMinutes"}
                  }
                }
              }
            }
          ]
        }
      }
    ]
  }
}
```

## 客户端回放结果（逐项）

| M0 项 | 结果 | 说明 |
|---|---|---|
| 1. 真实渲染路径渲染表单 | **通过** | `createSolidMessageText`（phase=final）选中 `a2ui` renderer，`PluginMessageMount` 挂载 `.a2ui-surface[data-surface-id="learning-prefs"]`，渲染标题、称呼/分钟输入框（默认值 `""`/`30`）、提交按钮。 |
| 2. 修改后提交取最新值 | **通过** | 称呼→`小明`、分钟→`45` 后点提交，事件 `tweb/a2ui-action` 与 `actions.sendText` 都收到 `{"name":"小明","dailyMinutes":45}`，不是默认 `""`/`30`；`sendText` 文本为 `[A2UI:learning-prefs] submit_preferences {"name":"小明","dailyMinutes":45}`，`messageId="1:2"`。 |
| 3. `dailyMinutes` 类型 | **通过（修复后）** | 数字字段统一发 JSON number：默认提交 `30`，编辑后 `45` 都是 number；规则见下。 |
| 4. 两条消息互不串值 | **通过（含加固）** | 不同 surface + 不同 messageId、同一 surfaceId + 不同 messageId 各自编辑/提交互不影响；无 messageId 时也修复了服务注册表覆盖与 DOM input id 冲突。 |
| 5. 降级/不误判 | **通过** | 未知子组件/未知根组件显示错误卡片且已知兄弟组件继续渲染；非法 ```a2ui JSON 回落 Markdown 代码块；纯文本、普通 JSON、截断 JSON 走原文本路径；禁用 a2ui 插件回落原文本，围栏消息回落 Markdown，重新启用恢复卡片。 |
| 6. 回归/构建 | **通过** | 插件相关 **25 文件 314/314** 通过（原 24 文件 310 + 新增 4）；全量 `tsc --noEmit` **0 error**；`vite build` 成功（460 chunks）；`check-bundle-mangling.mjs dist` 通过。 |

## M0 修的问题

### 1. TextField 数值字段类型不稳定（`src/plugin/plugins/a2ui/surface.ts`）

- **修复前**：`dataModel.dailyMinutes = 30`（number）默认提交是 number；用户编辑一次后 `input.value` 是字符串，写回 `dataModel` 变成 `"45"`（string）。同一个字段「没改就提交」和「改了再提交」类型不同，Bot 无法预期；此外 `inputMode: "numeric"` 但初始值是字符串 `"10"` 时，不改提交仍是 string。
- **选择的行为**（M1 前按星的意见修正）：**只有绑定原值是 JSON number 或显式声明 `valueType:"number"` 的字段才是数字字段；普通字符串字段保持 string。**
  - 判定为数字字段：绑定路径原值是 JSON number，**或** 组件显式声明 `valueType: "number"`（兼容 `inputType: "number"`）。`inputMode` 只是键盘提示，**不参与**类型判定。
  - `coerceTextFieldValue(raw, numericIntent)`：合法十进制有限数（含小数、科学计数法、前后空白）→ `Number`；空串或非数字文本（如 `45abc`）→ 保留原始字符串，不丢用户输入。
  - 初始值是数字字符串且判定为数字字段时，渲染时将其规范化成 number，使「不改直接提交」和「改后提交」类型一致（空串/非法文本仍保持 string）。
  - 每个 surface 按字段记住 numeric intent，用户清空或输入非法值后再改回数字仍按数字写回；清空时写回 `""`，绝不变成 0。
  - **兼容性**：字符串邮编/编号/`007` 即使 `inputMode:"numeric"` 也保持 string、保留前导零；没有 number 原值且没有显式 `valueType:"number"` 的普通 `TextField` 完全始终写 string。catalog 中 `TextField` 描述已同步说明该规则。

### 2. 同一 `surfaceId` 的消息隔离加固（`a2ui/index.ts`、`a2ui/surface.ts`）

- 正常真实路径下 `messageId` 由 `peerId:mid` 生成，服务注册表 key 为 `messageId:surfaceId`，同一 surfaceId 的不同消息本来就隔离；新增测试确认两种隔离场景都通过。
- 但若渲染上下文没有 `messageId`（例如直接 renderer 调用或缺少 peer/mid），旧实现：
  - 服务注册表 key 都退化成 `message:surfaceId`，后渲染的 surface 覆盖前一个，`listSurfaces()` 只剩一个；
  - `TextField` 的 DOM `input id` 都是 `a2ui-m-<field>`，同一页面会重复。
- 修复：无 `messageId` 时按 surface 唯一实例 `instanceId` 存注册表 key（`listSurfaces()` 保留每条消息的 surface），DOM id 退化为 `a2ui-m<instanceId>-<field>`；有 `messageId` 时 key/input id 格式保持不变。

## 实际验证方式与限制

- **jsdom 自动化回放**（提交在仓库内）：`src/tests/pluginIntelligentUIM0.test.tsx`，挂载真实 `createSolidMessageText` + `PluginMessageMount`，使用真实 `TwebPluginHost` 与 `BUILTIN_PLUGINS`（300 插件全部启动），通过真实 `actions.sendText` / `host.createMessageActions` 经 `app.messages` 服务落到 fake rootScope 的 `appMessagesManager.sendText`。
- **真实浏览器回放**：临时 `m0-replay.html` + `src/m0ReplayEntry.ts`（测试后删除，未留在仓库）由 Vite dev server 提供，使用真实 Chromium 1259（`/root/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome`）通过 Playwright 驱动；页面挂载同样的 `createSolidMessageText` 真实链和 300 active 插件，实际用键盘输入和点击按钮；验证两条同 surfaceId 消息、未知组件、非法围栏 JSON、纯文本、插件禁用/启用。结果：300 active、3 个 A2UI surface + 1 个 markdown 降级，3 次 action 与 sendText，0 page error / 0 console error。
- **没做的部分**：登录后的真实 Telegram 聊天页 / 真实 Bot 收发消息 / 独立测试 Bot 提示词与权限（等星协调）；Vercel 部署由主 agent 进行。浏览器 harness 用自定义气泡外框承载真实的 `SolidMessageText` 输出，不是实际聊天页气泡布局截图。

## 测试与证据

- 新增测试：`src/tests/pluginIntelligentUIM0.test.tsx`（4 条）
  1. 真实链渲染 M0 表单 + 编辑后提交最新值 + `actions.sendText` 文本/事件校验；
  2. 数字字段类型一致性（初始 number、numeric `inputMode`、普通字符串、空值、非法输入、恢复数字）；
  3. 两条消息隔离（不同 surface/message、同 surfaceId 不同 messageId、同 surfaceId 无 messageId 注册表与 DOM id 加固）；
  4. 降级（未知组件/根组件、非法围栏 JSON、纯文本、普通 JSON、截断 JSON、禁用/启用插件）。
- CI：`.github/workflows/plugin-ci.yml` 已加入 `src/tests/pluginIntelligentUIM0.test.tsx`。
- 插件测试：`25 files / 314 tests passed`（含原有 24 文件 310 条全部回归）。
- 类型检查：`NODE_OPTIONS=--max-old-space-size=2048 tsc --noEmit --pretty false` → exit 0。
- 构建：`vite build` 成功；`node scripts/check-bundle-mangling.mjs dist` → `checked 460 chunks, no miscompiled defaults and no lost string literals`；构建后已恢复 `src/lib/settingsSearch/generated.ts`。
- 浏览器回放结果：`docs/plugin-intelligentui-m0-e2e.json`（`ok: true`，含 actions / sent / 各项检查 / 错误日志）。
- 浏览器回放截图：`docs/plugin-intelligentui-m0-e2e.png`（两条同 surfaceId 消息分别显示 `小明/45` 与 `小红/60`，下方未知组件错误卡片、Markdown 降级和纯文本消息）。

## 遗留与 M1 缺口

- **真实 Bot 端到端**：等独立测试 Bot 身份/token 后由星协调；届时在私聊里验证普通文字、表单提交、Bot 按最新值继续回答。M0 客户端行为已就绪，不代表 Bot 提示词/发送链路已联调。
- **稳定挂载与增量更新**：`PluginMessageMount` 仍只在 `final` 阶段选择 renderer，文本/`sourceRevision` 变化时 `replaceChildren` 整块重挂；`A2UISurface.render/update()` 也重建整个 DOM，会丢焦点、未提交草稿和滚动位置。M1 需做稳定挂载、按组件 ID/版本增量合并、已提交快照与本地草稿分离。
- **跳过/新增交互组件**：当前仅 10 个组件（Column/Row/Card/Heading/Text/Badge/Button/TextField/Divider/Progress）；M1 要接 Slider、NumberField/分段选择等（选型为 Ark UI for Solid），以及数据绑定实时联动（输入时其他绑定组件即时变化；当前输入只更新 dataModel，不重绘其他节点）。
- **结构化提交与静默回传**：当前仍回传 `[A2UI:<surfaceId>] <action> <json>` 机器文本；M1/M2 需要人可读摘要或 Bot 适配器（HTTPS/SSE/WebSocket）、动作去重/版本号、提交后原卡更新。
- **混排与自由 HTML**：正文、A2UI、HTML 按阅读顺序编排的 IntelligentUI 编排插件与沙箱 HTML 渲染器未做；`message.parts` 任意位置插控件未做。
- **完整 A2UI 1.0**：仅项目自定义子集与现有旧外壳；schema 校验、catalog 协商、函数/RPC、checks、Tabs/List/Modal 等尚未实现，未知/不支持项按错误卡片或文本降级处理。


## M1 前回归修复：`inputMode` 不再触发字符串转数字

- **问题**：M0 的实现把 `inputMode: "numeric"` 当作数字字段判定条件，导致字符串邮编 `"02138"`、编号 `"007"`、分钟文本 `"10"` 被强转成 number，前导零丢失；如果用户清空数字字段也容易误写成 0。
- **修复**（`src/plugin/plugins/a2ui/surface.ts`、`catalog.ts`）：
  - 移除 `NUMERIC_INPUT_MODES` 判定；新增 `isDeclaredNumericField(spec)`，只认显式 `valueType: "number"` / `inputType: "number"`。
  - 数字字段判定 = `typeof boundValue === 'number' || isDeclaredNumericField(spec)`；`inputMode` 只保留为 `inputmode` 属性。
  - `coerceTextFieldValue` 保持「空串 → `""`、非法文本 → 原字符串、合法十进制 → number」；清空数字字段得到 `""` 而非 0。
  - catalog `TextField` 描述同步：`valueType: "string"|"number"?`，说明 `inputMode` 仅为键盘提示。
- **测试**（`src/tests/pluginIntelligentUIM0.test.tsx` 第 2 条已更新并扩充）：新增邮编 `"02138"` / 编号 `"007"` + `inputMode:"numeric"` 保持 string 且保留前导零；数字字段清空保持 `""`、之后输入仍为 number；显式 `valueType:"number"` 的初始字符串归一化、清空/小数/非法文本行为；`inputMode:"numeric"` 但绑定值为空字符串的字段保持 string。

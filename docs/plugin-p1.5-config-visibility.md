# tweb 插件化 P1.5：服务可见性分级、Profile/Bundles/Patch 配置计划与事件三域

> 仓库：`zhouyunsheng31/tweb`（fork 自 `morethanwords/tweb`，GPL-3.0）
> 分支：`plugin-kernel`
> 状态：P1.5 已于 2026-12-18 落地（服务可见性、ResolvedPluginPlan 分层配置、事件三域与守卫 API、27 条新单测）；P0/P1 既有行为保持兼容。
> 前置文档：`docs/plugin-architecture.md`、`docs/plugin-p1-services.md`
> 依据：`workspace/telegram-hack/p4-gpt-advice.md` §3、§8 等

---

## 0. 一句话结论

P1.5 在 P0/P1 的 Cordis 内核 + 9 个领域服务插件之上补齐三件插件内核能力：

1. **服务/插件可见性三级**（`internal` / `trusted` / `external`）：服务按敏感度分级，插件 manifest 声明可见性要求，宿主注册时授予实际级别；`external` 插件请求 `internal`（或 `trusted`）服务在计划阶段被拒并给出 `PluginVisibilityError` 清晰错误，运行期守卫 API 同样拒绝；
2. **Profile / Bundles / Patch 分层配置**：按 `manifest defaults → build defaults → profile → bundles → remote → local patch → session overlay → URL selection → safe mode` 合并，**安全策略最终否决**，`?plugins=0` 永远最高回退；产出带来源追踪、安全回退、循环依赖检测和结构化诊断的 `ResolvedPluginPlan`；
3. **事件三域**（`session/*` / `live/*` / `cap/*`）：与三级可见性一致（external / trusted / internal），提供 `checkEventAccess`、`host.canAccessEvent/onFor/emitFor`、`host.getPluginApi()` 守卫边界，并把 `live/before-send` waterfall 接入消息发送。

现有 9 个 `svc.*` 服务插件、`app-bridge` 兼容层、P0 渲染器/消息文本接入点和旧配置辅助函数 `resolvePluginConfig` 全部保持兼容：`pluginP15` 27 + `pluginServices` 9 + `pluginKernel` 24 + `solidMessageText` 39 + `solidMessageBody` 14 = **113/113 通过**，隔离 `tsc --noEmit` **0 error**。

---

## 1. 服务可见性分级（internal / trusted / external）

### 1.1 等级与判定规则

实现：`src/plugin/visibility.ts`；类型：`src/plugin/types.ts` 的 `ServiceVisibility`。

| 等级 | rank | 含义 | 典型服务 |
|---|---:|---|---|
| `internal` | 0 | 内核与内置核心，最高权限 | `app.rootScope`、`app.managers`、`app.events`、`app.lang`、`app.peers`、`app.stickers`、`app.notifications`、`app.calls`、`app.stories`、`app.theme`、`app.drafts`、全部 `tg.*` 别名、`pluginManager`、Cordis 内部服务 |
| `trusted` | 1 | 内置领域服务 / 经审查扩展 | 9 个领域服务：`app.storage`、`app.network`、`app.state`、`app.settings`、`app.account`、`app.users`、`app.chats`、`app.messages`、`app.files` |
| `external` | 2 | 面向所有插件的窄接口 | `messageRenderers`、`a2ui` |

判定公式（`isServiceVisibleTo(serviceVisibility, pluginVisibility)`）：

```text
rank(serviceVisibility) >= rank(pluginVisibility)
```

- `internal` 插件可见全部服务；
- `trusted` 插件可见 `trusted` + `external` 服务，不可见 `internal`；
- `external` 插件**只能**访问 `external` 服务。

未分类的服务 token 默认归为 `trusted`（保守，避免未知服务被 `external` 误访问）；敏感服务需显式归入 `internal`。宿主可用 `PluginHostOptions.serviceVisibility` / `resolvePluginPlan({serviceVisibility})` 覆盖单个 token 的级别（测试、自定义 kernel 服务）。

### 1.2 Manifest 声明 + 宿主授予（不可自我提权）

`PluginManifest` 新增可选字段：

```ts
type PluginManifest = {
  // ...原有字段
  visibility?: 'internal' | 'trusted' | 'external'; // 声明的可见性要求/信任档位
  apiVersion?: string;                              // 宿主插件 API semver 范围
  dependencies?: Record<string, string>;            // 插件 id -> semver 范围
  provides?: string[];                              // 本插件提供的服务 token（依赖图/可见性）
};
```

- 插件 manifest 的 `visibility` 声明其**要求**（默认 `trusted`，兼容旧插件/测试插件）；
- 宿主在 `registerPlugin(plugin, grant)` 时确定**授予**级别：
  - `grant` 可传字符串 `'external' | 'trusted' | 'internal'` 或 `{visibility}` / `{grantedVisibility}`；
  - 未传时使用 `PluginHostOptions.defaultPluginVisibility`，默认 `'internal'`（内置源码插件与既有调用方兼容）；
  - **外部/不可信插件加载器必须显式 `registerPlugin(plugin, 'external')`**，或把 `defaultPluginVisibility` 设为 `'external'`；
- 判定：
  - 若 manifest 要求比宿主授予更高权限（例如声明 `internal` 而宿主只授予 `external`），拒绝并生成 `PluginVisibilityError`（code `VISIBILITY_REQUIREMENT_UNSATISFIED`）：`Plugin "x" requires internal visibility but host grants external`；
  - 有效级别 `effective = stricter(declared, granted)`（更严格/更低权限的一档），因此 manifest 永远不能通过声明把自己提权；
  - 校验 `inject` 的每个服务 token（`access`）和 `provides` 的每个 token（`provide`）：不满足规则生成 `VISIBILITY_SERVICE_DENIED` / `VISIBILITY_PROVIDE_DENIED` 错误并禁用该插件（计划阶段诊断 code `visibility-denied`），运行期 `enable()` 再次校验并返回 false，`PluginInfo.error` 记录明确错误信息。

内置插件 manifest 标注：

| 插件 | manifest.visibility | provides | 说明 |
|---|---|---|---|
| `app-bridge` | `internal` | 15 个 legacy token | required，保留旧 `app.*`/`tg.*` 别名 |
| `svc.storage` … `svc.files`（9 个） | `trusted` | 对应 `app.*` token | 注入的也均为 `trusted` 服务，依赖无环 |
| `markdown` / `latex` / `a2ui` | `external` | `a2ui`（仅 a2ui） | 只用 `messageRenderers`（external）；演示最低权限原则 |

> 注意：`app-bridge` 被禁用时 legacy 服务撤销，但 `svc.*` 与渲染器不受影响；P1 依赖语义保持不变。

### 1.3 运行期守卫 API 与调试

`TwebPluginHost` 新增：

```ts
host.getServiceFor<T>(pluginId, token)          // 先做可见性校验，拒绝时抛 PluginVisibilityError；通过后等同 getService
host.getService(name, requesterId?)             // 兼容旧 getService(name)；传 requesterId 时走守卫
host.checkServiceAccessFor(pluginId, token, action?) // -> {allowed, serviceVisibility, pluginVisibility, reason?, error?}
host.getPluginApi(pluginId)                     // 窄守卫 API：getService/checkService/on/emit/checkEvent/getConfig
host.getServiceVisibility(token)                // 服务分级
host.listServiceVisibilities()                  // 全部分级（含 override）
```

独立函数（`src/plugin/visibility.ts`，由 `@/plugin` 导出）：

```ts
getServiceVisibility(token, overrides?) -> ServiceVisibility
listServiceVisibilities(overrides?)
isServiceVisibleTo(serviceVisibility, pluginVisibility)
effectivePluginVisibility(declared, granted)
checkVisibilityRequirement(pluginId, declared, granted)
checkServiceAccess({id, visibility}, token, overrides?, action?)
assertServiceAccess(...) // 不通过抛 PluginVisibilityError
PluginVisibilityError    // code: VISIBILITY_REQUIREMENT_UNSATISFIED | VISIBILITY_SERVICE_DENIED | VISIBILITY_PROVIDE_DENIED | VISIBILITY_EVENT_DENIED
```

`window.__twebPlugins` 新增 `visibility(token)`、`serviceVisibilities()`、`canAccessService(id, token)`。

示例：

```ts
import {TwebPluginHost} from '@/plugin/host';
import {PluginVisibilityError} from '@/plugin/visibility';

const host = new TwebPluginHost({getRootScope: () => rootScope, silent: true});
host.registerPlugin(myExternalPlugin, 'external'); // 声明 visibility:'external' 且只 inject:['messageRenderers'] 才能通过
await host.boot();

try {
  host.getServiceFor('my.external.plugin', 'app.managers');
} catch(error) {
  if(error instanceof PluginVisibilityError) {
    // Plugin "my.external.plugin" (visibility: external) cannot access service "app.managers"
    // (visibility: internal); requires internal visibility
    console.warn(error.code, error.message);
  }
}
```

外部插件若 `inject: ['app.messages']`（trusted）或 `['app.managers']`（internal），计划会给出 `visibility-denied` 错误诊断并在 `plan.disabled[id]` 记录原因；显式 `enable()` 会失败并设置 `PluginInfo.error`，报错文本包含插件 id、插件级别、服务 token、服务级别和所需级别，便于诊断。

---

## 2. Profile / Bundles / Patch 分层配置与 ResolvedPluginPlan

实现：`src/plugin/plan.ts`；宿主集成：`src/plugin/host.ts`；兼容层：`src/plugin/config.ts` 未破坏（`resolvePluginConfig`、`applyUrlPluginFilter` 保持旧行为，P0/P1 测试继续通过）。

### 2.1 合并顺序（低 → 高）

| 顺序 | 层 | 来源 / API | 说明 |
|---:|---|---|---|
| 1 | `manifestDefaults` | `plugin.defaultConfig` / `manifest.defaultConfig` | 每个插件兜底默认值 |
| 2 | `buildDefaults` | `options.buildDefaults`，默认 `DEFAULT_PLUGIN_CONFIG`（13 个内置插件全开） | 构建期默认 bundle |
| 3 | `profile` | `options.profile` / URL `?profile=` / `window.__TWEB_PLUGIN_CONFIG__` | 预设功能集（见 2.2） |
| 4 | `bundles` | `profile.bundles` + `options.bundles` | 命名插件组合（见 2.2） |
| 5 | `remote` | `options.remoteConfig` | 可选远程配置；由调用方注入，**不能修改 visibility/trust/permissions** |
| 6 | `localPatch` | `options.localPatch` 或 `localStorage['tweb.plugins.config']`（`includeStorage:false` 可关） | 本地持久化补丁；JSON 解析失败产生 `invalid-config` 诊断 |
| 7 | `sessionOverlay` | `options.sessionOverlay` / `options.overrides` / `options.config` / 运行时 `setPluginConfig` | 会话/测试覆盖；`host` 的 `setPluginConfig` 写入内存 overlay，不写 localStorage |
| 8 | `url` | `?plugins=...` | 选择插件：白名单、`-id`/`!id` 排除、`all,-a` 混合；`?plugins=0` 与 `?plugins=safe` 见 2.5 |
| 9 | `safeMode` | `options.safeMode`、`?plugins=safe` | 应急安全模式：禁用全部非 `required` 插件，仅保留 required（`app-bridge`） |
| 10 | `securityPolicy` | 安全策略（最终否决） | required 不可被配置关闭；可见性/信任不可被配置覆盖；`?plugins=0` 最高回退 |

硬规则：

- **安全字段不可配置**：任意层行内出现 `visibility`、`trust`、`grant`、`grantedVisibility`、`permissions` 会产生 `security-override-ignored` **error** 诊断并被剥离，不影响 manifest 声明的可见性/授予；
- **远程不能突破本地授权**：remote 层顺序低于 localPatch/sessionOverlay；remote 的能力仅限启用/禁用与普通 config；
- **`required` 插件**（如 `app-bridge`）被配置层或 safeMode 关闭时，安全策略强制重新启用，产生 `required-overridden` warning 诊断并记录 `enabledSource: 'securityPolicy'`；
- **`?plugins=0` 永远最高回退**：`kernelEnabled=false`、`enabled=[]`、全部插件（含 required）禁用并记录原因 `plugins=0 (safe fallback)`，`fallback='plugins=0'`；`bootTwebPlugins` 在 `?plugins=0` 时也会提前不加载内核；
- 合并语义（`mergeConfigWithSources`）：
  - 普通对象（plain object）递归深合并；
  - **数组整体替换**（不隐式拼接/追加）；
  - 原始值 / `null` 覆盖；`undefined` 忽略；
  - 每个叶子路径记录来源（`configSources[id]['nested.a'] = 'sessionOverlay'`）。

### 2.2 内置 Profiles 与 Bundles

`PLUGIN_PROFILES`：

| profile | 行为 |
|---|---|
| `standard`（默认） / `web`（别名） | 沿用 build defaults：全部 13 个内置插件启用 |
| `minimal` | 9 个领域服务 + `app-bridge` 启用，3 个消息渲染器插件禁用 |
| `vanilla` | 仅 required `app-bridge` 启用，兼容/原版路径 |
| `experimental` | 全部内置插件显式启用 |

`PLUGIN_BUNDLES`（可用 `options.bundles` 或 profile 的 `bundles` 组合）：

| bundle | 内容 |
|---|---|
| `core` | `app-bridge` + 9 个 `svc.*` |
| `messaging` | `svc.messages`、`svc.chats`、`svc.users`、`svc.files` |
| `media` | `svc.files` |
| `markdown` | `markdown` |
| `math` | `latex` |
| `ai-cards` | `a2ui` |
| `developer` | `latex` + `a2ui` |
| `all` | 全部 13 个内置插件 |

示例（profile + bundles + patch）：

```ts
import {resolvePluginPlan} from '@/plugin/plan';
import {BUILTIN_PLUGINS} from '@/plugin/plugins';

const plan = resolvePluginPlan({
  plugins: BUILTIN_PLUGINS,
  profile: 'minimal',              // 或 search: '?profile=minimal'
  bundles: ['math'],               // 在 minimal 上重新打开 latex
  remoteConfig: [{id: 'a2ui', enabled: false}],
  localPatch: [{id: 'markdown', enabled: true, config: {breaks: false}}],
  sessionOverlay: [{id: 'markdown', config: {priority: 75}}],
  search: ''
});

plan.enabled;       // 解析后的启用清单（按依赖拓扑 + manifest.order 排序）
plan.disabled;      // {id: 'disabled 原因'}（config:profile / safe-mode / visibility-denied: ... / dependency-cycle: ... 等）
plan.config;        // 每个插件最终配置（含 manifest defaults 与各层深合并）
plan.configSources; // 每个插件每个叶子配置键的来源层
plan.layers;        // 实际生效的层（按 CONFIG_MERGE_ORDER）
plan.diagnostics;   // 结构化诊断
plan.cycles;        // 检测到的依赖环路径（如 ['a','b','a']）
```

profile/bundle 的插件 id 若不在当前已注册插件中会产生 `unknown-plugin` warning 诊断并被忽略（便于嵌入式/子集宿主）；`buildDefaults` 里未注册的插件静默忽略（测试/嵌入只注册子集时不会产生噪音）。

### 2.3 ResolvedPluginPlan 结构

```ts
type ConfigSource =
  | 'manifestDefaults' | 'buildDefaults' | 'profile' | 'bundles'
  | 'remote' | 'localPatch' | 'sessionOverlay' | 'url' | 'safeMode' | 'securityPolicy';

interface ResolvedPluginPlan {
  kernelEnabled: boolean;        // ?plugins=0 时为 false
  safeMode: boolean;
  fallback?: 'safe-mode' | 'plugins=0';
  profile: string;
  bundles: string[];
  layers: ConfigSource[];
  enabled: string[];             // 启用清单（拓扑序）
  disabled: Record<string, string>; // id -> 禁用原因
  order: string[];               // 最终装载顺序（= enabled）
  versions: Record<string, string>;
  config: Record<string, PluginConfig>;
  configSources: Record<string, Record<string, ConfigSource>>;
  plugins: Record<string, ResolvedPluginPlanEntry>; // 每个插件的 enabled/required/visibility/inject/provides/dependencies/enabledSource/disabledReason/configSources/...
  diagnostics: PluginDiagnostic[];
  cycles: string[][];
}
```

`PluginDiagnostic`：`{code, severity: 'error'|'warning'|'info', message, pluginId?, layer?, details?}`。

诊断码：

| code | 级别 | 触发 | 结果 |
|---|---|---|---|
| `invalid-config` | error | 配置行/输入形状错误（非数组/对象、缺 id、enabled 非布尔、config 非对象、storage JSON 损坏等） | 跳过错误部分，继续解析其余配置 |
| `unknown-plugin` | warning / info | 显式层引用未注册插件（buildDefaults 静默） | 忽略该行 |
| `unknown-profile` | error | `profile` 不存在 | 跳过 profile 层，保留 build defaults |
| `unknown-bundle` | error | `bundles` 名称不存在 | 跳过该 bundle，其余继续 |
| `invalid-manifest` | error | manifest 字段非法（id/version/visibility/dependencies/provides/apiVersion/defaultConfig）或重复 id | 禁用该插件（`disabledReason: invalid-manifest: ...`） |
| `version-mismatch` | error | `apiVersion` 与宿主 `PLUGIN_API_VERSION`（当前 `1.0.0`）不符；或显式 `dependencies` 版本范围不满足 | 禁用该插件 |
| `missing-dependency` | error / warning | 显式依赖插件不存在（error）或已被禁用（warning） | 禁用依赖者（`missing-dependency:` / `dependency-disabled:`） |
| `dependency-cycle` | error | 显式依赖或 `inject`<->`provides` 形成环 | 禁用环内全部成员（`dependency-cycle: a -> b -> a`），写入 `cycles` |
| `visibility-denied` | error | manifest 要求高于宿主授予；inject 不可见服务；provides 越级提供 | 禁用该插件 |
| `required-overridden` | warning | 配置层/safeMode 试图关闭 required 插件 | 安全策略强制保持启用 |
| `safe-mode` | warning | safeMode 生效 | 禁用全部非 required 插件 |
| `plugins-disabled` | info | `?plugins=0` 生效 | 内核禁用、所有插件禁用 |
| `security-override-ignored` | error | 配置行试图覆盖 visibility/trust/grant/permissions | 剥离该字段并保留其余配置 |

版本检查自带无依赖 semver 解析（`src/plugin/semver.ts`）：`parseVersion`、`compareVersions`、`satisfiesVersionRange`（支持精确版本、`*`/`x`、`^`、`~`、`>=`/`>`/`<=`/`<`/`=`、空格/逗号 AND、`||` OR、预发布标签）、`isValidVersion`、`isValidRange`。

依赖图与装载顺序：

- 边来自 `manifest.dependencies`（插件 id → semver 范围）和 `manifest.inject` 的服务 token → 提供该 token 的插件（`manifest.provides`）；
- 用 Tarjan SCC 检测环并输出可读路径；
- 启用插件按 Kahn 拓扑排序，就绪节点按 `manifest.order` 再按 id 排序（保持 P0/P1 既有内置顺序：`app-bridge` → `svc.storage` → … → `svc.files` → `markdown` → `latex` → `a2ui`）。

### 2.4 URL 参数与安全回退

| URL | 行为 |
|---|---|
| `?plugins=0` / `off` / `false` / `no` | 最高安全回退：`kernelEnabled=false`，全部插件禁用（含 required） |
| `?plugins=safe` / `safemode` / `safe-mode` | safeMode：仅保留 required 插件（`app-bridge`） |
| `?profile=minimal` | 选择预定义 profile（options.profile 显式传入时优先于 URL） |
| `?plugins=markdown,a2ui` | 白名单（P0 语义）；required 插件由安全策略保持启用 |
| `?plugins=-svc.messages` / `!svc.messages` | 在全部启用基础上排除指定插件（P1 语义） |
| `?plugins=all,-svc.messages,-latex` | 混合：启用全部再排除 |
| `?plugins=1` / `all` / `on` / `true` | 不改变配置 |

URL 层位于 sessionOverlay 之上、safeMode 之下；safeMode 高于普通 URL 选择，`?plugins=0` 高于包括 safeMode 在内的一切层。

### 2.5 宿主 API

```ts
const host = new TwebPluginHost({
  profile: 'minimal',
  bundles: ['math'],
  remoteConfig: [...],
  localPatch: [...],
  sessionOverlay: [...],
  safeMode: false,
  search: '?plugins=1',            // 默认读取 location.search
  storage: localStorage,           // 可注入
  includeStorage: true,
  includeWindow: true,
  serviceVisibility: {'custom.token': 'internal'},
  defaultPluginVisibility: 'internal',
  hostVersion: '1.0.0'
});
```

- `host.getPlan()` / `host.getDiagnostics()` / `host.getConfig()`（返回解析后的行）；
- `host.setPluginConfig(id, patch)` 写入内存 session overlay 并重算计划；
- `window.__twebPlugins.plan()` / `.diagnostics()` 可查看实时解析结果与原因；
- 旧 `PluginHostOptions.config` 映射到 `sessionOverlay`（兼容测试/嵌入）；旧 `resolvePluginConfig` 仍保留原 4 层 API 不变。

---

## 3. 事件三域（与可见性分级一致）

实现：`src/plugin/domains.ts`；类型声明：`src/plugin/events.ts`。

| 域 | 前缀 | 默认可见性 | 语义 | 典型事件 |
|---|---|---|---|---|
| `session` | `session/*` | `external` | 持久事实，全部档位可订阅/发送 | `session/plugin-loaded`、`session/plugin-unloaded`、`session/plugin-error`、`session/a2ui-action` |
| `live` | `live/*` | `trusted` | 实时拦截/策略（emit/waterfall/bail） | `live/before-send`（waterfall）、`live/render-message`（waterfall，预留）、`live/permission-check`（bail，预留）、`live/message-action` |
| `cap` | `cap/*` | `internal` | 能力调用，仅 internal 插件 | `cap/service-call`、`cap/storage`、`cap/network` |

旧 `tweb/*` 事件保留并映射到三域（供守卫 API 使用）：

| 旧事件 | 域 | 可见性 | canonical |
|---|---|---|---|
| `tweb/plugin-loaded` / `plugin-unloaded` / `plugin-error` | session | external | `session/plugin-*` |
| `tweb/a2ui-action` | session | external | `session/a2ui-action` |
| `tweb/message-action` | live | trusted | `live/message-action` |

宿主生命周期现在同时发旧 `tweb/*` 与 `session/*` 事件；A2UI 动作同时发 `tweb/a2ui-action` 与 `session/a2ui-action`；`createMessageActions().sendText` 同时发 `tweb/message-action` 与 `live/message-action`。未知/无前缀事件保守归为 `internal`，可通过 `PluginHostOptions.eventVisibility` 或 `getEventDomainInfo(name, overrides)` 覆盖。

### 3.1 守卫 API

```ts
getEventDomain(name) / getEventDomainInfo(name, overrides?)
getEventVisibility(name, overrides?)
isEventVisibleTo(name, pluginVisibility, overrides?)
checkEventAccess({id, visibility}, event, action?, overrides?) // -> EventAccessResult；拒绝时含 PluginVisibilityError
listEventDomains()

host.canAccessEvent(pluginId, event, action?) // 'on' | 'emit'
host.onFor(pluginId, event, listener)          // 拒绝抛 PluginVisibilityError；通过返回 disposer
host.emitFor(pluginId, event, ...args)         // 拒绝抛 PluginVisibilityError
host.getPluginApi(pluginId).on/emit/checkEvent // 窄守卫 API
```

拒绝错误（`VISIBILITY_EVENT_DENIED`）示例：

```text
Plugin "ext.demo" (visibility: external) cannot on event "live/before-send"
(visibility: trusted, domain: live); requires trusted visibility
```

因此 `external` 插件可订阅 `session/*` 与 `tweb/a2ui-action`，但不能监听/发送 `live/*` 或 `cap/*`；`trusted` 可用 `live/*` 不能碰 `cap/*`；`internal` 全部可用。

### 3.2 `live/before-send` waterfall

`host.createMessageActions(input).sendText(text, meta)` 现在会先运行 `live/before-send` waterfall：

```ts
host.onFor('trusted.plugin', 'live/before-send', (payload, next) => {
  const base = next();                            // 进入下一个监听器/原 payload
  if(payload.text === 'blocked') return null;     // 返回 null 取消发送
  return {...base, text: `[trusted] ${base.text}`}; // 改写 payload
});
```

- 无监听器时原样返回，P0/P1 行为不变；
- `return null` 否决发送：`sendText` 返回 false，不发 `tweb/message-action`/不调用 `app.messages.sendText`；
- 监听器抛错时记录 warn 并继续用原 payload（故障隔离）；
- 安全边界：只有 `trusted`/`internal` 插件能通过守卫 API 注册该监听器，`external` 插件被拒。

---

## 4. 代码位置

| 路径 | 说明 |
|---|---|
| `src/plugin/types.ts` | `ServiceVisibility`；manifest 新增 `visibility`/`apiVersion`/`dependencies`/`provides`；`PluginInfo` 新增可见性/禁用原因；`PluginHostOptions` 新增 profile/bundles/remote/localPatch/sessionOverlay/buildDefaults/safeMode/search/storage/serviceVisibility/eventVisibility/defaultPluginVisibility/hostVersion |
| `src/plugin/visibility.ts` | 三级分级、判定矩阵、`PluginVisibilityError`、`checkServiceAccess`/`assertServiceAccess`/`checkVisibilityRequirement` 等 |
| `src/plugin/semver.ts` | 无依赖 semver 解析与范围判定 |
| `src/plugin/plan.ts` | `resolvePluginPlan`、`ResolvedPluginPlan`、`PLUGIN_PROFILES`、`PLUGIN_BUNDLES`、层合并与来源追踪、诊断、循环检测、拓扑排序、`parseConfigInput`、`mergeConfigWithSources`、`formatPlanDiagnostics`、`planToConfigRows` |
| `src/plugin/domains.ts` | 事件三域、旧事件映射、`getEventDomainInfo`/`getEventVisibility`/`isEventVisibleTo`/`checkEventAccess`/`listEventDomains` |
| `src/plugin/events.ts` | 新增 canonical 事件与 payload 类型声明 |
| `src/plugin/host.ts` | 用 `ResolvedPluginPlan` 驱动 boot；注册时授予/校验可见性；`getServiceFor`/`getPlan`/`getDiagnostics`/`getPluginApi`/`canAccessEvent`/`onFor`/`emitFor`；`live/before-send` 接入 `createMessageActions`；调试 API 扩展；生命周期同时发 `session/*` |
| `src/plugin/boot.ts` | 不再预解析旧配置，交给宿主 plan（支持 profile/bundles/safeMode/URL profile） |
| `src/plugin/services/defs/*.ts` | 9 个 Service Definition 新增 `visibility: 'trusted'`；`AppServiceDefinition` 增加 `visibility` |
| `src/plugin/plugins/services/*.ts`、`plugins/markdown|latex|a2ui`、`services/appBridge.ts` | 内置插件标注 `visibility` 与 `provides` |
| `src/plugin/plugins/a2ui/index.ts` | 额外发 `session/a2ui-action`（保留 `tweb/a2ui-action`） |
| `src/plugin/index.ts` | 导出 `visibility`/`domains`/`plan`/`semver` |
| `src/tests/pluginP15.test.tsx` | P1.5 新增 27 条测试 |
| `docs/plugin-p1.5-config-visibility.md` | 本文档 |

---

## 5. 验证结果（2026-12-18）

命令（Node 24 在 `/root/.pots/node/bin`）：

```bash
export PATH=/root/.pots/node/bin:$PATH
pnpm exec vitest run src/tests/pluginP15.test.tsx src/tests/pluginServices.test.tsx \
  src/tests/pluginKernel.test.tsx src/tests/solidMessageText.test.tsx src/tests/solidMessageBody.test.tsx
```

结果：

- `pluginP15.test.tsx`：**27/27 通过**（覆盖：
  - 服务分级分类/矩阵/错误信息/requirement/grant/provide 校验；
  - 宿主 external 插件注入 internal/trusted 被拒、运行期 enable 失败错误、`getServiceFor`/`getPluginApi` 守卫、内置插件兼容；
  - manifest 自我提权被拒、external 插件越级 provide 被拒；
  - 9 层配置合并优先级、深合并/数组整体替换语义、叶子级 configSources 溯源；
  - 内置 profile/bundles、未知 profile/bundle 诊断；
  - 安全字段覆盖被剥离+报错、无效配置/未知插件/malformed storage JSON 诊断；
  - required 插件策略、safeMode、`?plugins=0` 最高回退、`?plugins=safe`、`?profile=`、URL include/exclude；
  - invalid manifest/重复 id、apiVersion/依赖版本不满足、依赖禁用传播、显式/自环/服务注入环检测、拓扑排序；
  - semver 辅助函数；
  - 事件三域映射/旧事件映射/可见性矩阵/守卫 API/生命周期 canonical 事件/`live/before-send` 改写与否决；
  - 旧 `resolvePluginConfig` 兼容与默认配置来源。）
- `pluginServices.test.tsx`：**9/9 通过**
- `pluginKernel.test.tsx`：**24/24 通过**
- `solidMessageText.test.tsx` + `solidMessageBody.test.tsx`：**53/53 通过**
- 合计 **113/113 通过**。
- 改动文件隔离 `tsc --noEmit`：**0 error**（TS 7.0.2 native preview；临时 tsconfig 包含 `src/plugin/**`、`src/tests/pluginP15.test.tsx`，对动态 import 的 `@lib/langPack`、`@helpers/math/loadTemml` 使用临时类型 stub；临时文件已在提交前删除，不进入仓库）。
- 未跑全量 `vite build` / 全量 `tsc`：本机内存约 4 GB，全量 tsc 过慢/OOM；全量构建留待 CI。
- `oxlint` 本机预览版 panic（与 P1 记录相同），未作为门禁。

---

## 6. 已知边界与后续（P2 / P4a）

1. **可见性守卫是内核级访问控制，不是 JS 沙箱**：P1.5 的拒绝发生在计划解析、`enable()` 校验、`inject` 声明和宿主守卫 API（`getServiceFor`/`getPluginApi`/`onFor`/`emitFor`）层；同一 Realm 内恶意代码直接操作全局对象/原始 Cordis Context 的隔离要靠 P4a 的 Worker + QuickJS 沙箱，SDK 只暴露 broker 窄接口。这与 `p4-gpt-advice.md` 的「把 Cordis inject 当安全隔离是误区」一致。
2. **`live/before-send` 已接入消息发送**；`live/render-message`、`live/permission-check`、`cap/*` 事件类型与守卫规则已声明，具体接入消息渲染链/权限流程留待 P2。
3. **未持久化「上次成功启动配置」自动回退**：P1.5 提供 `safeMode` / `?plugins=safe` / `?plugins=0` 安全回退入口与 `ResolvedPluginPlan.fallback`，启动失败计数与 last-known-good 回滚留待后续。
4. **远程配置层当前是注入式**（`options.remoteConfig`），不做网络抓取/签名；未来接远程配置时需复用同一层顺序与安全字段剥离策略，并保持「远程不能突破本地授权」。
5. **Profile/Bundles 为静态导出表**（`PLUGIN_PROFILES`/`PLUGIN_BUNDLES`），后续可扩展为配置文件/插件包；当前对象可在测试中临时扩展。
6. **内置插件只有一个 `ui` 方向绑定**：渲染器插件为 `external`，只使用 `messageRenderers`；未来外部 UI slot/capability 插件继续按 external 级暴露窄接口。
7. **兼容性**：既有 `PluginHostOptions.config`、`resolvePluginConfig`、`applyUrlPluginFilter`、`DEFAULT_PLUGIN_CONFIG`、9 个 `svc.*` 插件、`app-bridge` legacy 别名和 P0 `?plugins=0` 不加载内核的行为保持不变。

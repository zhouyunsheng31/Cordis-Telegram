# Cordis-Telegram P4b：持久化、外部 UI 权限映射、包完整性与静态签名索引

> 仓库：`zhouyunsheng31/Cordis-Telegram`（原 `zhouyunsheng31/tweb`，fork 自 `morethanwords/tweb`，GPL-3.0）
> 分支：`plugin-kernel`
> 状态：P4b 已于 2026-12-19 落地（外部插件包 + KV 持久化、P3b UI slot 窄权限映射、SHA-256 + Ed25519 包校验与静态签名索引解析/安装/更新/防降级/重新授权/回滚/撤回、真实生产构建与 Chromium E2E、CI 工作流；13 个测试文件 201/201 通过，全量 `tsc --noEmit` 0 error，`vite build` 成功）
> 前置文档：`docs/plugin-architecture.md`、`docs/plugin-p1-services.md`、`docs/plugin-p1.5-config-visibility.md`、`docs/plugin-p2a-ui-slots.md`、`docs/plugin-p2b-external-runtime.md`、`docs/plugin-p3a-domains.md`、`docs/plugin-p3b-ui-panels-plugin-center.md`
> 依据：`workspace/telegram-hack/p4-gpt-advice.md`（P4b 静态分发/签名/不上后端市场）

---

## 0. 一句话结论

P4b 在 P2b 外部 QuickJS 沙箱运行时与 P3b 插件中心之上补齐生态与可验证性：

1. **持久化**：外部插件本地/索引安装包（manifest + source + host 安装记录/授权）与插件私有 KV 持久化到 **IndexedDB**（不可用时自动降级 **localStorage**），启动时自动恢复、配额重新检查、按插件隔离；卸载清理；原有 `tweb.plugins.config` 配置 patch 持久化保持兼容。
2. **外部 UI slot 权限映射**：P3b 新增的 7 个 UI slot（`settings.subtab` / `settings.section` / `emoticons.tabs` / `chat.topbar.tools` / `sidebar.menu` / `profile.actions` / `popup.closeButton`）按**窄能力**开放给外部声明式插件（默认拒绝、每次调用/重载重检、撤销即失效、只允许声明式 schema，host 组件仍仅限 `composer.toolbar.extra`）。
3. **包完整性与静态签名索引**：沿用 SHA-256 完整性校验；实现 WebCrypto **Ed25519 分离签名**验证；定义静态 JSON 索引格式，支持本地/URL 注入；实现安装、更新、防降级/同版本内容冲突、新增权限重新授权、失败原子回退、上一安全版本回滚、索引撤回同步；无后端服务。
4. **真实构建 + 浏览器 E2E**：全量 `tsc --noEmit` 0 error，`vite build` 成功；修复生产 worker 中 QuickJS 循环 chunk 导致 worker 入口在同一 Worker 内二次求值的问题；`scripts/plugin-e2e.mjs` 用真实 Chromium 驱动构建产物完成启动、插件列表/启停、`?plugins=-ui.bubble.time`、`?plugins=0`、插件中心 UI、外部 word-count 安装/授权/执行、真实 IndexedDB 刷新后恢复包与 KV、静态签名索引 URL 安装与 P3b slot 门控，并保存结果与截图。
5. **CI**：`.github/workflows/plugin-ci.yml` 分步执行 `scss-types`、全量 `tsc`、13 个插件相关 vitest 文件、生产 `vite build` 与 bundle 检查。

---

## 1. 持久化（P4b）

### 1.1 存储层（`src/plugin/runtime/external/persistence.ts`）

| 实现 | 用途 |
|---|---|
| `IndexedDBExternalPersistence` | 浏览器主后端；数据库 `tweb-external-plugins`（version 1），object stores：`packages`（keyPath `pluginId`，保存 manifest/source/授权/验证记录）、`kv`（keyPath `id = pluginId\0key`，逐条写）、`meta`（回滚快照、静态索引 sequence 等 host 元数据） |
| `LocalStorageExternalPersistence` | IndexedDB 不可用/被阻止时的降级后端；单 key `tweb.external-plugins.store` 存同构 `{version:1, packages, kv, meta}` JSON |
| `AutoExternalPersistence` | 启动时探测 IndexedDB；打开/读写失败自动降级 localStorage，不阻塞启动 |
| `MemoryExternalPersistence` | 测试/嵌入用内存实现 |

`createDefaultExternalPersistence()` 在浏览器启动入口 `src/plugin/boot.ts` 默认注入；`TwebPluginHost` 直接构造（测试/嵌入）时默认关闭持久化，传 `externalRuntime.persistence` 即启用（或 `false` 关闭）。

### 1.2 保存内容与恢复语义

`PersistedExternalPlugin`（与 `ExternalPluginInstallRecord` 对齐并包含重装所需的全部数据）：

```ts
{
  schemaVersion: 1,
  pluginId, manifest, source,
  origin, integrity?, signature?,
  installedAt, packageHash?, packageSha256?, verification?,
  declaredPermissions, optionalPermissions, grantedPermissions
}
```

- **安装即持久化**：`ExternalPluginRuntime.installPackage` 成功注册后写入 package 记录；`replacePackage`（索引更新）成功后才覆盖，失败保留旧记录；`grant`/`revoke` 后同步更新记录中的 `grantedPermissions`。
- **卸载即清理**：`uninstall` 删除 package 记录与插件 KV（含持久化 KV）；回滚快照由索引管理器清理。
- **启动恢复**：`TwebPluginHost.boot()` 依次加载内置插件 → 可选的 `options.externalPlugins` → `externalRuntime.restorePersisted()` → `initializeStaticIndex()`。恢复流程：
  1. 先读取持久化 KV，按插件分组 `ExternalKVStore.hydratePlugin()`；**配额在加载时重新检查**（超出当前 `kvQuota`、非 JSON 值、重复 key 等跳过并记录日志，不破坏其余数据）。
  2. 按 `installedAt` 顺序恢复 package：重新走 `normalizeExternalPackage`/manifest 校验/权限校验，注册 Host Adapter 并按当前 `ResolvedPluginPlan` 启用（若被 URL/profile/patch 禁用则注册但不激活）；保留原 `verification`/`origin`/`packageSha256`/时间戳与授权集合。
  3. 损坏/不再合法的记录跳过并自愈删除其持久化 package 与 KV；已被 `options.externalPlugins` 注册的同 id 记录跳过。
- **KV 写入**：`ExternalKVStore` 通过 change listener 把 `set/delete/clear` 投递到 runtime 的串行持久化队列；宿主 `storage.set/delete` RPC 在返回前会 `flushPersistence()`，`dispose()` 先 flush 再断开 listener 并只清内存，**不会清掉持久化数据**。
- **隔离**：KV key 按 `pluginId` 命名空间隔离；持久化结构与内存上限/配额检查完全共用 `ExternalKVStore`（未绕过配额）。
- **配置兼容**：插件启停/配置 patch 仍走 `tweb.plugins.config` localStorage（`writePluginConfigPatch` / `ResolvedPluginPlan`），P4b 未改变格式。

### 1.3 测试覆盖（`src/tests/pluginP4b.test.tsx`）

- 真实 `IndexedDBExternalPersistence`（`fake-indexeddb` 新实例）安装→写 KV→销毁 host→新 host 恢复包/授权/KV→再次写入→卸载清理→再次启动不再恢复；
- `LocalStorageExternalPersistence` 往返 + `AutoExternalPersistence` 在 IndexedDB 失败时自动降级；
- 损坏 package 记录跳过并删除、超配额持久化 KV 条目恢复时跳过但合法条目保留。

---

## 2. 外部插件 UI 权限映射（P3b slots）

### 2.1 窄能力表（`src/plugin/sdk/external/permissions.ts` / `types.ts`）

P3b 新增 slot 均映射到独立的低风险 `ui.slot:*` 能力（封闭目录，`grantRequired: true`）：

| UI slot | 所需 capability | 说明 |
|---|---|---|
| `settings.subtab` / `settings.section` | `ui.slot:settings` | 沿用已有设置/sidebar slot 能力 |
| `emoticons.tabs` | `ui.slot:emoticons`（新增） | 表情/贴纸选择器标签 |
| `chat.topbar.tools` | `ui.slot:topbar`（新增） | 聊天顶栏操作按钮 |
| `sidebar.menu` | `ui.slot:sidebar`（新增） | 左侧栏工具菜单条目 |
| `profile.actions` | `ui.slot:profile`（新增） | 右侧资料面板头部操作 |
| `popup.closeButton` | `ui.slot:popup`（新增） | 弹窗关闭/返回按钮 |
| 原有 `composer.toolbar*` / `settings.page` / `sidebar.section*` / 7 个 P2a 气泡元数据 slot（`bubble.time` / `bubble.edited` / `bubble.views` / `bubble.status` / `bubble.replies` / `bubble.parts` / `bubble.after`） / `theme.tokens` | 不变 | 保持兼容；P5.1–P5.5 新增的 `bubble.*` 与其他新 slot 不开放（`requiredPermissionForUISlot === null`），见 `docs/plugin-p5-external-sdk.md` |

### 2.2 权限模型与校验

- **默认拒绝**：安装时 `grantedPermissions: []`；`HostAdapter.registerUIContributions` 对每条贡献检查 `requiredPermissionForUISlot(slot)` → `broker.has(capability)`，未授权 contribution 不注册（宿主原 UI 直接回落）；`toDebugInfo().uiContributions` 标出 `granted:false`。
- **逐次/重载重检**：`runtime.grant/revoke` 更新 Broker 后 `resyncPlugin` 重载适配器；撤销某能力后重载时不再注册对应贡献，且若发生在途调用中由 Broker epoch 使结果失效（沿用 P2b 机制）。P4b 测试逐能力验证仅对应 slot 出现/消失。
- **声明式边界**：外部 manifest 的 `contributes.ui` 必须是声明式 schema，不能含 `render`/回调；host 节点仍只允许 `composer.toolbar.extra` 且仅 `externalCommandButton`；P3b slot 上的 host 节点（如 `settingsSubtabRow`/`popupCloseButton`）在 manifest 校验与 HostAdapter 二次校验均拒绝；keyed slot 必须提供 `key`。
- **schema 校验**：静态 manifest 与动态结果均走 `validateDeclarativeSchema`（allowlist 标签/属性、禁 `style`/`on*`/HTML/脚本、深度/节点/字符串/字节上限），非法 schema 安装时拒绝或运行时回落。

### 2.3 测试覆盖

`pluginP4b.test.tsx`：7 个 slot 映射断言、manifest 合法贡献通过、缺 key / 缺声明权限 / host 组件 / 非法 schema 拒绝；运行时默认零贡献 → 仅授 `ui.slot:settings` 只出现设置类贡献 → 逐项授予其余能力出现对应贡献并渲染声明式节点 → 撤销单个/全部能力后对应贡献立即消失。

---

## 3. 包完整性、Ed25519 签名与静态签名索引

### 3.1 完整性（SHA-256）

- 本地/持久化包沿用 `computePackageHash(manifest, source)`（SHA-256 hex）；`ExternalPluginPackage.integrity.sha256` 不匹配 → `E_VERIFICATION_FAILED`。
- 静态索引包额外校验**精确包资源字节**的 SHA-256（`entry.sha256`，64 hex）与包大小（可选 `sizeBytes`），代码/清单/所有执行资源都在包 JSON 字节内被覆盖。

### 3.2 Ed25519 分离签名（`src/plugin/ecosystem/signature.ts`）

- WebCrypto `crypto.subtle` Ed25519（无可用实现时 fail-closed，返回 `E_VERIFICATION_FAILED`）。
- 签名对象：**包资源响应字节**（静态托管的 `{manifest, source}` JSON 文本 UTF-8 字节）；`entry.signature` 为 detached Ed25519 签名（base64 或 hex，64 字节）。
- 可信公钥由宿主注入 `trustedPublisherKeys`（`keyId → CryptoKey / JWK / raw 32B base64/hex / SPKI PEM/der`），**不信任索引或包内自报的公钥**；`publisherKeyId` 未在宿主信任表中 → 拒绝。
- 默认 `requireSignature: true`：缺少签名或签名验证失败均拒绝；可显式 `requireSignature: false` 允许未签名条目（记录 `verification.status: 'unverified'`，用于个人/私有索引），已验证条目记录 `verified` + `verifier: 'static-index:ed25519:<keyId>'`。

### 3.3 静态索引格式（`src/plugin/ecosystem/staticIndex.ts`）

纯静态 JSON（任何静态 HTTPS/本地托管，无后端）：

```json
{
  "schemaVersion": 1,
  "indexId": "example-static",
  "updatedAt": "2026-12-19T00:00:00Z",
  "sequence": 3,
  "plugins": [
    {
      "id": "org.example.word-count",
      "version": "1.1.0",
      "apiVersion": "^1.0.0",
      "url": "./packages/word-count-1.1.0.json",
      "sha256": "<64 hex over exact package JSON bytes>",
      "publisherKeyId": "example-01",
      "signature": "<base64 Ed25519 over exact package JSON bytes>",
      "sizeBytes": 1234,
      "permissions": ["commands.register", "ui.render:message", "ui.slot:toolbar", "message.read:selected", "settings.read"],
      "revoked": false,
      "revokedReason": "...",
      "publishedAt": "2026-12-19T00:00:00Z"
    }
  ],
  "revoked": [
    {"id": "org.example.old", "version": "1.0.0", "reason": "security advisory"}
  ]
}
```

校验规则（`E_INDEX_INVALID` / `E_PERMISSION_FORBIDDEN`）：

- 严格字段白名单；`schemaVersion` 必须为 1；索引 ≤ 1 MiB、条目 ≤ 512、撤回 ≤ 1024；
- `id` 插件 id 格式、`version` 合法 semver、`(id,version)` 唯一、`apiVersion` 合法范围；
- `sha256` 64 hex；`url` 只允许相对路径或 http(s)（拒绝 `javascript:`/`data:`/`//`）；`signature` 长度/字符限制；`permissions` 只能是目录内合法能力且不得为禁止能力（若提供，安装时还需与包 `manifest.permissions` 一致）；
- `sequence` 可选单调递增：持久化上次 sequence（meta `external-index-state`），加载更旧 sequence 抛 `E_INDEX_ROLLBACK`；
- 包内 manifest 的 `id`/`version`/`apiVersion` 必须与索引条目一致；包必须在运行时 `maxPackageBytes`（默认 1 MiB）内。

包资源文件即 `{manifest, source}` JSON；索引的 `url` 相对路径基于索引 URL（`new URL(url, indexUrl)`）解析。

### 3.4 安装 / 更新 / 回滚 / 撤回（`src/plugin/ecosystem/pluginIndexManager.ts`）

- **配置注入**：`ExternalStaticIndexOptions`（host `externalRuntime.staticIndex`，或页面 `window.__TWEB_PLUGIN_STATIC_INDEX__`，或调试 API `__twebPlugins.external.index.*`）：
  `index`（内联 JSON 字符串/对象）、`indexUrl`（宿主侧 `fetch` 静态加载）、`trustedPublisherKeys`、`requireSignature`、`baseUrl`、`fetch`（测试/嵌入可替换）、`maxPackageBytes`、`autoInstall`（加载后按名额安装，默认零授权）。
- **安装**：`installFromIndex(pluginId, {version?, permissions?})`：解析条目（未指定版本时选最高非撤回版本）→ 拒绝撤回条目 `E_PLUGIN_REVOKED` → 拉取/限长/校验 SHA-256/验签 → 解析并校验 manifest → 通过 `runtime.installPackage(..., grantedPermissions: 显式列表默认 [])` 安装；记录 `origin: {kind:'static-index', url, indexEntryId}`、`verification`、`packageSha256`。
- **更新与防降级**：
  - 已安装版本更高时拒绝旧版本：`E_VERSION_DOWNGRADE`；
  - 同版本：字节哈希一致返回 `upToDate:true`（无操作）；内容不同返回 `E_VERSION_CONFLICT`；
  - 更高版本：`runtime.replacePackage()` 先完成全部校验/验签再移除旧适配器、保留 KV、注册并激活新包；若新包注册/激活失败（如顶层抛错），**原子恢复旧包**并抛错，持久化与回滚快照不被污染。
- **新增权限重新授权**：更新时 `addedPermissions = 新声明集合 - 旧声明集合`；携带旧授权中仍被新清单声明者（`previous.granted ∩ new.declared`）；**新增权限绝不自动授予**；未显式确认前 `requiresReauthorization: true`、新权限对应贡献/调用保持拒绝；用户显式 `runtime.grant()`（或安装参数显式列出）后才生效。
- **回滚**：每次成功更新把旧版本完整 `PersistedExternalPlugin` 快照写入持久化 meta `external-index-rollback`（按插件 id 保留上一安全版本）；`rollback(pluginId)` 校验快照完整性、检查当前索引是否已撤回该版本（撤回则拒绝），通过 `replacePackage` 恢复旧版本与旧授权（保留 KV），随后清除快照；无快照返回 `E_NO_ROLLBACK`。快照随持久化跨重启保留。
- **撤回**：索引条目 `revoked:true` 或顶层 `revoked[]`（按 id，可选 version；省略 version 表示该插件全部版本）阻止安装并阻止回滚到该版本；`syncFromIndex()` 卸载已安装的匹配版本（记日志/返回动作列表），同时清理其回滚快照。
- **调试 API**：`__twebPlugins.external.index.{load, loadUrl, configure, status, list, verify, install, update, rollback, sync, uninstall, rollbackSnapshot}`；`__twebPlugins.external.persistence().{enabled, flush, export(pluginId)}`。

### 3.5 测试覆盖

`pluginP4b.test.tsx`：Ed25519 验证（正确/篡改/错误 key/非法签名/hex 签名/JWK 公钥）；索引格式合法/非法样例（字段/版本/sha/URL/权限/重复/撤回）、sequence 防回滚；签名/哈希/信任 key/未签名/撤回/清单不匹配/权限元数据不匹配/404 包等拒绝；同版本同内容 upToDate/不同内容冲突；更新防降级、新增权限重新授权与贡献门控、KV 保留、失败更新原子恢复、跨重启 snapshot 回滚与二次回滚 `E_NO_ROLLBACK`；顶层/A 条目撤回 `syncFromIndex` 仅卸载匹配插件并阻止重装；URL 配置 + `autoInstall` 零授权安装。

---

## 4. 生产构建修复与真实浏览器 E2E

### 4.1 生产 worker 构建修复（真实 E2E 发现）

首次生产构建后，真实 Chromium 中外部插件启动报 `E_ENGINE_CRASHED: worker error`：

1. `workerTransport.ts` 原先先 `const url = new URL('./worker.ts', import.meta.url)` 再传 `new Worker(url, ...)`，Vite 未识别为 worker 入口，把 `.ts` 文件内联成 data URL；
2. 改为字面量 `new Worker(new URL('./worker.ts', import.meta.url), {type:'module'})` 后 worker 正常打包，但 `quickjsEngine.ts` 通过 `newQuickJSWASMModuleFromVariant` 动态 import QuickJS 的 FFI/Emscripten chunk，生成 `module-ES6...js` 反向 import 回 worker 入口 chunk 的循环；应用 `setWorkerProxy` 会给 worker URL 追加 `?plugins=all` 查询串，导致动态 chunk 以无查询串 URL 再次求值 worker 入口（同一 Worker 全局内初始化两次协议 endpoint，第二次无 init → `worker engine was not initialized`）；
3. 修复：`quickjsEngine.ts` 改为**静态导入** `QuickJSWASMModule`、`{QuickJSFFI}`、`QuickJSModuleLoader`（`@telegram/widget-sandbox-quickjs/ffi`、`/emscripten-module`）并自行构造 QuickJS 模块（保留 wasm memory 上限/浏览器 locateFile/jsdom data URL/Node binary 逻辑），worker bundle 不再有循环动态 chunk；真实浏览器 Worker + QuickJS wasm 运行正常（`transport: 'worker'`）。

### 4.2 构建与类型检查

- 全量 `./node_modules/.bin/tsc --noEmit --pretty false`（TS 7.0.2 native preview，先 `node scss-types.js`）：**0 error**。
- `NODE_OPTIONS=--max-old-space-size=2048 ./node_modules/.bin/vite build`：**成功**（本机 3.8 GB 内存 + 临时 2 GB swap，约 1–1.5 分钟；产物 `dist/` 含 `boot-*.js`、`worker-*.js`、`emscripten-module-*.wasm` 等）。
- 注：本机 sparse checkout 需包含 `src`、`examples`、`e2e`、`scripts`、`docs`、`patches`（仅本地 checkout 配置，不影响提交）。

### 4.3 真实浏览器 E2E（`scripts/plugin-e2e.mjs`）

命令：

```bash
node scripts/plugin-e2e.mjs
# 可选：CHROMIUM_PATH=... PLAYWRIGHT_CORE_PATH=... E2E_DIST_DIR=dist
```

脚本启动本地静态服务器（`dist/` + 虚拟 `/__e2e__/` 包与签名索引资源），用 `playwright-core` 启动 `/root/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome` 无头 Chromium，执行并断言：

| 检查 | 结果（2026-12-19） |
|---|---|
| 页面加载/启动 | 标题 Telegram Web；`window.__twebPlugins` v0.2.0；**49/49** 内置插件 enabled+active；内核 enabled；rendererIds `a2ui/latex/markdown`；20 个 UI slot；持久化已启用；0 page errors / 0 console errors |
| 插件启停持久化 | `host.setPluginEnabled('ui.composer.toolbar.ai', false)` 更新 plan 并写 `tweb.plugins.config`；刷新后仍禁用；重新启用成功 |
| 外部 word-count | 安装后默认零授权；`runCommand` 返回 `E_PERMISSION_DENIED`；显式授予 5 项权限后命令成功，声明式卡片文本 `字数统计字符 11 · 不含空白 10 · 词 2 · 行 1选中：hello world`；toolbar 贡献 1；packageHash 记录；截图 `docs/plugin-p4b-e2e-word-count.png` |
| 持久化刷新恢复（真实 IndexedDB） | 安装 word-count + `org.e2e.kv` 并写 KV `persist-real-idb` 后真实 `page.reload()`：两个外部插件 active、授权恢复、`wordCount` 可执行、KV 读取 `"persist-real-idb"` |
| 静态签名索引（URL 注入） | `external.index.configure` 信任 key + `loadUrl('/__e2e__/index.json')`；状态 loaded/sequence 1/entryCount 1；安装前 `installed:false` 安装后 `installed:true`；安装 `grantedPermissions:[]`、`requiresReauthorization:true`、`verification.status:'verified'`、`origin.kind:'static-index'`；未授权命令 `E_PERMISSION_DENIED`；授权后命令输出 `signed-ok`，`settings.subtab` 声明式贡献渲染为 `E2E Subtab` |
| 插件中心 UI | `__twebPlugins.openPluginCenter()` 打开遮罩；plan 摘要 `52/52 enabled · 3 external`；49 内置行 + 3 外部行（word-count/kv/signed）；有安装输入与关闭按钮；点击关闭移除遮罩；截图 `docs/plugin-p4b-e2e-plugin-center.png` |
| URL 配置 | 新 context 打开 `?plugins=-ui.bubble.time`：该插件 `enabled:false`、plan `disabledReason: config:url`、贡献数为 0；其余 48/49 启用（`ui.bubble.views` 仍启用） |
| 安全模式 | `?plugins=0`：不加载内核，`window.__twebPlugins` 为 undefined |

结果与截图（已入库）：

- `docs/plugin-p4b-e2e-results.json`（完整 JSON 结果）
- `docs/plugin-p4b-e2e-word-count.png`
- `docs/plugin-p4b-e2e-plugin-center.png`

---

## 5. 测试与 CI

### 5.1 测试汇总（2026-12-19）

```bash
./node_modules/.bin/vitest run \
  src/tests/pluginP4b.test.tsx \
  src/tests/pluginP3b.test.tsx src/tests/pluginP3a.test.tsx \
  src/tests/pluginKernel.test.tsx src/tests/pluginServices.test.tsx src/tests/pluginP15.test.tsx \
  src/tests/pluginUI.test.tsx src/tests/pluginUIToolbar.test.ts \
  src/tests/pluginExternalSdk.test.ts src/tests/pluginExternalRuntime.test.tsx \
  src/tests/solidMessageText.test.tsx src/tests/solidMessageBody.test.tsx \
  src/tests/bubbleImportedForward.test.ts
```

结果：**13 个测试文件 / 201 条全部通过**（新增 `pluginP4b` **11/11**；既有 12 个文件 **190/190** 回归通过）。

全量 `tsc --noEmit`：**0 error**（TS 7.0.2 native preview；需先 `node scss-types.js`）。

### 5.2 CI 工作流（`.github/workflows/plugin-ci.yml`）

`ubuntu-latest` + Node 24 + pnpm 11.16.0，`NODE_OPTIONS=--max-old-space-size=4096`，步骤：

1. `pnpm install --frozen-lockfile`
2. `node scss-types.js`
3. `pnpm exec tsc --noEmit --pretty false`
4. 上述 13 个插件相关 vitest 测试文件
5. `pnpm exec vite build`
6. `node scripts/check-bundle-mangling.mjs dist`

---

## 6. 安全模型与遗留

**安全性质**

- 外部插件代码仍只在 QuickJS（优先专用 Worker）中运行；宿主 globals/服务/session/网络/消息发送/历史/联系人仍不可达（P2b 既有边界不放松）。
- 静态索引只由宿主按配置的 URL/JSON 注入；信任根是宿主配置的 `trustedPublisherKeys`，索引/包无法自报信任；签名/哈希失败、未知 key、未签名（默认）、撤回、降级、同版本冲突、新增权限未确认全部 fail-closed。
- 静态索引与包只在宿主侧解析/校验/安装，不向沙箱暴露；安装后持久化 pin 版本、哈希、来源与验证记录，启动不重新远程拉取代码。
- 新 P3b slot 的能力按 surface 拆分；外部贡献仍为纯声明式 schema，禁止 host 组件/回调/HTML/CSS/JS；撤销权限后重载注销贡献并使在途调用失效。

**已知边界/遗留**

1. **签名算法**：当前仅 Ed25519 + SHA-256（WebCrypto；无 `crypto.subtle` 的环境不可用，fail-closed）；未支持密钥轮换元数据/证书链/密钥过期。
2. **索引本身不签名**：仅包条目签名；索引文件若被篡改只能拒绝/无法安装，不能借此安装未签名内容；后续可加索引签名或 TUF 式元数据。
3. **无市场/审核/自动更新/遥测**：仍不做后端、评分、自动更新调度、开发者账号；`syncFromIndex` 只做撤回卸载，不自动升级已安装插件（更新需显式 `installFromIndex`）；rollback 仅保留一级上一安全版本。
4. **包格式**：静态包为单文件 JSON `{manifest, source}`（无 zip/多资源）；`entry` 仍为相对路径元数据；不解析 npm 依赖。
5. **本地包不签名**：本地导入包保持 `verification.status: 'unverified'`（与 P4a 一致），只有静态索引条目走签验；插件中心本地 JSON 安装仍默认零授权，但持久化后刷新会恢复（不再是 P3b 的仅内存会话）。
6. **持久化信任边界**：IndexedDB/localStorage 属宿主同源存储；持久化恢复不再重新向远端校验，但会重新校验 manifest/权限/完整性哈希；若同源脚本可篡改 IndexedDB 则超出浏览器同源安全模型。IndexedDB 不可用时降级 localStorage 受 5 MB 总配额限制（单包 source ≤ 256 KiB 默认）。
7. **KV 持久化写放大**：每次 `storage.set/delete` 逐条写 IndexedDB（串行队列）；极端频繁写可有性能开销，后续可按批/事务合并。
8. **回滚快照与撤回**：回滚前检查当前索引是否已撤回目标版本；若索引未加载则无法知道撤回（文档建议加载索引后再回滚）；回滚快照未单独再验签（来自宿主自身验证过的持久化记录 + 完整性哈希复核）。
9. **Worker 降级**：无 Worker 环境仍可用 inline QuickJS（测试/降级）；真实浏览器主路径已通过 E2E 验证专用 Worker。
10. **E2E 覆盖范围**：未登录界面下通过调试 API 验证外部命令/贡献/插件中心；未在已登录聊天界面里点击真实工具栏按钮/输入框（对应 UI 桥接已有 P2b/P3b jsdom 测试与 P4b 单元测试覆盖）。
11. **新 slot 外部宿主组件**：为安全起见，P3b 的 host 组件（设置行、顶栏按钮、弹窗关闭等）仍不向第三方包开放；外部包只能贡献声明式元素（文字/按钮/有限标签）。后续若开放需独立评审并扩展 host 组件白名单/属性校验。
12. **CI 未跑真实浏览器 E2E**：E2E 需 Chromium/Playwright 环境，本地脚本与结果已入库；CI 目前只跑类型检查/单测/构建/bundle 检查（可按需增加 Playwright 安装步骤）。

---

## 7. 代码位置

| 路径 | 说明 |
|---|---|
| `src/plugin/runtime/external/persistence.ts` | IndexedDB / localStorage / Auto / Memory 持久化实现与类型 |
| `src/plugin/runtime/external/kv.ts` | KV 变更 listener、持久化 hydrate、配额重检（按插件隔离） |
| `src/plugin/runtime/external/runtime.ts` | 安装/替换/卸载持久化、启动恢复、静态索引初始化、debug API（persistence/index） |
| `src/plugin/runtime/external/workerTransport.ts` | 字面量 `new Worker(new URL('./worker.ts', import.meta.url))` 生产 worker 打包修复 |
| `src/plugin/runtime/external/quickjsEngine.ts` | 静态导入 QuickJS FFI/Emscripten 模块，消除 worker 循环 chunk |
| `src/plugin/runtime/external/hostAdapter.ts` | 新 slot 声明式贡献门控/校验；storage 写后 flush 持久化 |
| `src/plugin/sdk/external/permissions.ts` / `types.ts` / `manifest.ts` | 新增 5 个窄 `ui.slot:*` 能力、slot 映射、keyed slot 校验、错误码/选项类型 |
| `src/plugin/ecosystem/signature.ts` | WebCrypto Ed25519 验签（base64/hex/JWK/PEM/raw/SPKI）与 SHA-256 字节哈希 |
| `src/plugin/ecosystem/staticIndex.ts` | 静态索引严格解析/校验、URL 解析、撤回判定 |
| `src/plugin/ecosystem/pluginIndexManager.ts` | 索引加载（JSON/URL）、安装/更新/防降级/重新授权/原子失败/回滚/撤回同步 |
| `src/plugin/ecosystem/index.ts` | ecosystem 导出 |
| `src/plugin/host.ts` / `boot.ts` / `index.ts` / `runtime/external/index.ts` | boot 恢复与索引初始化、默认持久化注入、window 索引配置、导出 |
| `src/tests/pluginP4b.test.tsx` | 11 条 P4b 持久化/UI 权限/签名索引/更新回滚撤回测试 |
| `scripts/plugin-e2e.mjs` | 真实 Chromium E2E 脚本（本地静态服务器 + 截图 + JSON 结果） |
| `docs/plugin-p4b-e2e-results.json`、`docs/plugin-p4b-e2e-*.png` | E2E 结果与截图 |
| `.github/workflows/plugin-ci.yml` | GitHub Actions 插件 CI |
| `docs/plugin-p4b-ecosystem.md` | 本文档 |


> P5.5 更新：新 slot 权限审计表与安全回归见 `docs/plugin-p5-external-sdk.md`；`requiredPermissionForUISlot` 已收窄为精确 legacy 白名单，P5 新 slot 全部 `null`。

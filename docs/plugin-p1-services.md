# tweb 插件化 P1：领域服务缝（Service Definition / Provider / Consumer）

> 仓库：`zhouyunsheng31/tweb`（fork 自 `morethanwords/tweb`，GPL-3.0）
> 分支：`plugin-kernel`
> 状态：P1 的「核心领域服务抽取」部分已落地（2026-12-18）；P1 蓝图中的 UI slots、事件三域、lint/CI 规则顺延 P2（见 `docs/plugin-architecture.md` §5）。
> 上游 P0 文档：`docs/plugin-architecture.md`
> P1.5 后续：服务可见性分级、Profile/Bundles/Patch 分层配置与事件三域见 `docs/plugin-p1.5-config-visibility.md`（2026-12-18）

---

## 0. 一句话结论

P0 的「大而全」`app-bridge` 已拆成 **9 个可独立启停的领域服务插件**（`svc.storage` / `svc.network` / `svc.state` / `svc.settings` / `svc.account` / `svc.users` / `svc.chats` / `svc.messages` / `svc.files`），每个服务都走 DSH 式三角色：

- **Service Definition**：`src/plugin/services/defs/*.ts`，纯 TS 接口 + token 常量 + 代表性方法声明，零运行时 manager/UI 依赖；
- **Provider**：`src/plugin/plugins/services/*.ts`，用 Cordis `inject` 声明依赖、`ctx.provide(token, lazyProxy)` 暴露现有 `rootScope` / `appManagers` 的懒代理；
- **Consumer**：通过 `inject: ['app.messages', ...]` / `ctx.get(token)` 消费，不直接 import 旧 manager。

旧 `app-bridge` 退为**兼容适配层**：保留 `app.rootScope`、`app.managers`、`app.events`、`app.lang`、`app.peers` 等未迁移别名与全部 `tg.*` 别名；`createAppServices()` 仍返回 P0 的完整 24 个 `app.*` / `tg.*` 服务工厂结果。旧 tweb 代码一行未改，正常启动仍直接走 `rootScope` / `appManagers`。

---

## 1. 服务定义与 Provider 清单

| 领域 | Token（Cordis 服务名） | Definition 接口（`src/plugin/services/defs/`） | Provider 插件（`src/plugin/plugins/services/`） | inject 依赖 | 背后对象 / 代表性方法 |
|---|---|---|---|---|---|
| 存储 | `app.storage` | `StorageService` / `StorageApi`（`storage.ts`） | `svc.storage` | — | `localStorage` / `sessionStorage`：`get/set/remove/getJSON/setJSON`、`local`/`session`、`isAvailable` |
| 网络 | `app.network` | `NetworkService`（`network.ts`） | `svc.network` | `app.storage` | `rootScope.getConnectionStatus` + `managers.apiManager`：`getConnectionStatus/isOnline/invokeApi/getTransportType/getManager/isAvailable` |
| 状态 | `app.state` | `StateService`（`state.ts`） | `svc.state` | `app.storage` | `appStateManager`：`getState/setByKey/pushToState/updateLocalState/getManager/isAvailable` |
| 设置 | `app.settings` | `SettingsService`（`settings.ts`） | `svc.settings` | `app.state`, `app.storage` | `appStateManager` + 便捷视图：`getAll/getSettings/getState/setByKey/getManager/isAvailable` |
| 账号/认证 | `app.account` | `AccountService`（`account.ts`） | `svc.account` | `app.state`, `app.storage` | `rootScope.getMyId/getPremium` + `appAccountManager`：`getAccountTTL/setAccountTTL/getAuthorizations/resetAuthorization/getManager/isAvailable` |
| 用户 | `app.users` | `UsersService`（`users.ts`） | `svc.users` | `app.network`, `app.storage` | `appUsersManager`：`getUser/getUsers/getSelf/resolveUsername/resolvePhone/getUserStatus/isBot/addContact/isAvailable` |
| 聊天 | `app.chats` | `ChatsService`（`chats.ts`） | `svc.chats` | `app.users`, `app.storage` | `appChatsManager`：`getChat/getChats/getInputPeer/hasChat/isChannel/isMegagroup/isForum/isBroadcast/joinChannel/leaveChannel/editTitle/isAvailable` |
| 消息 | `app.messages` | `MessagesService`（`messages.ts`） | `svc.messages` | `app.network`, `app.storage` | `appMessagesManager`：`sendText/sendFile/getHistory/getMessageByPeer/editMessage/deleteMessages/forwardMessages/readHistory/isAvailable` |
| 文件 | `app.files` | `FilesService`（`files.ts`） | `svc.files` | `app.network`, `app.storage` | `apiFileManager` + `appDocsManager`：`download/downloadMedia/downloadMediaURL/upload/getDownload/getUpload/cancelDownload/isDownloading/getDoc/saveDoc/isAvailable` |

每个 DOMAIN 文件里通过 `declare module 'cordis' { interface Context { 'app.xxx': XxxService } }` 做类型增强，`ctx.get('app.xxx')` / `inject: ['app.xxx']` 在 TypeScript 下带类型。

> 所有方法签名保持宽松（`any` / 通用 options），因为底层 manager 经 `getProxiedManagers()` 以异步 Proxy 暴露、实体类型随 Telegram layer 变化；服务接口优先锁住能力边界与命名，类型细化留给各 provider 的后续迭代。

---

## 2. 依赖图与分层

```
core (Cordis host / config / events / messageRenderers / pluginManager)
  ▲
  │ 仅通过 Cordis inject / provide / 事件
services (defs.* 纯类型 + svc.* provider 懒代理)
  ▲
  │ 仅通过服务名 / 事件
consumers (renderer / UI / 其它插件)
```

服务依赖图（无环，测试中断言）：

```
svc.storage ── app.storage
   ├── svc.network ── app.network
   │      ├── svc.messages ── app.messages        (inject: app.network, app.storage)
   │      ├── svc.files     ── app.files          (inject: app.network, app.storage)
   │      └── svc.users     ── app.users          (inject: app.network, app.storage)
   │             └── svc.chats ── app.chats       (inject: app.users, app.storage)
   └── svc.state ── app.state                     (inject: app.storage)
          ├── svc.settings ── app.settings         (inject: app.state, app.storage)
          └── svc.account  ── app.account          (inject: app.state, app.storage)
```

Provider 内部不再 import 任何 UI 或其它 manager 实现文件；`services/domainServices.ts` 是 9 个默认 provider 的工厂集合（纯函数，可单独测试），provider 插件只是 manifest + `ctx.provide`。

`app-bridge`（required，仍不可被配置关闭）保留的旧别名：

| 分类 | Token |
|---|---|
| root/managers 转发 | `app.rootScope`, `app.managers`, `tg.rootScope`, `tg.managers` |
| 事件/语言 | `app.events`, `app.lang`, `tg.events`, `tg.lang` |
| 其它 manager 懒代理 | `app.peers`, `app.stickers`, `app.notifications`, `app.calls`, `app.stories`, `app.theme`, `app.drafts` |

`createAppServices(getRootScope)` 仍返回 P0 的完整 24 项（15 legacy + 9 领域），供旧测试/外部调用方使用；`applyAppBridge` 只 provide legacy 15 项，避免与 `svc.*` 重复注册 token。

---

## 3. 可启停与配置

所有服务插件默认启用，并写入 `DEFAULT_PLUGIN_CONFIG`（按依赖顺序）：

```ts
{id: 'svc.storage', enabled: true}, {id: 'svc.network', ...}, {id: 'svc.state', ...},
{id: 'svc.settings', ...}, {id: 'svc.account', ...}, {id: 'svc.users', ...},
{id: 'svc.chats', ...}, {id: 'svc.messages', ...}, {id: 'svc.files', ...}
```

启停方式：

1. 配置树行：`new TwebPluginHost({config: [{id: 'svc.messages', enabled: false}]})`；
2. `window.__TWEB_PLUGIN_CONFIG__` / `localStorage['tweb.plugins.config']` / `__twebPlugins.setConfig('svc.messages', …)`；
3. URL：
   - 白名单（P0 语义）：`?plugins=markdown,a2ui`（只启用列出的插件；`app-bridge` required 仍启用）；
   - 排除单个服务（P1 新增）：`?plugins=-svc.messages` 或 `?plugins=!svc.messages`；
   - 混合：`?plugins=all,-svc.messages,-latex`；
4. 运行时：`__twebPlugins.disable('svc.messages')` / `.enable(...)` / `.reload(...)` / `.toggle(...)`。

依赖语义（Cordis `inject`）：

- 关闭 `svc.messages`：`app.messages` 撤销，`inject: ['app.messages']` 的消费者进入 `PENDING`（fiber 状态 0），effect 等副作用已清理；重新启用后自动恢复；
- 关闭 `svc.network`：`svc.messages` / `svc.files` / `svc.users` 因缺 `app.network` 进入 `PENDING`；`svc.chats` 经 `app.users` 级联 `PENDING`；`svc.storage` / `svc.state` / `svc.settings` / `svc.account` 不受影响；
- 关闭 `svc.storage`：除 `svc.storage` 自身外全部领域服务 `PENDING`（都直接或间接依赖 `app.storage`）；`app-bridge` 与 Markdown/LaTeX/A2UI 渲染器保持 active；
- 服务插件进入 `PENDING` 时 `__twebPlugins.inspect(id)` 的 `missing` 会列出缺失的注入服务名；
- 替换 Provider：先禁用默认 `svc.messages`，再注册并启用一个 `ctx.provide('app.messages', customImpl)` 插件，消费者会自动切到新 provider（测试覆盖）。

不影响旧 tweb：真实 app 的 `rootScope` / `appManagers` 路径完全不变；`?plugins=0` 仍不加载内核；关闭任一 `svc.*` 也不会触发旧代码报错。

---

## 4. 代码位置

| 路径 | 说明 |
|---|---|
| `src/plugin/services/defs/common.ts` | `MaybePromise` 等公共类型 |
| `src/plugin/services/defs/` | 9 个服务定义（token + interface + `declare module 'cordis'` + definition 元数据） |
| `src/plugin/services/defs/index.ts` | 汇总 `APP_SERVICE_DEFINITIONS` / `APP_SERVICE_TOKENS` / `APP_SERVICE_PLUGIN_IDS` / `AppServiceMap` |
| `src/plugin/services/serviceUtils.ts` | 懒代理工厂：`createManagerFacade`、`createForwardProxy`、storage/events/lang facade、错误隔离 |
| `src/plugin/services/domainServices.ts` | 9 个默认 provider 工厂 + `createDomainServices()` |
| `src/plugin/services/appBridge.ts` | 兼容层：`app-bridge`（required）+ `createAppServices()` 完整 P0 工厂 |
| `src/plugin/plugins/services/*.ts` | 9 个独立 provider 插件 + 汇总 `SERVICE_PLUGINS` |
| `src/plugin/plugins/index.ts` | `BUILTIN_PLUGINS` = `app-bridge` + 9 个 `svc.*` + `markdown/latex/a2ui` |
| `src/plugin/config.ts` | 默认配置行 + `?plugins=-id` / `!id` 排除语法（保留 P0 白名单语义） |
| `src/plugin/host.ts` | 向所有 `app-service` 插件注入 `getRootScope`；pending 时计算 `missing`；`listServices` 只列实际可用服务 |
| `src/plugin/index.ts` | 导出服务定义/工厂/插件清单 |
| `src/tests/pluginServices.test.tsx` | P1 新增 9 个测试（定义/单插件/懒代理/依赖 pending/启停恢复/兼容/URL/provider 替换） |

---

## 5. 验证结果（2026-12-18）

命令（本机 `pnpm` 通过 corepack 提供；也可直接 `./node_modules/.bin/vitest`）：

```bash
pnpm exec vitest run src/tests/pluginServices.test.tsx
pnpm exec vitest run src/tests/pluginKernel.test.tsx src/tests/solidMessageText.test.tsx src/tests/solidMessageBody.test.tsx
```

结果：

- `pluginServices.test.tsx`：**9/9 通过**
- `pluginKernel.test.tsx`：**24/24 通过**（P0 原 24 条保留；仅同步两处内置插件 id 列表与把卸载断言目标改为 `svc.messages`，并补充 `app-bridge` 仍负责 legacy 别名的断言）
- `solidMessageText.test.tsx` + `solidMessageBody.test.tsx`：**53/53 通过**
- 合计 **86/86 通过**。
- 改动文件隔离 `tsc --noEmit`：**0 error**（TS 7.0.2；临时 tsconfig 包含 `src/plugin/**`、P1/P0 插件测试，对 `@lib/langPack` 与 UI 组件模块用类型 stub 隔离重型依赖图；测试后临时文件已删除）。
- 未跑全量 `vite build` / 全量 `tsc`：与 P0 相同，本环境缺 API 凭据且 TS 7 native preview 全量检查过慢，留待 CI。
- `oxlint` 在本机预览版 panic（`tokio-rt-worker` 分配器错误，与本次改动无关），未作为门禁。

---

## 6. 下一步（P2 衔接）

- 将 `app.messages` 内部继续细分为蓝图中的 `svc.messages.ids/drafts/reactions/polls/...`（各自独立 token + provider inject 到 `app.messages`）；
- `rootScope` 事件桥三域化：`session/*`、`live/*`、`cap/*`，新增 `live/before-send`、`live/render-message` waterfall；
- UI slots（`ui.slots.sidebarLeft/Right`、`composer.toolbar`、`settings.section`、`popup.provider`）与设置页插件面板；
- 用 oxlint 自定义规则禁止新代码在 `services` 中 import `src/components` / 在 UI 中直接 import `rootScope`/`appManagers`，并把依赖图 SCC 检查接入 CI；
- 插件配置升级为 profile/bundle/patch 文件（`cordis.yml` 风格）与深合并。

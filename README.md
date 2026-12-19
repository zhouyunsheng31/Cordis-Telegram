> **Cordis-Telegram（插件化 Telegram）**：本项目是基于 Telegram Web K（tweb）的插件化 fork（原 `zhouyunsheng31/tweb`），在 `plugin-kernel` 分支推进 Cordis 4 插件内核与外部插件运行时。

## Telegram Web K
Based on Webogram, patched and improved. Available for everyone here: https://web.telegram.org/k/

### 插件化内核（P0 / P1 / P1.5 / P2a / P2b / P3a / P3b / P4b / P5.1 / P5.2 / P5.3 / P5.4 / P5.5）

Cordis-Telegram（插件化 Telegram）在 `plugin-kernel` 分支引入 Cordis 4 插件内核，按 DSH 式「一切皆插件」把 tweb 逐步拆分为细粒度插件（蓝图约 300 个）。当前阶段：

- **P0**：Cordis 4 宿主 / 配置树 / 事件 / 可逆 effect / `messageRenderers` 扩展点；`app-bridge` 旧全局服务桥；Markdown / LaTeX / A2UI 三个消息渲染插件（`?plugins=0` 完全回退原版路径）。
- **P1（服务缝）**：9 个领域服务定义与独立 Provider 插件（`svc.storage` / `svc.network` / `svc.state` / `svc.settings` / `svc.account` / `svc.users` / `svc.chats` / `svc.messages` / `svc.files`，token 保持 `app.*` 命名）；插件间用 Cordis `inject` 声明依赖，可单独禁用/重载；`app-bridge` 保留 legacy 别名与 `createAppServices()` 完整兼容工厂。
- **P1.5**：服务/插件可见性三级（`internal` / `trusted` / `external`）、Profile/Bundles/Patch 分层配置与 `ResolvedPluginPlan` 安全回退、事件三域与守卫 API。
- **P2a**：UI slot 协议/注册表/权限/Solid 绑定 + 12 个可启停内置 UI 插件；安全声明式 UI schema 与 `session/ui-action`。
- **P2b（外部插件最小运行时 P4a MVP）**：外部插件以 `external` Host Adapter 插件接入同一装配系统，代码运行在 QuickJS（优先专用 Worker）沙箱；Capability Broker 默认拒绝、按资源/操作/范围授权并逐次重检；外部 SDK v0 只支持命令、声明式 UI/消息渲染、私有限额 KV、settings 与少量事件；拒绝 DOM/网络/消息发送/历史/session/账号/插件互调；超时、OOM、崩溃、越权均销毁实例并回落原组件。示例见 `examples/external-plugins/word-count`（选中文字→字数统计卡片）与 `message-card`（命中消息→声明式卡片，动作只派发事件），加载方式与安全边界见文档。
- **P3a（业务领域服务插件）**：9 个真实领域服务插件（`svc.media` / `svc.stickers` / `svc.search` / `svc.stories` / `svc.calls` / `svc.notifications` / `svc.drafts` / `svc.filters` / `svc.contacts`），缓存/去重/并发/节流/状态机/持久化/失败降级，`ui.settings.domains` 状态行。
- **P3b（UI 面板插件化 + 插件中心）**：7 个新 UI slot（`settings.subtab`/`settings.section`/`emoticons.tabs`/`chat.topbar.tools`/`sidebar.menu`/`profile.actions`/`popup.closeButton`）+ 14 个内置可启停 UI 插件；插件中心面板（状态/`ResolvedPluginPlan` 诊断/来源/启停持久化/重载/权限显式授予撤销/本地包安装卸载）。
- **P4b（生态与可验证性）**：外部插件包（manifest+source）与私有 KV 持久化到 IndexedDB（降级 localStorage）并在重启恢复、配额重检、按插件隔离；P3b slot 按窄能力开放给外部声明式插件（默认拒绝/撤销失效/违规 schema 拒绝）；SHA-256 + WebCrypto Ed25519 验签与静态签名索引（本地/URL 注入、安装/更新/防降级/同版本冲突/新增权限重新授权/失败原子恢复/上一安全版本回滚/撤回同步）；修复生产 worker 打包并在真实 Chromium E2E 验证（`scripts/plugin-e2e.mjs`，结果/截图在 `docs/`）；CI 工作流 `.github/workflows/plugin-ci.yml`。
- **P5.1（细粒度领域服务 + UI 部件，active 104 插件）**：按 P5「完成插件化」总计划（`docs/plugin-p5-plan.md`）继续细拆——28 个 trusted 领域服务插件（`svc.docs`/`svc.photos`/`svc.web-files`/`svc.downloads`/`svc.uploads`/`svc.chat-rights`/`svc.communities`/`svc.message-utils`/`svc.reactions`/`svc.polls`/`svc.rich-message`/`svc.translation`/`svc.privacy`/`svc.gifts`/`svc.bots`/`svc.inline-bots`/`svc.attach-menu`/`svc.news`/`svc.payments`/`svc.text-utils`/`svc.emoji-text`/`svc.theme-utils`/`svc.shortcuts`/`svc.settings-search`/`svc.peers`/`svc.dialogs`/`svc.users-util`/`svc.search-index`，复用真实 helpers + 缓存/队列/持久化/降级，`fine-domains` bundle）+ 7 个新 UI slot（`dialog.badges`/`sidebar.header.actions`/`sidebar.newChatButton`/`settings.versionButton`/`profile.closeButton`/`popup.title`/`composer.actionButtons`）与 27 个 external 声明式 UI 部件插件（会话列表徽标、侧栏头部操作、输入栏侧边按钮、设置页设备行/版本按钮、资料关闭按钮、弹窗标题、顶栏返回/通话），扩展 `chat.topbar.tools`/`settings.page`；默认全开与原界面一致、禁用/出错回落原实现、`show:false` 可隐藏；新增 `pluginP5a`/`pluginP5aUI` 19 条测试（插件相关 15 文件 220/220 通过），全量 `tsc --noEmit` 0 error、`vite build` 成功。
- **P5.2（消息渲染管线全覆盖，active 128 插件 / 49 UI slot）**：把消息气泡/内容渲染管线拆成 20 个 external 声明式 UI 部件插件（`ui.bubble.reply/forward/media/sticker/roundVideo/poll/botKeyboard/dice/geo/webpage/service/reactions/gift/richMessage/avatar/sender/scheduledBadge/comments/pinnedBadge`、`ui.date.separator`）+ 2 个通用 slot（`message.parts`/`message.shell`）+ 4 个消息渲染器插件（`renderer.code-highlight` / `renderer.instant-view` / `renderer.quote` / `renderer.placeholder`），扩展 `MessageRenderContext`（entities/media/attachments/peer/richMessage 等只读字段）；真实接入 `bubbles.ts`/`messageRender.ts`/`solidMessageBody.tsx`，默认全开与原版 DOM 一致、禁用/出错回落原实现、`show:false` 隐藏、自定义声明式贡献替代；新增 `renderers` bundle 与 `scripts/plugin-coverage.mjs` + `docs/plugin-p5-coverage.json`（机器可统计覆盖）；新增 `pluginP5b` 30 + `pluginP5bRenderers` 12 = 42 条测试（插件相关 17 文件 262/262 通过），全量 `tsc --noEmit` 0 error、`vite build` + bundle check 通过、真实 Chromium E2E（128 内置插件/49 slot/URL 过滤）0 error。
- **P5.3（剩余 UI 大区域插件化，active 197 插件 / 55 UI slot）**：6 个新 keyed UI slot（`sidebar.tab`/`popup.body`/`composer.attachMenu`/`mediaViewer.toolbar`/`emoticons.tabContent`/`chat.contextMenu.item`）+ 69 个 external 声明式 UI 区域插件——19 个设置/侧栏子页、13 个弹窗主体（forward/pickUser/chooseGift/chooseStory/linkQrCode/payment/stars/sendGift/giftPremium/stickers/createPoll/reportAd/storyViewers）、13 个输入栏附件菜单项、8 个媒体查看器工具栏按钮、3 个表情/贴纸/GIF 面板内容容器、13 个消息上下文菜单操作项；真实接入 `scaffoldSolidJSTab.tsx`/`popups/indexTsx.tsx`/`chat/input.ts`/`mediaViewer/base.ts`/`emoticonsDropdown/index.ts`/`chat/contextMenu.ts`，默认全开委托原实现、禁用/出错回落原 UI、`show:false` 隐藏；新增 `pluginP5c` 6 + `pluginP5cUI` 3 = 9 条测试（插件相关 19 文件 271/271 通过），全量 `tsc --noEmit` 0 error、`vite build` + bundle check 通过、`plugin-coverage.mjs --strict` 通过（54 行）、真实 Chromium E2E 通过（197 active/55 slots/P5c URL 过滤/0 page error）。
- **P5.4（剩余 UI 区域插件化，active 269 插件 / 73 UI slot）**：18 个新 keyed UI slot（`mediaEditor.tabs`/`mediaEditor.topbar`/`pdfViewer.toolbar`/`stories.viewer.action`/`call.control`/`groupCall.control`/`wallet.menu`/`wallet.section`/`mediaPeek.kind`/`passcodeLock.action`/`memberTag.field`/`folderTags.tag`/`chatTips.card`/`forumTab.menu`/`news.action`/`premium.section`/`profile.field`/`richMessageInput.topbar`）+ 72 个 external 声明式 UI 插件（媒体编辑器标签 5/顶栏 4、PDF 查看器 4、故事查看器菜单 6、通话控件 6、群通话控件 4、钱包菜单 5/区块 3、媒体按住预览类型 4、锁屏操作 2、成员标签 2、文件夹标签 2、聊天提示卡片 3、论坛/社群菜单 4、新闻入口/菜单 5、Premium 区块 2、资料页字段 3、富消息顶栏 3、既有 `popup.body` 新增 5 个弹窗主体）；真实接入 `mediaEditor`/`pdfViewer`/`stories/viewer.tsx`/`call`/`groupCall`/`wallet/screens/main.tsx`/`mediaPeek`/`passcodeLockScreen`/`memberTagEditor`/`dialogFolderTags`/`chatTips`/`forumTab`/`news`/`premium`/`peerProfile`/`richMessageInput` 与 5 个弹窗文件，辅助桥 `p5dIntegrations.ts` + `P5dSlotHost.tsx`，默认全开委托原实现、禁用/出错回落原 UI、`show:false` 隐藏、新 slot 不向外部包开放权限；新增 `pluginP5d` 9 + `pluginP5dUI` 2 = 11 条测试（插件相关 21 文件 282/282 通过），全量 `tsc --noEmit` 0 error、`vite build` + bundle check 通过、`plugin-coverage.mjs --strict` 通过（73 行）、真实 Chromium E2E 通过（269 active/73 slots/P5d URL 过滤/0 page/console error）。详见 `docs/plugin-p5d-ui-remaining.md`。
- **Intelligent UI M0/M1（A2UI 智能回复客户端）**：M0 完成旧 10 组件 A2UI 回放与数值类型修复（`docs/plugin-intelligentui-m0.md`）；M1 完成稳定挂载/草稿隔离、`@ark-ui/solid@5.40.3` 按需接入（Slider/NumberField/SegmentedControl 动态子路径 chunk）、BudgetSummary/Table/动态 List、实时数据绑定与本地 `pricePerUnit` 派生、宿主复制与结构化提交去重；旧 `loom.basic.v1` 兼容保留。验证：插件相关 26 文件 **320/320**、全量 `tsc` 0 error、`vite build` + bundle check 通过（Ark/Intelligent 动态 chunk 合计 125,383 B / gzip 41,495 B）；真实 Chromium M1 E2E 因服务器资源限制未完成（已如实记录，未伪造证据），详见 `docs/plugin-intelligentui-m1.md`。
- **Intelligent UI M1-H / M2 客户端**：M1-H 完成混排外层（markdown/html/a2ui 块）、自由 HTML 沙箱（`sandbox="allow-scripts"` + 无 `unsafe-eval` CSP + token/来源校验 + 提交确认层 + 仅 @a2uibot fromId `9089737807` 自动运行）与 `@expr`/`visible`/`Repeat` 通用 A2UI 能力（`docs/plugin-intelligentui-m1h.md`、fixture `docs/plugin-intelligentui-m1h-trig-example.json`、Chromium 证据 `docs/plugin-intelligentui-m1h-e2e.*`）；M2 客户端实现 `envelope.adapter`（baseUrl/cap/actions/sse）、source 长块同源拉取与 sha256/bytes/mime 校验缓存、12 字段 `POST /v1/actions`（动作 messageId 仅取快照根级 `botMessageId`，缺失重试一次后阻止提交）、ack/错误/重试/幂等、`dataModels` 覆盖层与本地草稿冲突保留、SSE `updateDataModel`/`updateBlocks`/`resync`/Last-Event-ID 重连与 iframe/surface 复用，无 adapter 时完全保留旧行为；详细契约对照、字段、测试与遗留见 `docs/plugin-intelligentui-m2-client.md`，wire fixtures `docs/plugin-intelligentui-m2-mixed-example.json` / `docs/plugin-intelligentui-m2-inline-example.json`。
- **P5.5（总验收与收口，active 300 插件 / 78 UI slot）**：内置插件由 269 增至 **300**（`app-bridge` 1 + 领域服务 62 + 消息渲染器 7 + UI slot 插件 230）；新增 7 个内核缺口服务（`svc.langpack`/`svc.themes`/`svc.storage-indexeddb`/`svc.storage-cache`/`svc.storage-runtime`/`svc.worker-port`/`svc.telemetry`）与 9 个剩余领域服务（`svc.stories-viewer`/`svc.stories-albums`/`svc.stories-stealth`/`svc.group-calls`/`svc.rtmp`/`svc.premium`/`svc.stars-balance`/`svc.profiles`/`svc.boosts`），新增 5 个 keyed slot（`rtmp.action`/`wallet.header.button`/`foldersTabs.tab`/`stories.album.menu`/`chat.pinned.action`）与 15 个 UI 插件；**全蓝图覆盖表 300 行**（kernel 16 + domain 114 + UI 170；implemented 176 / merged 117 / dropped 7，`scripts/plugin-coverage.mjs --strict` 0 warning）；业务残留扫描 `docs/plugin-p5-shell-scan.md`（如实记录 `src/plugin` 外 59 万行宿主/业务代码与 345 处直接 `rootScope` import 差距）；外部 SDK/安全 `docs/plugin-p5-external-sdk.md`（78 slots 审计：仅 20 legacy/P3b 开放，P5 新 slot 58 个全部 `requiredPermissionForUISlot === null`，修复 `bubble.*` 过宽匹配，新增 `pluginP5eSecurity` 4 条回归）；最终性能报告 `docs/plugin-perf-report.md`；插件相关 24 个测试文件 **310/310** 通过、全量 `tsc --noEmit` 0 error、`vite build` + bundle check 通过（460 chunks）、真实 Chromium E2E 通过（300 active / 78 slots / 5 个 P5.5 slot / URL 禁用 / 0 page/console error）；CI 已更新。上线（Vercel 重新部署）由主 agent 执行。

文档：`docs/plugin-architecture.md`（总蓝图与阶段状态）、`docs/plugin-p1-services.md`（P1 服务定义、依赖图、配置与验证记录）、`docs/plugin-p1.5-config-visibility.md`、`docs/plugin-p2a-ui-slots.md`、`docs/plugin-p2b-external-runtime.md`（P2b 外部运行时架构、manifest/SDK、权限模型、限额、示例、安全边界与验证结果）、`docs/plugin-p3a-domains.md`、`docs/plugin-p3b-ui-panels-plugin-center.md`、`docs/plugin-p4b-ecosystem.md`（P4b 持久化/UI 权限/静态索引/构建与 E2E 结果）、`docs/plugin-p5-plan.md`（P5 总计划/验收/剩余清单）、`docs/plugin-p5a-finer-plugins.md`（P5.1 交付清单与验证）、`docs/plugin-p5b-message-render.md`（P5.2 消息渲染管线全覆盖）、`docs/plugin-p5c-ui-areas.md`（P5.3 剩余 UI 大区域插件化）、`docs/plugin-p5d-ui-remaining.md`（P5.4 剩余 UI 区域插件化）、`docs/plugin-p5-coverage.md` + `docs/plugin-p5-coverage.json` + `scripts/plugin-coverage.mjs`（全蓝图 300 行覆盖统计与门禁）、`docs/plugin-p5-external-sdk.md`（External SDK v1、示例与 78 slot 权限审计/安全验收）、`docs/plugin-p5-shell-scan.md` + `docs/plugin-p5-shell-scan.json`（最小启动壳/业务残留与直接引用扫描）、`docs/plugin-perf-report.md`（最终构建/部署产物/运行时性能报告）、`docs/plugin-intelligentui-m0.md`（A2UI M0 客户端回放与 `inputMode` 回归修复）、`docs/plugin-intelligentui-m1.md`（Intelligent UI M1 客户端：稳定挂载、Ark UI、数据绑定与验收）、`docs/plugin-intelligentui-m1h.md`（M1-H 混排/HTML 沙箱/@expr/visible/Repeat）、`docs/plugin-intelligentui-m2-client.md`（M2 客户端：adapter/source/actions/SSE/契约对照）、`docs/plugin-intelligentui-m3-fixture-fix.md`（M3 trig fixture 几何/暗色/布局修复与隐藏技术标签）。

测试：
```bash
pnpm exec vitest run src/tests/pluginP5b.test.tsx src/tests/pluginP5bRenderers.test.ts \
  src/tests/pluginP5a.test.tsx src/tests/pluginP5aUI.test.tsx \
  src/tests/pluginP4b.test.tsx src/tests/pluginP3b.test.tsx src/tests/pluginP3a.test.tsx \
  src/tests/pluginKernel.test.tsx src/tests/pluginServices.test.tsx src/tests/pluginP15.test.tsx \
  src/tests/pluginUI.test.tsx src/tests/pluginUIToolbar.test.ts \
  src/tests/pluginExternalSdk.test.ts src/tests/pluginExternalRuntime.test.tsx \
  src/tests/solidMessageText.test.tsx src/tests/solidMessageBody.test.tsx src/tests/bubbleImportedForward.test.ts \
  src/tests/pluginP5c.test.tsx src/tests/pluginP5cUI.test.tsx \
  src/tests/pluginP5d.test.tsx src/tests/pluginP5dUI.test.tsx \
  src/tests/pluginP5e.test.ts src/tests/pluginP5eUI.test.tsx src/tests/pluginP5eSecurity.test.ts
# 覆盖统计/校验（--json 供 CI）
node scripts/plugin-coverage.mjs --strict
# 启动壳/业务残留与直接引用扫描
node scripts/plugin-shell-scan.mjs
# 运行时性能基准（需先 vite build）
node scripts/plugin-perf-bench.mjs
# 真实构建 + Chromium E2E（需先 vite build，结果写入 docs/plugin-p4b-e2e-results.json）
node scripts/plugin-e2e.mjs
```


### Developing
Install dependencies with:
```lang=bash
pnpm install
```
This will install all the needed dependencies.


#### Running web-server
Just run `pnpm start` to start the web server and the livereload task.
Open http://localhost:8080/ in your browser.


#### Running in production

Run `node build` to build the minimized production version of the app. Copy `public` folder contents to your web server.

### Running in docker

#### Developing:
* Install dependencies `docker-compose up tweb.dependencies`.
* Run develop container `docker-compose up tweb.develop `.
* Open http://localhost:8080/ in your browser.

#### Production:
* Run `docker-compose up tweb.production -d` nginx image and container to serve the build
* Open http://localhost:80/ in your browser.

You can use `docker build -f ./.docker/Dockerfile_production -t {dockerhub-username}/{imageName}:{latest} .` to build your production ready image.

### Dependencies
* [BigInteger.js](https://github.com/peterolson/BigInteger.js) ([Unlicense](https://github.com/peterolson/BigInteger.js/blob/master/LICENSE))
* [fflate](https://github.com/101arrowz/fflate) ([MIT License](https://github.com/101arrowz/fflate/blob/master/LICENSE))
* [cryptography](https://github.com/spalt08/cryptography) ([Apache License 2.0](https://github.com/spalt08/cryptography/blob/master/LICENSE))
* [emoji-data](https://github.com/iamcal/emoji-data) ([MIT License](https://github.com/iamcal/emoji-data/blob/master/LICENSE))
* [emoji-test-regex-pattern](https://github.com/mathiasbynens/emoji-test-regex-pattern) ([MIT License](https://github.com/mathiasbynens/emoji-test-regex-pattern/blob/main/LICENSE))
* [tlottie](https://github.com/dkaraush/tlottie) (MIT License)
* [fast-png](https://github.com/image-js/fast-png) ([MIT License](https://github.com/image-js/fast-png/blob/master/LICENSE))
* [opus-recorder](https://github.com/chris-rudmin/opus-recorder) ([BSD License](https://github.com/chris-rudmin/opus-recorder/blob/master/LICENSE.md))
* [Prism](https://github.com/PrismJS/prism) ([MIT License](https://github.com/PrismJS/prism/blob/master/LICENSE))
* [Solid](https://github.com/solidjs/solid) ([MIT License](https://github.com/solidjs/solid/blob/main/LICENSE))
* [TinyLD](https://github.com/komodojp/tinyld) ([MIT License](https://github.com/komodojp/tinyld/blob/develop/license))
* [libwebp.js](https://libwebpjs.appspot.com/)
* fastBlur
* [Mediabunny](https://github.com/Vanilagy/mediabunny) ([Mozilla Public License 2.0](https://github.com/Vanilagy/mediabunny/blob/main/LICENSE))
* [Temml](https://github.com/ronkok/Temml) ([MIT License](https://github.com/ronkok/Temml/blob/main/LICENSE))
* [PDF.js](https://github.com/mozilla/pdf.js) ([Apache License 2.0](https://github.com/mozilla/pdf.js/blob/master/LICENSE)); the character maps, fonts and image decoders it comes with are under their own licences, which the build serves in `pdfjs-licenses/`

### Debugging
You are welcome in helping to minimize the impact of bugs. There are classes, binded to global context. Look through the code for certain one and just get it by its name in developer tools.
Source maps are included in production build for your convenience.

#### Additional query parameters
* **test=1**: to use test DCs
* **debug=1**: to enable additional logging
* **noSharedWorker=1**: to disable Shared Worker, can be useful for debugging
* **http=1**: to force the use of HTTPS transport when connecting to Telegram servers

Should be applied like that: http://localhost:8080/?test=1

#### Taking local storage snapshots
You can also take and load snapshots of the local storage and indexed DB using the `./snapshot-server` [mini-app](/snapshot-server/README.md). Check the `README.md` under this folder for more details.

#### Preview all icons
You can see all the available svg icons by calling the `showIconLibrary()` global function in the browser's console.

### Troubleshooting & Suggesting

If you find an issue with this app or wish something to be added, let Telegram know using the [Suggestions Platform](https://bugs.telegram.org/c/4002).

### Licensing

The source code is licensed under GPL v3. License is available [here](/LICENSE).

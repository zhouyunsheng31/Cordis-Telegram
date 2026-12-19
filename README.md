> **Cordis-Telegram（插件化 Telegram）**：本项目是基于 Telegram Web K（tweb）的插件化 fork（原 `zhouyunsheng31/tweb`），在 `plugin-kernel` 分支推进 Cordis 4 插件内核与外部插件运行时。

## Telegram Web K
Based on Webogram, patched and improved. Available for everyone here: https://web.telegram.org/k/

### 插件化内核（P0 / P1 / P1.5 / P2a / P2b）

Cordis-Telegram（插件化 Telegram）在 `plugin-kernel` 分支引入 Cordis 4 插件内核，按 DSH 式「一切皆插件」把 tweb 逐步拆分为细粒度插件（蓝图约 300 个）。当前阶段：

- **P0**：Cordis 4 宿主 / 配置树 / 事件 / 可逆 effect / `messageRenderers` 扩展点；`app-bridge` 旧全局服务桥；Markdown / LaTeX / A2UI 三个消息渲染插件（`?plugins=0` 完全回退原版路径）。
- **P1（服务缝）**：9 个领域服务定义与独立 Provider 插件（`svc.storage` / `svc.network` / `svc.state` / `svc.settings` / `svc.account` / `svc.users` / `svc.chats` / `svc.messages` / `svc.files`，token 保持 `app.*` 命名）；插件间用 Cordis `inject` 声明依赖，可单独禁用/重载；`app-bridge` 保留 legacy 别名与 `createAppServices()` 完整兼容工厂。
- **P1.5**：服务/插件可见性三级（`internal` / `trusted` / `external`）、Profile/Bundles/Patch 分层配置与 `ResolvedPluginPlan` 安全回退、事件三域与守卫 API。
- **P2a**：UI slot 协议/注册表/权限/Solid 绑定 + 12 个可启停内置 UI 插件；安全声明式 UI schema 与 `session/ui-action`。
- **P2b（外部插件最小运行时 P4a MVP）**：外部插件以 `external` Host Adapter 插件接入同一装配系统，代码运行在 QuickJS（优先专用 Worker）沙箱；Capability Broker 默认拒绝、按资源/操作/范围授权并逐次重检；外部 SDK v0 只支持命令、声明式 UI/消息渲染、私有限额 KV、settings 与少量事件；拒绝 DOM/网络/消息发送/历史/session/账号/插件互调；超时、OOM、崩溃、越权均销毁实例并回落原组件。示例见 `examples/external-plugins/word-count`（选中文字→字数统计卡片）与 `message-card`（命中消息→声明式卡片，动作只派发事件），加载方式与安全边界见文档。

文档：`docs/plugin-architecture.md`（总蓝图与阶段状态）、`docs/plugin-p1-services.md`（P1 服务定义、依赖图、配置与验证记录）、`docs/plugin-p1.5-config-visibility.md`、`docs/plugin-p2a-ui-slots.md`、`docs/plugin-p2b-external-runtime.md`（P2b 外部运行时架构、manifest/SDK、权限模型、限额、示例、安全边界与验证结果）。

测试：
```bash
pnpm exec vitest run src/tests/pluginExternalSdk.test.ts src/tests/pluginExternalRuntime.test.tsx
pnpm exec vitest run src/tests/pluginServices.test.tsx src/tests/pluginP15.test.tsx src/tests/pluginUI.test.tsx src/tests/pluginUIToolbar.test.ts
pnpm exec vitest run src/tests/pluginKernel.test.tsx src/tests/solidMessageText.test.tsx src/tests/solidMessageBody.test.tsx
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

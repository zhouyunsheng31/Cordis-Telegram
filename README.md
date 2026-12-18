## Telegram Web K
Based on Webogram, patched and improved. Available for everyone here: https://web.telegram.org/k/

### 插件化内核（P0 / P1）

本分支（`plugin-kernel`）引入 Cordis 4 插件内核，按 DSH 式「一切皆插件」把 tweb 逐步拆分为细粒度插件（蓝图约 300 个）。当前阶段：

- **P0**：Cordis 4 宿主 / 配置树 / 事件 / 可逆 effect / `messageRenderers` 扩展点；`app-bridge` 旧全局服务桥；Markdown / LaTeX / A2UI 三个消息渲染插件（`?plugins=0` 完全回退原版路径）。
- **P1（服务缝）**：9 个领域服务定义与独立 Provider 插件（`svc.storage` / `svc.network` / `svc.state` / `svc.settings` / `svc.account` / `svc.users` / `svc.chats` / `svc.messages` / `svc.files`，token 保持 `app.*` 命名）；插件间用 Cordis `inject` 声明依赖，可单独禁用/重载；`app-bridge` 保留 legacy 别名与 `createAppServices()` 完整兼容工厂。

文档：`docs/plugin-architecture.md`（总蓝图与阶段状态）、`docs/plugin-p1-services.md`（P1 服务定义、依赖图、配置与验证记录）。

测试：
```bash
pnpm exec vitest run src/tests/pluginServices.test.tsx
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

# Intelligent UI M3：trig fixture 几何/窄屏/暗色修复与技术标签隐藏

日期：2026-12-19　｜　仓库：`tweb`（fork `zhouyunsheng31/Cordis-Telegram`，分支 `plugin-kernel`）　｜　关联：`docs/plugin-intelligentui-m1h-trig-example.json`、`docs/plugin-intelligentui-m1h.md`、`docs/plugin-intelligentui-m2-client.md`。未改星/方妍消息或盲测首答原样，未向方妍发消息；未新增内置插件 id（仍 300 active）。

## 1. 星 M3 实测问题的修复

| 问题 | 根因 | 修复 |
|---|---|---|
| 图形失败：`p/ra/si/ta` 零尺寸，投影/点不画 | 旧 fixture HTML 的 SVG 属性未加引号，自闭合标签的 `/` 被未加引号属性吞入（如 `stroke-width=3/`、`fill=#39c/`），HTML 解析器未闭合 `<path>`，后续 `<rect>/<circle>` 变成 `<path>` 子节点（`<path>` 不渲染子元素），`getBBox()` 零尺寸 | 所有 SVG/HTML 属性全部加双引号并正确自闭合；改用明确 `<rect id="co/si/ta/ra">`（最小厚 3–4px 确保任意角度/轴点 `getBBox()` 两维均非零）与 `<circle id="p" r="8">`；用 `transform="rotate(...)"` 更新半径，不再出现未闭合/嵌套 |
| 360px 下读数/按钮裁切逐字 | 旧布局 `float:left` 的 250px SVG + 右侧 `.g` 在窄气泡（312–360px）被挤成逐字换行；`height:320` 内容超界 | 改为纵向流式：`body max-width:360px` + SVG `width:100%;max-width:205px` 居中 + `.g` 2 列 CSS grid（小屏每行 2 个读数，宽屏同样居中），按钮占满整行 `grid-column:1/3`；读数 `white-space` 不换行；fixture HTML 2491 字符（≤2500）、整条 envelope 3070 字符（<4096）；`height:360` 可完整容纳（实测内容高约 328px） |
| 暗色主题下白底/对比不足 | 旧 HTML 固定 `color:#222`、无主题背景，iframe 画布白色；按钮白字在浅蓝上对比不足 | CSS `color-scheme:light dark` + 系统原生 `light-dark()` 变量：`--b`（#fff/#111）、`--f`（#111/#eee）、`--a`（#06c/#5af），卡片 `#8883` 半透明在明暗均可见；按钮 `color:light-dark(#fff,#111)` 保证亮/暗对比 ≥4.5；宿主注入主题：`buildBridgeScript/buildSandboxSrcdoc` 支持 hostTheme（读取 tweb `meta[name="color-scheme"]` / `.night` class），把 `document.documentElement.style.colorScheme` 写入沙箱文档，使 `light-dark()` 随 tweb 应用主题而非仅操作系统偏好 |
| 用户界面暴露 surfaceId/catalog/技术标签 | `A2UISurface.ensureSkeleton()` 插入 `.a2ui-chrome`（Intelligent UI / surfaceId / catalogId 可见） | 移除可见 `.a2ui-chrome` DOM；标识仍保留在 `.a2ui-surface[data-surface-id][data-catalog-id][data-intelligent]` 与 `a2ui` 服务的 `listSurfaces()` 调试 API；所有用户可见界面不再出现 surfaceId/catalogId/技术标记 |

## 2. Fixture 最终参数

- `docs/plugin-intelligentui-m1h-trig-example.json`：`b1` markdown 说明 + `b2` html（`height:360`，HTML **2491** 字符）+ `b3` markdown 观察；紧凑整条 JSON **3070** 字符（< Telegram 4096）。
- SVG：`viewBox="0 0 280 280"`；静态单位圆 `r=90` 与坐标轴；`#co` 水平 cos 投影（`x/width`）、`#si` 竖直 sin 投影（`x/y/height`）、`#ta` 切线 tan（`x/y/height` 夹取 ±110）、`#ra` 半径（`rect` + `rotate`）、`#p` 圆点（`cx/cy`）；所有更新走 `setAttribute` 并加引号输出。
- JS：纯原生、无 eval/Function、无外部 URL；`F()` 对接近 0 值归零（避免 `-0.000`）；支持鼠标/触摸 pointer 拖动（`touch-action:none` + `setPointerCapture`）和按钮 `window.twebSubmit({deg,rad,sin,cos,tan})`。`tan` 在 `|cos|<1e-6`（90°/270°）显示 `未定义` 且值为 `null`。

## 3. 回归测试（M3 升级）

- **CI 静态回归**（`src/tests/pluginIntelligentUIM1H.test.tsx` fixture 测试）：断言 HTML ≤2500、整条 <4096、`id="s"`/`viewBox`、SVG 片段所有属性有引号且 `co/ra/si/ta` 为自闭合 `<rect>`、`p` 为 `<circle>`、存在 `color-scheme:light dark`/`light-dark(`/`color:light-dark(#fff,#111)`、无 `float:`；断言 `buildSandboxSrcdoc(..., 'dark'|'light')` 注入 `colorScheme`；混合 envelope 测试断言无 `.a2ui-chrome`、用户可见文本不含 `intelligent.ui.v1`，但 `.a2ui-surface[data-catalog-id]` 仍在。
- **真实 Chromium 几何/布局/主题回归**：`scripts/plugin-intelligentui-m3-fixture-check.mjs`（无网络、无 Vite dev；直接加载 fixture HTML 自包含文档）在 360px/720px × 明/暗下测量并断言：
  - `p/ra/si/co/ta` 的 `getBBox()` 两维 >0、`getBoundingClientRect()` 两维 >0、父节点为 `svg#s`、`display/visibility/opacity` 可见；
  - 5 条读数行与按钮 bounding rect 在视口内、`scrollWidth<=clientWidth+1`、`scrollHeight<=clientHeight+1`、按钮文本仅 1 行、整页无横向溢出；
  - 暗色背景亮度 <0.02（light >0.8）、正文对比度 ≥7、按钮对比度 ≥4.5；
  - 真实鼠标拖动到四个象限（45/135/225/315°）与四个轴点（0/90/180/270°）：角度/读数符号与 tan 未定义规则正确、每步 `p/ra/si/co/ta` 仍非零、坐标/投影尺寸随角度变化；
  - CDP 真实触摸事件从 0° 拖到 45°：角度约 45°、sin≈0.707、点坐标更新。
  - 结果：`docs/plugin-intelligentui-m3-fixture-evidence.json`（`ok:true`、failures:[]）+ 截图 `docs/plugin-intelligentui-m3-fixture-{360,720}-{light,dark}.png`。
  - 实测：360 light 正文对比 ~18.9 / 按钮 ~5.2；360 dark 正文 ~16 / 按钮 ~8.6（以 evidence JSON 为准）；全部 8 状态几何非零、无裁切；触摸拖动 45° 通过。

## 4. 改动文件

- `docs/plugin-intelligentui-m1h-trig-example.json`（final HTML 2491）
- `src/plugin/plugins/a2ui/surface.ts`（隐藏 `.a2ui-chrome` 可见 DOM，保留 data 属性/调试 API）
- `src/plugin/plugins/a2ui/htmlBlock.ts`（宿主主题注入 `hostTheme` -> iframe `colorScheme`；M2 `bridge.events` submit 检查保留）
- `src/tests/pluginIntelligentUIM1H.test.tsx`（fixture 静态回归、隐藏 chrome 断言）
- `scripts/plugin-intelligentui-m3-fixture-check.mjs`（可重复 Chromium 几何/主题/触摸检查，本地运行）
- `docs/plugin-intelligentui-m3-fixture-evidence.json` + `docs/plugin-intelligentui-m3-fixture-*.png`
- 文档 `docs/plugin-intelligentui-m1h.md`、`README.md` 更新。

## 5. 遗留

- 宿主主题在 iframe 创建时注入（`meta[name="color-scheme"]`/`.night`）；页面打开期间切换 tweb 主题不会主动 postMessage 更新已建 iframe 的 `colorScheme`（重新挂载/消息更新后生效）；fixture 自身 `light-dark()` 在直接打开时仍跟随 `prefers-color-scheme`。
- 未做旧浏览器（不支持 CSS `light-dark()`）的降级变量；生产 Chromium 实测正常。
- q1 原样首答回放另见 `intelligentui-blindtest/out/q1-*`（未改原样样本）；本 M3 fixture 回归不替代 q1 回放。

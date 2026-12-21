# P6-A 功能口径启动壳

冻结 `831bf7d451d11baac6194ca4e9dd87d9a89d13e0`；证据 JSON 同目录。**2978 物理行（超 ≤500 预算 2478）**，其中 33 份源码 2880 行 + HTML 手写可执行内联 98 行。只冻结债务，不等于通过终态预算。P5 历史五文件 867 行；原清单在冻结 SHA 重计 867 行。

- 物理行含空行/注释；文件路径去重。含入口、boot、手写 facade、启动专用代码、提前创建的 worker 入口和实际 esbuild 内联输入。共享输入也保守计整文件，绝不把内联业务藏在生成 HTML 中。
- `index.html` 全 HTML 19748 B / 301 行，结构与 CSS 不计入手写 JS 行；内联样式 2080 B。终态基础选择器白名单、UI/样式分离由 B/E 验。
- 不是首屏 JS 完整闭包：例如主 worker 的协议/manager 实现和后续业务 chunk 不计入壳行；另见文件清单、AST 边界与云产物报告。组件、声明、供应商、生成物不混作 59 万业务行。
- A 只调用现有内联 esbuild 辅助函数（两个很小的输入），不跑 Vite 构建，也不写 dist。

| 计入文件 | 物理行 | 字节 | 原因 |
|---|---:|---:|---|
| `src/config/flags.ts` | 62 | 2071 | esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/config/pdfTabPage.ts` | 13 | 598 | esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/helpers/bootTheme.inline.ts` | 13 | 514 | esbuild inline input: src/helpers/bootTheme.inline.ts |
| `src/helpers/bootTheme.ts` | 26 | 928 | esbuild inline input: src/helpers/bootTheme.inline.ts；esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/helpers/dom/htmlToDocumentFragment.ts` | 11 | 546 | esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/helpers/dom/isDocumentRTL.ts` | 16 | 727 | esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/helpers/dom/namespaces.ts` | 2 | 107 | esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/helpers/dom/previewRaf.ts` | 40 | 1658 | early preview RAF shim |
| `src/helpers/dom/previewUnfreeze.ts` | 93 | 3751 | early preview timer patch with inline Blob worker |
| `src/helpers/dom/toViewportUnit.ts` | 4 | 214 | esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/helpers/number/roundToHundredths.ts` | 3 | 101 | esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/helpers/object/isObject.ts` | 7 | 279 | esbuild inline input: src/helpers/bootTheme.inline.ts；esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/helpers/schedulers/withTimeout.ts` | 24 | 965 | esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/helpers/sidebarLeftWidthKey.ts` | 3 | 272 | esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/helpers/storedChoice.ts` | 46 | 1140 | esbuild inline input: src/helpers/bootTheme.inline.ts；esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/index.ts` | 663 | 25892 | P5 five-file continuity |
| `src/lib/accounts/constants.ts` | 38 | 1614 | esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/lib/accounts/getCurrentAccountFromURL.ts` | 7 | 332 | esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/lib/accounts/getValidatedAccount.ts` | 6 | 235 | esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/lib/accounts/redirectedStart.ts` | 39 | 1252 | esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/lib/appManagers/utils/peers/isUser.ts` | 11 | 324 | esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/lib/bootSnapshot/common.ts` | 273 | 11229 | esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/lib/bootSnapshot/pageMarks.ts` | 5 | 177 | esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/lib/bootSnapshot/reader.inline.ts` | 318 | 14194 | esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/lib/bootSnapshot/sanitize.ts` | 237 | 10415 | esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/lib/getChatRoutePeer.ts` | 8 | 414 | esbuild inline input: src/lib/bootSnapshot/reader.inline.ts |
| `src/lib/mainWorker/index.worker.ts` | 597 | 23159 | early concrete main worker entry (not its transitive application graph) |
| `src/lib/mainWorker/startMainWorker.ts` | 31 | 1646 | starts dedicated/shared MTProto worker during module evaluation |
| `src/pages/bootstrapIm.ts` | 80 | 3180 | start-only authenticated app bootstrap with product behavior |
| `src/plugin/boot.ts` | 86 | 2855 | P5 five-file continuity |
| `src/plugin/hostLike.ts` | 38 | 1375 | P5 five-file continuity |
| `src/plugin/index.ts` | 37 | 1176 | P5 five-file continuity |
| `src/plugin/runtime.ts` | 43 | 1139 | P5 five-file continuity |

## 实测 esbuild `metafile.inputs`

- `src/helpers/bootTheme.inline.ts`：生成 791 B；`src/helpers/bootTheme.inline.ts`、`src/helpers/bootTheme.ts`、`src/helpers/object/isObject.ts`、`src/helpers/storedChoice.ts`
- `src/lib/bootSnapshot/reader.inline.ts`：生成 14337 B；`src/config/flags.ts`、`src/config/pdfTabPage.ts`、`src/helpers/bootTheme.ts`、`src/helpers/dom/htmlToDocumentFragment.ts`、`src/helpers/dom/isDocumentRTL.ts`、`src/helpers/dom/namespaces.ts`、`src/helpers/dom/toViewportUnit.ts`、`src/helpers/number/roundToHundredths.ts`、`src/helpers/object/isObject.ts`、`src/helpers/schedulers/withTimeout.ts`、`src/helpers/sidebarLeftWidthKey.ts`、`src/helpers/storedChoice.ts`、`src/lib/accounts/constants.ts`、`src/lib/accounts/getCurrentAccountFromURL.ts`、`src/lib/accounts/getValidatedAccount.ts`、`src/lib/accounts/redirectedStart.ts`、`src/lib/appManagers/utils/peers/isUser.ts`、`src/lib/bootSnapshot/common.ts`、`src/lib/bootSnapshot/pageMarks.ts`、`src/lib/bootSnapshot/reader.inline.ts`、`src/lib/bootSnapshot/sanitize.ts`、`src/lib/getChatRoutePeer.ts`

静态产物、worker/SW、widget-sandbox 虚拟入口及设置索引见 [文件清单](plugin-p6-a-files.json) 与 [云产物报告](plugin-p6-a-build-baseline.md)，不是允许未知业务进入内联的白名单。

`node scripts/p6-shell-scan.mjs --check` 拒绝新增计入文件、任一文件增行、总行数/手写内联段增长或任一内联入口新增输入；不得以删其他文件抵销。批准的批次可更新基线，保留本 A 证据，不将替换等同于清债。

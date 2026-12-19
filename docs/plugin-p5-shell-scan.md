# Cordis-Telegram P5.5 最小启动壳与业务代码残留扫描

> 机器可读：`docs/plugin-p5-shell-scan.json`；生成脚本：`node scripts/plugin-shell-scan.mjs`
> 扫描时间：2026-12-19T09:25:34.383Z（最终生产构建前源码树；不含 `dist`/`node_modules`/`.git`）

## 1. 结论（先行）

- **插件化代码规模**：`src/plugin/**` 共 **158** 个 TS/TSX 文件 / **31,876** 行，提供 **300** 个内置 active 插件（1 app-bridge + 62 服务 + 7 渲染器 + 230 UI slot 插件）、**78** 个 UI slot。
- **最小启动壳**：入口/内核启动相关文件 `src/index.ts`、`src/plugin/boot.ts`、`src/plugin/index.ts`、`src/plugin/runtime.ts`、`src/plugin/hostLike.ts` 共 **867** 行（预算 ≤ 500 行，超预算）；`src/index.ts` 仅在首屏后动态 import `src/plugin/boot.ts`，`?plugins=0` 不加载内核 chunk。
- **业务代码残留（客观差距）**：`src/plugin` 外仍有约 **591,563** 行业务/宿主 TS/TSX：`src/components` **1,479** 文件 / **346,533** 行、`src/lib/appManagers` **273** 文件 / **60,308** 行、`src/helpers` **590** 文件 / **33,498** 行、其余 `src/lib` **505** 文件 / **108,934** 行、`src/stores` **1,712** 行等。**这些不是「只剩最小启动壳」**：上游 tweb 的组件/manager/helper 大部分按 P5 口径以「宿主保留 + slot/service 插件化 + 禁用回落」方式共存，未物理删除或全部重写；本报告如实记录差距。
- **直接引用扫描**：`src/components` 中仍有 **345** 个文件直接 import `rootScope`、**0** 个文件直接 import `appManagers`（白名单外未清零，属 P5 未完成项）；而 `src/plugin/**` 自身直接 import `rootScope` **0** 处、直接 import `appManagers` **0** 处（插件边界 保持干净：仅经 app-bridge/服务懒代理）。
- **组件目录覆盖**：**280** 个 `src/components` 顶层子目录中，**35** 个有覆盖行直接映射到组件接入点（slot/service 插件接入）；**245** 个未直接映射，仍主要由上游宿主/合并项承担。

## 2. 源码规模（`src/`）

| 区域 | TS/TSX 文件 | TS/TSX 行数 | 风格/资源/声明 | 说明 |
|---|---:|---:|---:|---|
| `src/plugin/**`（插件化代码） | 158 | 31,876 | 0 文件 / 0.0 KB | 300 active 插件 / 78 slots / 62 服务 token |
| `src/components/**`（UI 业务/宿主） | 1,479 | 346,533 | 510 风格/生成声明文件 / 622.3 KB | 含大量上游业务组件，仅接入点被 slot 插件接管 |
| `src/lib/appManagers/**` | 273 | 60,308 | — | 273 → 仍保留的 manager 单例；部分经 svc.* 服务包装/懒代理 |
| `src/helpers/**` | 590 | 33,498 | — | 纯 helper 库，部分被 P5.1 服务消费 |
| 其余 `src/lib/**` | 505 | 108,934 | — | mtproto/calls/wallet/widgetSandbox/richTextProcessor 等 lib 库 |
| `src/stores/**` | 22 | 1,712 | — | Solid stores |
| `src/{config,environment,layer,types,scripts,vendor}` | 193 | 40,578 | — | 配置、环境、类型、vendor |
| `src/tests/**` | 1,537 | 267,921 | — | 测试 |

`src/plugin` 子目录拆分：

| 子目录 | 文件 | 行数 |
|---|---:|---:|
| `src/plugin/services/` | 27 | 2,835 |
| `src/plugin/domains/` | 16 | 8,685 |
| `src/plugin/plugins/` | 55 | 5,293 |
| `src/plugin/ui/` | 4 | 1,653 |
| `src/plugin/tweb/` | 15 | 2,202 |
| `src/plugin/runtime/` | 16 | 4,131 |
| `src/plugin/ecosystem/` | 4 | 1,328 |
| `src/plugin/sdk/` | 7 | 1,562 |

## 3. 最小启动壳

| 文件 | 行数 | 角色 |
|---|---:|---|
| `src/index.ts` | 663 | 页面入口壳：动态 import 内核，`?plugins=0` 跳过 |
| `src/plugin/boot.ts` | 86 | 浏览器启动：创建宿主、加载内置清单、挂调试 API |
| `src/plugin/index.ts` | 37 | 内核桥/类型外壳 |
| `src/plugin/runtime.ts` | 43 | 内核桥/类型外壳 |
| `src/plugin/hostLike.ts` | 38 | 内核桥/类型外壳 |
| **合计** | **867** | 预算 ≤ 500 行：❌ 超预算 |

壳外业务代码状态：入口路由、聊天/侧栏/弹窗 DOM 宿主、manager 单例、helper 仍主要在 `src/components`、`src/lib/appManagers`、`src/helpers`；P5 的做法是**不物理删除上游代码**，而是将可独立启停/可配置/可回落的部分拆为 Cordis 插件（服务、渲染器、UI slot），其余按覆盖表 `merged` 明确归属到 `app-bridge`/上游宿主。**所以「业务代码只剩最小启动壳」这一条并未严格达成**，当前是「插件化能力覆盖到 slot/service 边界 + 宿主保留」的褐地改造状态。

## 4. 直接引用扫描（`rootScope` / `appManagers`）

| 扫描范围 | 直接 import rootScope | 直接 import appManagers |
|---|---:|---:|
| `src/components/**` | 345 文件 | 0 文件 |
| `src/helpers/**` | 16 文件 | 0 文件 |
| `src/plugin/**`（插件边界） | 0 文件 | 0 文件 |

`src/components` 中直接 import `rootScope` 最多的目录：

| 目录 | 文件数 |
|---|---:|
| `src/components/popups` | 76 |
| `src/components/chat` | 49 |
| `src/components` | 44 |
| `src/components/sidebarLeft` | 35 |
| `src/components/wallet` | 25 |
| `src/components/wrappers` | 21 |
| `src/components/sidebarRight` | 20 |
| `src/components/popupSandbox` | 12 |
| `src/components/stories` | 11 |
| `src/components/autonomousDialogList` | 6 |
| `src/components/emoticonsDropdown` | 6 |
| `src/components/mediaViewer` | 5 |
| `src/components/forumTab` | 4 |
| `src/components/groupCall` | 4 |
| `src/components/pdfViewer` | 4 |

示例（前 15 个）：`src/components/addChatUsers.ts`、`src/components/addToFolderDropdownMenu/hooks.tsx`、`src/components/addToFolderDropdownMenu/utils.ts`、`src/components/appMediaPlaybackController.ts`、`src/components/appSearch.ts`、`src/components/appSearchSuper.ts`、`src/components/appSelectPeers.tsx`、`src/components/archiveDialogContextMenu.ts`、`src/components/audio.tsx`、`src/components/audioTranscription.tsx`、`src/components/autonomousDialogList/base.ts`、`src/components/autonomousDialogList/communityDialogs.ts`、`src/components/autonomousDialogList/dialogs.ts`、`src/components/autonomousDialogList/forumTopics.ts`、`src/components/autonomousDialogList/monoforumThreads.ts`

**结论**：插件边界（`src/plugin/**`）保持 0 直接 import rootScope/appManagers（通过 `app-bridge` 与 `svc.*` 懒代理访问），但上游组件仍未清零（345 处）。按 P5 验收口径「白名单外 0 处」**未达标**，如实列为遗留；未擅自用正则批量改写上游组件导入，避免破坏行为。

## 5. 组件目录覆盖映射（按行数 Top 25）

| 组件目录 | 文件 | 行数 | 覆盖行数 | 涉及 slot 数 | 直接映射 |
|---|---:|---:|---:|---:|---|
| `src/components/chat` | 304 | 100,685 | 49 | 36 | ✅ |
| `src/components/popups` | 180 | 40,072 | 10 | 6 | ✅ |
| `src/components/wallet` | 96 | 22,890 | 2 | 3 | ✅ |
| `src/components/sidebarLeft` | 135 | 22,571 | 10 | 10 | ✅ |
| `src/components/sidebarRight` | 65 | 15,818 | 5 | 2 | ✅ |
| `src/components/mediaEditor` | 73 | 9,981 | 4 | 2 | ✅ |
| `src/components/popupSandbox` | 39 | 8,939 | 2 | 0 | ✅ |
| `src/components/stories` | 21 | 8,730 | 6 | 3 | ✅ |
| `src/components/wrappers` | 58 | 8,700 | 0 | 0 | —（宿主/合并） |
| `src/components/news` | 26 | 7,866 | 1 | 1 | ✅ |
| `src/components/mediaViewer` | 22 | 5,493 | 2 | 2 | ✅ |
| `src/components/emoticonsDropdown` | 17 | 4,632 | 5 | 2 | ✅ |
| `src/components/groupCall` | 30 | 4,467 | 2 | 1 | ✅ |
| `src/components/communities` | 28 | 3,483 | 2 | 1 | ✅ |
| `src/components/autonomousDialogList` | 9 | 3,107 | 0 | 0 | —（宿主/合并） |
| `src/components/call` | 20 | 2,795 | 1 | 1 | ✅ |
| `src/components/richMessageInput` | 10 | 2,485 | 4 | 2 | ✅ |
| `src/components/pdfViewer` | 8 | 2,218 | 2 | 1 | ✅ |
| `src/components/stargifts` | 11 | 1,703 | 1 | 1 | ✅ |
| `src/components/solidJsTabs` | 6 | 1,623 | 0 | 0 | —（宿主/合并） |
| `src/components/widgetSandbox` | 4 | 1,577 | 2 | 0 | ✅ |
| `src/components/forumTab` | 12 | 1,557 | 2 | 1 | ✅ |
| `src/components/premium` | 10 | 1,533 | 1 | 1 | ✅ |
| `src/components/bubbleSandbox` | 2 | 1,233 | 1 | 0 | ✅ |
| `src/components/messageSpoilerOverlay` | 5 | 1,068 | 0 | 0 | —（宿主/合并） |

未直接映射的组件目录（前 30，按行数）：

`src/components/wrappers` (8,700 行)、`src/components/autonomousDialogList` (3,107 行)、`src/components/solidJsTabs` (1,623 行)、`src/components/messageSpoilerOverlay` (1,068 行)、`src/components/addToFolderDropdownMenu` (732 行)、`src/components/dynamicVirtualList` (380 行)、`src/components/instantView` (369 行)、`src/components/simpleFormField` (323 行)、`src/components/star3D` (282 行)、`src/components/monkeys` (228 行)、`src/components/memberTag` (158 行)、`src/components/iconLibrary` (89 行)、`src/components/chatTypeMenu` (87 行)、`src/components/emptySearchPlaceholder` (55 行)、`src/components/skeleton` (40 行)、`src/components/conferenceCall` (24 行)、`src/components/a11yButton.tsx` (0 行)、`src/components/addChatUsers.ts` (0 行)、`src/components/addContact.ts` (0 行)、`src/components/animatedCounter.ts` (0 行)、`src/components/animatedSuper.ts` (0 行)、`src/components/animationIntersector.ts` (0 行)、`src/components/appMediaPlaybackController.ts` (0 行)、`src/components/appSearch.ts` (0 行)、`src/components/appSearchSuper.ts` (0 行)、`src/components/appSelectPeers.tsx` (0 行)、`src/components/applyAutoDeleteToChats.ts` (0 行)、`src/components/archiveDialogContextMenu.ts` (0 行)、`src/components/askQuestion.ts` (0 行)、`src/components/audio.tsx` (0 行)

## 6. 客观差距与后续建议

1. **「业务代码只剩最小启动壳」未严格完成**：除入口/启动壳外，仍保留 591,563 行业务/宿主 TS/TSX；各组件目录的 DOM 构建、列表/滑块布局、弹窗表单主体仍在上游组件里，插件只接管暴露出的 slot（默认委托原实现）。
2. **直接 import 未清零**：345 个组件文件直接 import `rootScope`、0 个直接 import `appManagers`；后续可逐个迁移到 `svc.*` 服务或 `app.*` 兼容门面，并加 oxlint 禁止新代码直接 import。
3. **可验证的正向结果**：300 个内置插件默认全开且 0 警告覆盖 300 条蓝图；新增/修改的插件代码全部经 `app-bridge`/服务懒代理访问宿主，`src/plugin/**` 直接 import 边界保持 0；停用/`?plugins=0` 时 78 个 slot 与 230 个 UI 插件均可回落原 UI（单测与 E2E 覆盖）。
4. **建议**：后续批次优先把 `src/components` 中引用 `rootScope` 最多的目录（见 §4 表）按 slot/service 逐个收口，并为物理删除/重写上游组件建立独立的视觉回归基线；本批不为了「行数好看」删除可工作的上游实现。

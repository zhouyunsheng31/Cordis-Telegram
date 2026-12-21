# P6-A｜冻结基线（不改产品实现）

**以已部署的 `831bf7d451d11baac6194ca4e9dd87d9a89d13e0` 为准，不以方案写作时的 `015def6` 或附录中的脏工作树为准。** 基线包含 P5 + Intelligent UI M0–M3；本批是记录和门禁，不表示已迁往新插件、最小壳达标或真实后端验收通过。

| 冻结项 | 证据 |
|---|---|
| Git tree | `18e796ddddc9e2f2829cb8e347614b109e50e173` |
| `pnpm-lock.yaml` SHA-256 | `ef485d46e9b7df7daf9320d185ebe0f9d69842e2bc82cb0efc0463114cd2f4e2` |
| 云构建、全仓 typecheck、定向 Vitest、包结构检查 | [Actions 50700631705](https://github.com/zhouyunsheng31/Cordis-Telegram/actions/runs/50700631705)，[job 日志](https://github.com/zhouyunsheng31/Cordis-Telegram/actions/runs/50700631705/job/156448420498)；**28/28 文件，345/345 测试**。不是全仓 Vitest。 |
| 云 `dist`（含 CI 复制的静态文件） | [`cordis-telegram-dist` #17396495735](https://github.com/zhouyunsheng31/Cordis-Telegram/actions/runs/50700631705/artifacts/17396495735)；ZIP 58,754,531 B，SHA-256 `33fdcd25670c908ad3cace5b3005ff8bc2f9b7c05d11422274338a61cf54cfc0`，GitHub 保留期 7 天。可用期内应保存回滚所需制品或用冻结 SHA/锁复建。 |
| 线上回滚引用 | [冻结部署](https://cordis-telegram-krw6a53qr-shadow-b686.vercel.app)，部署日志在 `2026-12-21 00:26:31 UTC` 确认 [生产别名](https://cordis-telegram.vercel.app/) 指向该部署；A 门禁发布后应另记新部署。 |
| P5 盘点 | 原 coverage SHA-256 `081a3e0735fd5782f6444e1ad50b776231f50ff937f3e93e6e3a7015a03daa64`；`300` blueprintId（176 implemented / 117 merged / 7 dropped），`300` active / `78` slots / `62` tokens 来自 P5 strict 口径。 |

[冻结机器数据](plugin-p6-a-baseline.json) 包括原 workflow 整文件摘要、云日志逐文件用例计数及 `015def6..831bf7d` 的全部 43 个变更路径与 owner。两端原 P5 coverage 字节相同。差异集中在 Intelligent UI M1-H 混合块、M2 客户端/数据源/动作/SSE、M3 窄屏与浅深色夹具/修复及证据；云清单较 `015def6` 纳入 M1-H、M2 两文件。附录的早期热工作树观测和 P5.5 数字保留为历史对照，不替代此次冻结。

## 文件和并行责任

- **Intelligent UI / `a2ui` / 妍，E2**：`src/plugin/plugins/a2ui/**`、`docs/plugin-intelligentui-*`、`scripts/plugin-intelligentui-*`、`src/tests/pluginIntelligentUI*`。其中 `pluginIntelligentUIM2Adapter.test.tsx` 依赖独立 adapter，仅有历史本机 1/1 证据，不混入云 28 文件。外部 adapter 仓库、生产数据和运行进程不在本批。
- **消息渲染整合 / 妍，E2**：`src/plugin/tweb/PluginMessageMount.tsx` 单一合并 owner，`messagePartSlots.ts` 与旧 Solid 消息主体保留宿主整合职责；不新增第二个挂载。普通文本/Markdown、A2UI 的当前值、消息隔离、焦点/草稿及增量更新都留回归项。HTML 独立可选插件是后续目标，不声称 A 已拆。
- **P5 内核与迁移层，B**：`src/plugin/{runtime,services,ui,sdk,ecosystem}`、`events.ts`、`types.ts`、旧 `app-bridge`；`events.ts` / `types.ts` 接收本轮 Intelligent UI 贡献，但归公共契约 owner。**领域和 UI，C–E**：按现有 `svc.*`、`ui.*`、渲染插件、领域/组件记录；共享入口不是把其中每项功能都归一个插件，也不是独立实现已验收。文件级明细见[文件账本](plugin-p6-a-files.json)，P5 功能对应哪一批见[蓝图账本](plugin-p6-a-ledger.json)。
- **A 证据与发布门禁**：`docs/plugin-p5-*` / `scripts/plugin-{coverage,shell-scan,e2e,perf-bench}.mjs` 保留各自 P5/旧证据归属；`.github/workflows/plugin-ci.yml` 共用发布门禁；新 `plugin-p6-*` 文档和 `p6-*` 脚本由 P6 迁移门禁维护。文件登记有 owner 不等于旧行为已全部厘清。

## 双账本使用方式

- **原 300 行不可漂移**：只读保留原顺序、ID、状态、证据路径；另记 P6 `decision/owner/sourceBefore/sourceAfter/consumers/batch/removalProof/test/reviewer/status`。去向、owner 和跨文件证据不得当作迁移/删除完成。`null` 意味着尚未验出新实现、删除证明或独立复核；不得填伪证据。
- **117 候选处置**：[星的原表逐字节复制](plugin-p6-merged-117.json)，来源 `astra/workspace/p6-plan/merged-117.json`，原表 SHA-256 `6cbc2289eaccf1898d707d13df0d613d823359a3b4c0138ef9d79abc4b7381df`；冻结 coverage 不变且 117 ID 一一匹配。候选提取 77 / 合并 35 / 退役 5；原映射 1 confirmed / 71 partial / 45 mismatch，是归属证据质量。所有 117 项都未迁或待批；7 个 dropped 仍审可达性和替代。退役旧条目不授权删除用户功能。
- **反向盘点**：文件账本登记每个版本管理路径与运行角色、owner、批次、待验证行为；按真实文件路径连接原覆盖记录。无原覆盖的产品文件另以 `p6.ext:` 补漏，不抬高 300 分母；标记「待拆分验证」的同组文件不是一个已验功能。资产、vendor、声明、生成物不混入旧「59 万业务行」。
- **移交**：批准后的批次才可更新边界/壳注册基线；先复核替代 owner 和契约，交原行为 fixture、停启/卸载/账号隔离、旧入口与资源删除证据，再由不同人签收。A 不授权开 B。

## 冻结的 28 个云测试文件

取原 workflow `Plugin kernel test suite` 的顺序；数量取上述成功 run 的逐文件日志。以下省略共同前缀 `src/tests/`。

| 文件 | 通过 | 归属 / 原批次 | 后续批次 |
|---|---:|---|---|
| `pluginP5b.test.tsx` | 30 | chat-message-render · P5.2 | E2 |
| `pluginP5bRenderers.test.ts` | 12 | message-renderer-registry · P5.2 | E2 |
| `pluginP5aUI.test.tsx` | 6 | composer/sidebar/settings · P5.1 | E1/E2 |
| `pluginP5a.test.tsx` | 13 | fine-domain-services · P5.1 | D1–D4 |
| `pluginP4b.test.tsx` | 11 | external-ecosystem · P4b | B |
| `pluginP3b.test.tsx` | 7 | plugin-center/ui-panels · P3b | E1 |
| `pluginP3a.test.tsx` | 19 | domain-services · P3a | D1–D4 |
| `pluginKernel.test.tsx` | 24 | kernel · P1 | B |
| `pluginIntelligentUIM0.test.tsx` | 4 | a2ui / 妍 · Intelligent UI M0 | E2 |
| `pluginIntelligentUIM1.test.tsx` | 6 | a2ui / 妍 · Intelligent UI M1 | E2 |
| `pluginIntelligentUIM1H.test.tsx` | 13 | a2ui / 妍 · Intelligent UI M1-H | E2 |
| `pluginIntelligentUIM2.test.tsx` | 12 | a2ui / 妍 · Intelligent UI M2 | E2 |
| `pluginServices.test.tsx` | 9 | service-contracts · P1 | B/C |
| `pluginP15.test.tsx` | 27 | config/visibility · P1.5 | B |
| `pluginUI.test.tsx` | 19 | ui-slot-registry · P2a | B/E |
| `pluginUIToolbar.test.ts` | 2 | composer-toolbar · P2a | E2 |
| `pluginExternalSdk.test.ts` | 11 | external-sdk · P5.5 | B |
| `pluginExternalRuntime.test.tsx` | 15 | external-runtime · P2b | B |
| `solidMessageText.test.tsx` | 39 | chat-message-render · P5.2 | E2 |
| `solidMessageBody.test.tsx` | 14 | chat-message-render · P5.2 | E2 |
| `bubbleImportedForward.test.ts` | 4 | chat-message-render · P5.2 | E2 |
| `pluginP5c.test.tsx` | 6 | sidebar/media/settings · P5.3 | E1/E3 |
| `pluginP5cUI.test.tsx` | 3 | sidebar/media/settings · P5.3 | E1/E3 |
| `pluginP5d.test.tsx` | 9 | remaining-ui/stories/calls · P5.4 | E4 |
| `pluginP5dUI.test.tsx` | 2 | remaining-ui/stories/calls · P5.4 | E4 |
| `pluginP5e.test.ts` | 19 | remaining-domain-services · P5.5 | D1–D4 |
| `pluginP5eUI.test.tsx` | 5 | remaining-ui · P5.5 | E1–E4 |
| `pluginP5eSecurity.test.ts` | 4 | external-slot-policy · P5.5 | B |

## 回归证据怎么复跑

| 证据层 | 入口与覆盖 | A 没验证的事 |
|---|---|---|
| 云静态/自动化 | 复跑冻结 Actions job 或在隔离环境按原 workflow 节点顺序安装、生成 SCSS 类型、全仓 typecheck、运行上表、P5 strict、Vite 构建及检查、补静态文件。A 的 Node 门禁先于这些步骤。 | 不能把 345 条当全仓 Vitest 或已登录 E2E。 |
| 产品包浏览器 fixture | `E2E_DIST_DIR=/path/to/isolated-dist node scripts/plugin-e2e.mjs`，用已补齐的生产 artifact，隔离 Chromium 环境；见 [P4b 历史结果](plugin-p4b-e2e-results.json)。验证开启、插件中心、配置持久化、`?plugins=0` 与外部声明式示例；渲染主回归看上表 `solidMessage*` / `pluginP5b*`。 | 原 `?plugins=0` 只是跳过 Cordis，仍启动旧业务；不是 P6 无业务诊断壳。fixture 不是 Telegram 实账号。 |
| Intelligent UI | [M0](plugin-intelligentui-m0.md)、[M1-H](plugin-intelligentui-m1h.md)、[M3](plugin-intelligentui-m3-fixture-fix.md)、[M2 Chromium × 独立 adapter dry-run 4/4](plugin-intelligentui-m2-e2e.md)。确认值提交、不同消息隔离、焦点/草稿、增量更新及响应布局由 a2ui 持续验。 | M2 环回服务真实、Telegram/模型边界模拟；不接触生产数据库。 |
| 真实登录主流程（人工复跑清单） | 使用授权测试账号与专用会话，在冻结部署或独立复建 URL 用新浏览器 profile 登录；打开会话/加载历史，两测试账号互发带标识文本并验证对端收到、刷新历史；断网重连、再登入/换号、退出；比对消息无重复且账号无串数据，再记录客户端 SHA、路由/主题、结果和失败步骤。后续扩展编辑/删除/回复、草稿、附件、通知及设置。用受控账号，不对真实联系人自动外发。 | A 没有真实会话授权执行凭证，未重跑，不当作已验。 |
| 网络性能 | [P5 历史报告](plugin-perf-report.md) 与 `plugin-p5-perf-runtime.json`；脚本读 `E2E_DIST_DIR`（不自行构建），但会启动 Chromium + 本地 HTTP 服务并覆盖历史 JSON，本批不在共享机跑。留给 CI/隔离机用同浏览器、同访问场景交替冷启动 7 次并记录热启动。 | 旧的 3 次中位数及新 artifact 文件字节不是同机等价性能复测；A 无新浏览器性能承诺。 |

对应报告：[AST 边界](plugin-p6-boundary-baseline.md) · [壳与运行入口](plugin-p6-a-shell.md) · [云产物分析](plugin-p6-a-build-baseline.md)。

### A 门禁复核命令

```sh
# Node 24；CI 下载并校验 TypeScript 5.9.3 API，独立于产品 TS7 工具链。
export P6_TYPESCRIPT_PATH=/absolute/path/to/typescript-5.9.3
node scripts/p6-boundary-scan.mjs --check
node scripts/p6-ownership-scan.mjs --check --strict
node scripts/p6-shell-scan.mjs --check
node scripts/p6-a-ledger.mjs --check
node --test scripts/p6-boundary-scan.test.mjs scripts/p6-shell-scan.test.mjs
node scripts/p6-ownership-scan.mjs --self-test
```

按来源原子冻结，避免互相覆盖：`p6-boundary-scan --freeze` 只读固定 Git SHA；文件/入口新登记须另行批准并在清单有差异；`p6-a-ledger --write-initial` 是 A 冻结工具，已有文件时拒绝覆盖，B–F 另维护经评审的迁移状态。`moduleConsumers` 以源码路径索引 AST 观察到的直接导入/重导出（区分值/类型）；空集合不表示无运行时消费者。原 P5 的 2FA 目录锚点在账本保留原字符串并展开到 8 条版本管理路径，便于逐个复核，不当作 8 项已独立验收。壳检查同时锁定 `index.html` 关键字面量本地资源；负例新增根页 icon 缺文件 → exit 1、撤销 → exit 0，不改真实仓库 HTML。历史 `public` 根 worker 在仓库仍有 owner，但云成品缺 `waveWorker.min.js` / `decoderWorker.min.js`，另列既有缺口，不能由文件 owner 代替产物完整性。无 CSS map、纯构建器输入和未解析动态路由均见各专项报告。

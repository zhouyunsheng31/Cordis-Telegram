# P6-A 文件归属清单格式（`p6-a-files/v1`）

> 脚本：`scripts/p6-ownership-scan.mjs`（清单、`--check`、`--enroll`、`--self-test`）。
> 机器可读清单：`docs/plugin-p6-a-files.json`；壳报告由独立作者维护：`docs/plugin-p6-a-shell.{json,md}`。
> 基线提交：`831bf7d451d11baac6194ca4e9dd87d9a89d13e0`（P6-A 冻结；对照起点 `015def6`）。

## 1. 顶层结构

```jsonc
{
  "schema": "p6-a-files/v1",
  "baseline": {"commit": "831bf7d...", "parent": "015def6", "branch": "plugin-kernel", "frozen": "P6-A"},
  "policy": {"categories": ["..."], "statuses": ["owned", "shared", "pending-migration", "unassigned", "retired"], "batches": ["A", "B", "C", "D", "E", "F"], "ownerPattern": "..."},
  "join": {
    "key": "path",
    "direction": "bidirectional by path",
    "blueprintLedger": "docs/plugin-p5-coverage.json rows[].blueprintId <-> rows[].files[]; P6 extension ledger joins the same paths",
    "artifactManifest": "artifact child: every source path of an artifact must exist in files[]; owner is inherited by join, never duplicated",
    "shellReport": "docs/plugin-p6-a-shell.json (separate author): P5 five-file count + P6 functional count"
  },
  "gateFiles": [ /* 门禁文件记录，与 files[] 同形 */ ],
  "owners": { "shell": {"kind": "shell", "label": "P6 startup shell (entry, boot, runtime facade)", "batch": "B"} },
  "runtime": {
    "workers": [ /* 见 §4 */ ],
    "inlineInputs": [{"id": "boot-theme-inline", "path": "src/helpers/bootTheme.inline.ts", "generatedBy": "scripts/inline-scripts-plugin.ts", "owner": "shell", "batch": "B"}],
    "virtualGenerators": [{"id": "widget-sandbox-bundles", "generator": "scripts/widget-sandbox-plugin.mjs", "inputs": ["..."], "outputs": ["virtual:sandbox-bundle", "..."], "owner": "kernel:runtime", "batch": "D"}],
    "settingsOutputs": [{"id": "settings-search", "generator": "scripts/settings-search-plugin.mjs", "input": "src/scripts/generate_settings_search.js", "output": "src/lib/settingsSearch/generated.ts", "owner": "generated:settings-search", "batch": "E"}],
    "staticScripts": [{"src": "src/index.ts", "form": "module", "owner": "shell", "batch": "B"}],
    "tauri": {"applicable": false, "reason": "tweb 仓库无 Tauri 入口/依赖（每次 --enroll 复查）"}
  },
  "public": {"root": "public/", "files": 5220, "bytes": 133340240, "owners": {"public:assets": 3974, "...": 0}},
  "generated": [{"id": "scss-types", "tracked": false, "owner": "generated:scss-types", "generator": "scss-types.js", "pattern": "src/**/*.module.d.scss.ts", "count": 252}],
  "files": [ /* §2，每个 git 跟踪文件一条 */ ],
  "summaries": {"counts": {}, "byCategory": {}, "byOwner": {}, "byStatus": {}, "byBatch": {}, "vendor": {}, "declarations": {}, "public": {}}
}
```

## 2. 文件记录

```jsonc
{
  "path": "src/plugin/events.ts",          // git 相对路径，唯一键
  "category": "kernel",                   // shell|kernel|plugin|provider|domain|worker|source|test|style|asset|declaration|vendor|generated|public|gate|doc|tooling|config|fixture
  "owner": "kernel:contracts",            // 必填，唯一主 owner；A 阶段可以是 legacy:<feature>
  "batch": "B",                          // A–F，必填
  "status": "shared",                    // owned|shared|pending-migration|unassigned|retired
  "entry": {"kind": "worker", "id": "main-worker"},  // 仅运行入口文件；否则省略
  "behavior": "插件事件与契约类型；a2ui 在 M1-H 增加 Intelligent UI 动作事件",
  "verify": ["tsc"],
  "generatedBy": "scripts/settings-search-plugin.mjs",  // 仅生成文件
  "contributions": [                      // 仅 shared
    {"owner": "plugin:a2ui", "person": "妍", "batch": "E", "range": "015def6..831bf7d", "commit": "4d13495",
     "additions": 21, "deletions": 0,
     "behavior": "IntelligentUIActionPayload + 两个事件声明",
     "verify": ["src/tests/pluginIntelligentUIM1H.test.tsx"]}
  ]
}
```

规则：

- **任何文件/worker 都不允许 `owner: null`。** A 阶段尚未迁移的存量用 `legacy:<feature>` 临时 owner（`owners.<id>.provisional = true`）并写明确 D/E/F 批次；`pending-migration` 只表示迁移未做完，不表示没有 owner。
- `unassigned` 只用于基线之后新入清单却未指 owner 的记录；`--check` 一律失败。
- `shared` 保留唯一主 owner，其他 owner 的改动只进 `contributions[]`。`src/plugin/events.ts`、`src/plugin/types.ts`、`src/plugin/tweb/messagePartSlots.ts` 即此形；`src/plugin/tweb/PluginMessageMount.tsx` 不 shared，单一 owner `plugin:a2ui`（妍），消费者只列在 `behavior`/`verify`。
- 300 账本与 P6 扩展**不镜像进本清单**：双方按 `path` 双向 join（本文件只存路径与 owner，ID 在对方账本）。
- `gateFiles[]` 与 `files[]` 同形，用于本门禁自身和 A 阶段 scripts/docs。清单本身作为 gate 记录只有文字元数据，没有自身 SHA/字节，因此无自指递归。git 跟踪后仍留在 `gateFiles[]`，不会同时进 `files[]`。
- `src/vendor/**` 单独 `category: "vendor"`；`.d.ts` 单独 `declaration`；生成声明在 `generated[]`，不混进业务行数。

## 2.1 Codebook：文件级默认元数据（避免 12k 条重复长文本）

顶层 `codebook` 按 category 给出默认 `entry` / `behavior` / `verify`，每条文件记录用 `codebook: "<category>"` 引用；记录上的显式 `entry`/`behavior`/`verify` 优先。

| codebook | entry 默认 | behavior | verify |
|---|---|---|---|
| `source` | `not-entry` | 旧产品源码模块；owner feature 为临时；消费者经 path join 到 P5/P6 账本 | provisional（单项检查延后） |
| `plugin` / `kernel` / `provider` / `domain` | `not-entry` | 模块行为由所属插件/领域行与 group fixture 认领 | provisional |
| `worker` | `registered` | 见 `runtime.workers[id]`（入口、创建点、行为） | runtime record |
| `shell` | `entry` | 启动壳文件，入口 id 在记录上 | explicit |
| `test` | `not-entry` | 测试模块，不是产品运行入口 | test runner |
| `asset` / `public` | `not-entry` | 字节/来源在 `summaries`；不声称逐文件功能已运行 | provisional |
| `vendor` | `not-entry` | 第三方 `src/vendor` 来源；不声称逐文件功能 | provisional |
| `declaration` | `not-entry` | 类型声明，运行时擦除 | tsc |
| `generated` | `generated` | 构建生成，生成器在 `generatedBy`/`generated[]` | generator |
| `gate` / `doc` / `tooling` / `config` / `fixture` | `not-entry` | 非产品运行时（门禁/文档/工具/配置/fixture） | gate command / n/a / provisional |

`entry` 的几种取值：显式 `{kind,id}`（shell/inline/worker/generator/generated/manifest/report）、codebook 的 `not-entry`、`registered`（worker 文件）、`generated`（生成文件）。动态 worker 在 `runtime.workers[]` 用 `sourceModule` 指向创建点，并明示不声称可 e2e。资产只在汇总层给字节与来源，不伪造逐文件 e2e。

## 3. 分类与 owner 规则（摘要）

| 路径 | owner | 批次 |
|---|---|---|
| P5 五文件：`src/index.ts`、`src/plugin/{boot,index,runtime,hostLike}.ts` | `shell` | B |
| `index.html` 内联启动脚本 | `shell` | B |
| `src/plugin/plugins/a2ui/**`、`src/tests/pluginIntelligentUI*`、`docs/plugin-intelligentui-*`、`scripts/plugin-intelligentui-*` | `plugin:a2ui`（妍） | E |
| `src/plugin/plugins/<name>/**` | `plugin:<name>` | E |
| `src/plugin/{runtime,services,ui,sdk,ecosystem,contracts}/**` | `kernel:<area>` | B/D/E |
| `src/plugin/domains/**` / `src/plugin/providers/**` | `domain:<name>` / `provider:<name>` | D / C |
| `src/{components,lib,stores,helpers,pages,config,scss,hooks,environment}/**` | `legacy:<area>`（临时，等 300 账本/P6 扩展） | D/E |
| `src/vendor/**` | `third-party:vendor` | F |
| `public/**` | `public:assets`、`public:legacy-build`、`asset:*`、`third-party:pdfjs` | F/D |
| `scripts/**`、`.github/**`、根构建配置 | `gate:*` | A |
| `src/tests/**`、`e2e/**` | `test:*` | A |
| `docs/**` | `doc:repo`（P6-A 门禁文档除外） | A |

## 4. 运行入口登记（`runtime.workers[]`）

```jsonc
{
  "id": "main-worker",
  "kind": "shared-worker",                 // worker|shared-worker|service-worker|worklet|static-public-worker|vendor-worker
  "entry": "src/lib/mainWorker/index.worker.ts",
  "implementation": ["src/lib/serviceWorker/index.service.ts"],  // 仅 sw.ts 这类入口有
  "resource": null,                       // 字面量静态脚本时是 public 路径
  "sourceModule": null,                   // 动态 URL 无 entry 时给创建点所在源文件
  "owner": "legacy:lib-mainWorker",
  "batch": "D",
  "status": "pending-migration",
  "sites": [
    {"file": "src/lib/mainWorker/startMainWorker.ts", "line": 9, "form": "vite:?worker&url"},
    {"file": "src/lib/mainWorker/startMainWorker.ts", "line": 17, "form": "new SharedWorker(imported url)"}
  ],
  "behavior": "MTProto/网络主 worker：入口启动时创建（noWorker / SW / PDF tab 除外）；创建点 ...",
  "verify": ["node scripts/p6-ownership-scan.mjs --check --strict"]
}
```

`form`：`vite:?worker`、`vite:?worker&url`、`vite:?worklet&url`、`new Worker(new URL(...))`、`new SharedWorker(new URL(...))`、`new Worker(literal)`、`new Worker(imported url)`、`new Worker(dynamic)`、`service-worker registration`、`worker entry file`。

已登记类别：Vite `?worker`/`?worker&url`/`?worklet&url`、`new Worker/new SharedWorker(new URL(...))`、字面量静态 worker（`waveWorker.min.js`、`decoderWorker.min.js`）、Service Worker（`sw.ts` + `index.service.ts`）、worklet、`src/vendor/widget-sandbox` 宿主 worker、`src/plugin/runtime/external/worker.ts`、e2e fixture worker。Tauri 不适用（仓库无入口/依赖）。动态 blob/变量地址记录创建源文件，不声称可 e2e。

## 5. 检查与登记

```sh
node scripts/p6-ownership-scan.mjs --check --strict   # 主 CI
node scripts/p6-ownership-scan.mjs --self-test        # 进程内负例 + 隔离 CLI 退出码回归
node scripts/p6-ownership-scan.mjs --enroll --assign ops.json
# ops.json: [{"glob":"src/plugin/plugins/a2ui/**","owner":"plugin:a2ui","batch":"E"}]
```

违规码：`file-new-unowned`、`file-unassigned`、`file-gone`、`file-untracked`、`owner-unknown`、`duplicate-path`、`duplicate-worker-id`、`worker-unowned`、`worker-unregistered`、`worker-missing-entry`、`ghost-resource`、`batch-missing`、`retired-present`。

负例（`--self-test`，共 13 项）含：新未归属文件、unassigned、未知 owner、未登记 worker、已登记 worker、幽灵 worker 入口、幽灵内联输入、清单有记录但文件已删、重复路径、strict 缺批次，以及两个**隔离 CLI** 用例：干净仓库退出 0，新增未归属文件退出 1 且 stderr 含 `file-new-unowned`。

## 6. 重放（A scripts/docs）

`--init` 是可重放的清单生成操作：从 `git ls-files` + 路径规则 + `gateFiles[]` 重建；已有清单时保留既有 owner/批次，只补新文件。A 阶段 scripts/docs 通过 `gateFiles[]` 登记（不入 `files[]`），因此无需 commit 也能被 `--check` 认领。确认命令：

```sh
node scripts/p6-ownership-scan.mjs --init && node scripts/p6-ownership-scan.mjs --check --strict
```

## 7. 反向 join

- 300 账本：`docs/plugin-p5-coverage.json` 的 `rows[].files[]` 与本清单 `files[].path` 精确匹配；`blueprintId` 不写回本清单。
- P6 扩展账本：`id -> paths/globs` 由 c57 侧维护；展开 glob 后与本清单 `path` 匹配。
- 构建产物账本（artifact child）：产物记录的 `sourceFiles[]` 逐个在本清单查 owner；查不到即未归属，不能在产物侧另造 owner。

# Cordis-Telegram P5 覆盖统计（P5.2 切片）

> 机器可读数据：`docs/plugin-p5-coverage.json`；统计/校验脚本：`scripts/plugin-coverage.mjs`
> 用法：`node scripts/plugin-coverage.mjs`（人类可读）、`--json`（CI/机器）、`--strict`（警告也非零退出）

## 当前输出（P5.2 落地后）

| 指标 | 数值 |
|---|---|
| 内置 active 插件 | **128**（app-bridge 1 + service plugins 46 + message renderers 7 + UI slot plugins 74） |
| 领域服务 token | **46**（P1 9 + P3a 9 + P5.1 28；全部 trusted） |
| 消息渲染器插件 | **7**（markdown / latex / a2ui + code-highlight / instant-view / quote / placeholder） |
| UI slot | **49**（P2a 13 + P3b 7 + P5.1 7 + P5.2 22） |
| UI 插件 | **74**（P2a 12 + P3b 15 + P5.1 27 + P5.2 20） |
| 覆盖表行数（P5.2 范围） | **46**：`ui.chat.*` 24 行 + `renderer.*` 12 行 + `p5b-extra` 10 行 |
| 分组状态 | ui.chat: implemented 15 / merged 9 / dropped 0；renderer: implemented 5 / merged 7 / dropped 0；p5b-extra: implemented 9 / merged 1 / dropped 0 |
| 校验结果 | OK（0 未分类、0 未知插件/slot 引用、0 重复 blueprintId） |

## 口径

- **implemented**：映射到真实内置插件 id 或真实接入 slot（`plugins`/`slots` 列具体 id）；
- **merged**：合并到现有插件/宿主能力或 UI slot（写明目标与原因，如纯文本渲染器无法承载媒体/投票 → 合并到对应 `bubble.*` UI slot）；
- P5.2 之外的全蓝图 ≈300 条覆盖表按 `docs/plugin-p5-plan.md` 在 P5.5 前继续补全；脚本已校验引用合法性并输出 active 插件/slot/服务真实计数。

## 覆盖表字段

`docs/plugin-p5-coverage.json` 每行：`blueprintId`, `group`, `status` (`implemented|merged|dropped`), `plugins[]`, `slots[]`, `services[]`, `note`；`groups` 声明分组预期总数，脚本对账。

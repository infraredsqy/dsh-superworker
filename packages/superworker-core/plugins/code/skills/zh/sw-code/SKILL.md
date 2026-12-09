---
name: sw-code
description: 代码工程套件按需模块：提供测试档（test_tier）、验证分档与文档同步（Doc-sync）规程，仅在 code = on 时由 sw-conduct 读取。
disable-model-invocation: true
---

# sw-code

> 何时读取：仅当生效的 `code = on` 时由 `sw-conduct` 读取（或由 `sw-route` 在配置 `test_tier` / 执行文档追平时引用）。当 `code = off` 时不要读取本文件。

## 旋钮

代码工程套件的三个旋钮均支持四层（`node → cycle → project → global`），生效值由 `config list --cycle <cycle> --node <id>` 读取（单项查询时传 `config get <键> --cycle <cycle> --node <id>`）：

- **`code`**（`on` / `off`）：控制工作区、线或节点是否挂载代码工程套件；为 `off` 时，所有声明 `requires: ["code"]` 的子插件（如 `file-split`、`test-audit`、`issue`，清单见 `doctor`）静默不触发。
- **`test_tier`**（`full` / `minimal`）：控制测试编写与每轮/收尾验证深度。
- **`doc_sync`**（`on` / `off`）：控制节点收尾时是否派发文档同步。

## 测试档与验证（`test_tier`）

准备阶段从 `config list --cycle <cycle> --node <id>`（或 `config get test_tier --cycle <cycle> --node <id>` 与 `config get doc_sync --cycle <cycle> --node <id>`）读取 `test_tier` 和 `doc_sync`，随补充信息传给 Execute / Review / Fix（`light` 节点自己遵守）。

| 维度 | `full`（完整套装） | `minimal`（一切从简） |
|---|---|---|
| 是否写测试 | 新增逻辑补测试，**只锁不变量**（不锁公式、快照或实现细节） | **默认不写**；仅当「不验就会静默出错」时补，并说明拦截哪种静默错 |
| 保留什么 | 全套；超标时由维护通道插入维护节点 | 仅保留数值/精度对拍、跨源结构一致性、极难触发的路径 |
| 每轮验证 | 快档（改动文件对应的用例） | 项目约定的检查项 / 探针 / 跑一局 |
| 复审看缺测试 | 该补未补 → 记问题 | 缺普通测试放过；缺防静默错验证 → 记问题 |

- **验证分档**：每轮跑快档，收尾跑一次全量（均以项目文档为准；`minimal` 档不造测试套件）。快档慢得忍不了时走测试体检插件（`doctor` 查看对应插件与方法），不要靠多跑或少跑全量来绕。报告必须附实际命令与计数，`full` 档还需附**全量套件实测耗时秒数**，无证据视同未跑。
- 若 `spec.md` 与项目文档均未写验证命令，停手请用户回 `sw-route` 补齐。
- 若项目为 `minimal` 档而 cycle 配了依赖全量套件耗时的读数，上报矛盾并附上关闭命令：`config unset <旋钮名> --cycle <cycle>`（旋钮名从 `doctor` 的插件清单查，填读数槽名会被拒）。

## 文档同步（`doc_sync`）

- **`doc_sync = on`**：收尾第 1 步派发 Doc-sync subagent（使用角色卡 [`./doc-sync.md`](./doc-sync.md)，传给 subagent 时展开为绝对路径），**在工作树上跑**（`fork` 在 worktree，`off` 在主树），与写 `run.md` 并行。若本轮只有 `minor` 修复且修复只碰代码、不改公共名称或接口，也可与该轮修复并行。
- **`doc_sync = off`**：跳过文档同步，直接写 `run.md`。

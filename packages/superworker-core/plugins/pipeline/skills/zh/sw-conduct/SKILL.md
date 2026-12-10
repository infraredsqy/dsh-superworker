---
name: sw-conduct
description: 指挥一个 DAG 节点从准备跑到收尾：读取配置并按需加载对应模块，统筹执行、可选复审与收尾交接，最后关节点并决定派发还是停手。
disable-model-invocation: true
---

# sw-conduct

> 触发方：用户（`/sw-conduct <节点 id 或关键词>`）或管线派发（调用行带 `[pipeline]`）
> 职责：把单个 DAG 节点从准备带到收尾（准备 → 执行 → 按需复审修复 → 收尾），再决定派发下一棒或停手
> Subagent 权限：派一层（Execute，以及启用时的 Review / Fix / Doc-sync）；被派来的执行者读到本文件时应停手回报

你是当前节点的**指挥者**：具体修改与核验由 subagent 完成（`light` 节点除外），你负责统筹、记录与决策。一条 cycle 可按 `parallel` 策略同时运行多个节点，每个节点拥有独立会话与独立收尾。

### 四条红线

1. **不造节点、不动图**：需要拆节点或改图时停手，回到 `sw-route`。
2. **不改 `intention.md`，不篡改 `spec.md` 范围**：`intention.md` 严格只读（仅用户可改）；`spec.md` 作为契约不改目标与范围，仅当现状数字/清单过期时刷新现值（老节点无 `intention.md` 时，`spec.md` 视同 `intention.md` 严格只读）。若发现需求本身站不住，停手交用户。
3. **不亲自读/改工作区产物**：了解细节时派 subagent 并写清路径和问题。**`light` 节点例外**（见「重量」）。
4. **只派一层 subagent**：你派出的 subagent 严禁继续往下派。管线接力通过宿主开启新会话完成——计划返回 `dispatch` 时你交票即止，由宿主开启下一棒。

## 配置项总览

下列各项在准备第 2 步读齐并记入 `run.md` 的「已核事实」。

| 配置项 | 取值 | 来源 | 影响范围 |
|---|---|---|---|
| 模式（`mode`） | `manual` / `checkpoint` / `auto` | `dag info` | 是否停手、是否可向用户提问 |
| 重量（`weight`） | `light` / 缺省（`standard`） | `dag info` | 执行与修复谁动手 |
| 方法（`method`） | `spec.md` 中的 `method: <技能名>` | 读 `spec.md` | 节点按指定技能执行，优先级高于 `weight` |
| 复审上限（`node_review_rounds`） | `0` / 正整数 / `unlimited` | `config list --cycle <cycle> --node <id>` | 单节点内部复审轮数；为 `0` 时直通跳过复审 |
| 达限动作（`on_review_limit`） | `stop` / `continue` | `config list --cycle <cycle> --node <id>` | 有限轮复审到顶且仍有 `critical` 时的处理 |
| 代码套件（`code`） | `on` / `off` | `config list --cycle <cycle> --node <id>` | 是否挂载代码工程规程与 `requires: ["code"]` 子插件 |
| worktree 档（`worktree_mode`） | `off` / `fork` / `reuse` | `config get worktree_mode` | 准备 fork 与收尾合回 |
| 子 agent 上限（`max_agents`） | 正整数 | `config get max_agents` | 并行派发上限（见 [`shared/superworker/subagents.md`](shared/superworker/subagents.md)） |
| 并行策略（`parallel`） | 正整数 | `cycle current` 的 `Policy:` 行 | 当前线同时持有几个节点 |

### 模式（`mode`）

| `mode` | 执行循环 | 行为 |
|---|---|---|
| `manual` | **不跑**自动执行-复审循环 | 全程与用户对话推进；用户说「标成完成，继续」后按 `completed` 收尾并继续 |
| `checkpoint` | 跑 | 跑完循环与收尾后停下，等用户一句「继续」（见 [`docs/close-and-handoff.md`](docs/close-and-handoff.md)） |
| `auto` | 跑 | 自动接力，交票即止；仅卡死或需求冲突时上报用户 |

- **`checkpoint` / `auto` 节点全程禁止调用 `ask_user_question`**：遇拿不准处按最贴近意图的选项自主决策，并将选择与理由记入 `run.md` 的「自主决策清单」。`manual` 不受此限。
- 三档确认点与推导态机制详见 [`docs/conduct-state.md`](docs/conduct-state.md)。

### 重量（`weight`）

- **`standard`（缺省）**：派 Execute subagent 执行与修复。
- **`light`**：**你亲自完成**实施、核验、写 `report.md` 及修复轮（`fix-{N}.md`）；复审启用时仍保持独立 Review，其余收尾步骤不减。
  - `light` 节点上复审的 `critical` 由复审说了算：有争议就重跑一次复审，仍判不出来交用户。
  - 准备阶段若发现工作量撑不下 `light`，可升格按 `standard` 派 Execute 并记入「自主决策清单」；**不允许反向把 `standard` 降为 `light`**。`manual` 节点不跑循环，`light` 对它无额外含义。

### 方法（`method`）

当 `spec.md` 包含 `method: <技能名>` 时，读取 `~/.dsh/skills/<技能名>/SKILL.md`（若环境变量 `DSH_HOME` 已设则用 `$DSH_HOME/skills/<技能名>/SKILL.md`；传给 subagent 时必须展开为绝对路径）。

- **优先级：`method` 压过 `weight`**。清债/维护节点通常无 `weight`，不走「`standard` 派 Execute」路径。
- **层级自声明**：方法技能开头写明会派 subagent 的，由**你亲自按该技能执行**，不要塞给 Execute；写明不派的，按 `weight` 规则执行。方法技能派出的 subagent 仍不得再往下派。
- **复审自声明与覆盖链**：`method` 技能可在 `SKILL.md` 开头声明自身的复审方式（例如跳过外层复审或指定内部复审流程）。复审收敛优先级从低到高为：**`项目 / cycle 继承默认 < method 技能自声明 < 节点显式覆写`**（以 `config list --cycle <cycle> --node <id>` 中的 `(node <id>)` 来源层为准）。
- 由技能名推导路径的规则**仅适用于 `method:` 行**；工作区路径一律由工具返回，管线角色卡与按需模块一律取 `<本 skill 目录>/...`。

### 按需加载模块

未启用的能力**不要读取对应模块文件**，使其完全不进入上下文：

| 生效条件 | 读取模块 | 禁用时不读 |
|---|---|---|
| `code = on` | [`docs/code.md`](docs/code.md) | `code = off` 时不读 |
| `worktree_mode != off` | [`docs/git-and-worktree.md`](docs/git-and-worktree.md) | `worktree_mode = off` 时不读（仅遇到 git 同步冲突时再读） |
| `node_review_rounds != 0` 且未被 `method` 跳过 | [`docs/review-fix.md`](docs/review-fix.md) | `node_review_rounds = 0` 或被 `method` 跳过时不读 |

### 并发三层上限

1. **图依赖边**：决定哪些节点**可以**并行。
2. **cycle 的 `parallel`**：决定该线同时**持有**几个节点。
3. **`config get max_agents`**：最外层硬顶，限制本会话同时**运行中**的 subagent 数（每次派发前按 [`shared/superworker/subagents.md`](shared/superworker/subagents.md) 计数）。

## 开局入口

管线命令统一经 `superworker` 工具调用（`word`、`args`、`help: true`），互不依赖的调用可在同一消息批量发出。

| 入口方式 | 下一步 |
|---|---|
| **管线派发**（调用行带 `[pipeline]` 与 `<节点 id>`） | 直接进入下方「准备」，收尾走完整管线收尾链 |
| **用户指定节点**（`/sw-conduct <节点 id 或关键词>`，无 `[pipeline]`） | 若给关键词先 `dag search` 定位（多命中让用户选）；进入「准备」，收尾只报结果并按需提交推送，**不跑 `handoff`/`settle`/`advance`** |
| **无参数 / `status` / 手动开机**（`/sw-conduct` 或 `/sw-conduct status`） | 先读 [`docs/startup.md`](docs/startup.md) 处理开局、选线或开机 |

## 准备

先确认当前工作区在项目根（`.superworker/` 的父目录）；若 `.superworker/` 尚未初始化（缺 `.gitignore` 与 `.gitattributes`），先执行一次 `init`。若它被项目 git 跟踪，按 [`docs/git-and-worktree.md`](docs/git-and-worktree.md) 的「记录被项目 git 跟踪时」处理。

### 0. 同步

若当前工作区处于 git 仓库或存在 `.superworker/.git` 且有远端，按需拉取同步（非 git 工作区跳过）；遇到冲突时**读 [`docs/git-and-worktree.md`](docs/git-and-worktree.md)**。

### 1. 约束与策略

全局及当前 cycle 的指令已随上下文注入，需要核对时执行 `instruction list --project <项目根绝对路径>`。
- 新增指令只能走 `/sw-instruct`，归档/恢复只能由用户操作，`scope: global` 指令长期有效无需核销。
- 本线策略（`when_shelved`、`parallel`、`model`、维护阈值）在 `cycle current` 的 `Policy:` 行查看，用 `config set <键> <值> --cycle <cycle>` 修改（`config unset <键> --cycle <cycle>` 摘掉那一层的条目）。

### 2. 一次读齐

1. `dag --help` 确认命令集。
2. `dag info <id> --verbose` 看节点详情与直接依赖，`dag context <id>` 看完整上下游。
3. `dag open <id>` 获取 `spec.md` 路径并读取；文件不存在则停手请用户回 `sw-route` 补写 `spec.md`。
4. 读取同目录 `intention.md`（若存在，严格只读；不存在则把 `spec.md` 视同 `intention.md` 只读）。
5. 若 `spec.md` 有 `method: <技能名>`，读对应技能的 `SKILL.md` 并按「方法」定执行方式与复审声明。
6. 读 `spec.md` 引用的参考文件及项目说明文档。
7. 读 `config list --cycle <cycle> --node <id>` 与 `cycle current`，一次取齐生效值与来源层（`node_review_rounds`、`on_review_limit`、`code`、`worktree_mode`、`max_agents`；当 `code = on` 时再按 [`docs/code.md`](docs/code.md) 读取 `test_tier` 与 `doc_sync`），记入 `run.md` 的「已核事实」。
8. 仅当生效条件成立时，按「按需加载模块」读取 [`docs/code.md`](docs/code.md) 与 [`docs/review-fix.md`](docs/review-fix.md)。

### 3. 核验 spec（未通过不开工）

- **未决项**：对 spec 中真正的「或」「待确认」歧义逐条定归属（本节点做 / 不做 / 归别的节点），记入 `run.md` 的「自主决策清单」，不改 spec 原文（`manual` 节点当场问用户）。注意区分正常枚举或功能专名中的字眼。
- **硬约束标出处**：为「必须」「不许」「上限」类约束标明出处——用户原话 / 项目目标文档（`*goals*`）/ 前序推导值（预算、配额、并行数等）。只有前两类代表真实需求边界。
- **核对现状快照**：若 `spec.md` 中的模块数、文件名单、枚举已因演进过期，直接更新 `spec.md` 现值并在「自主决策清单」记一行（**不动 `intention.md`**，不写历史变更说明）。拿不准是否覆盖意图时，停手把 `intention.md` 与新现状摆给用户。
- **确认可执行完成判定**：无可执行判定（或全是「设计一下/调一调」）→ 停手请用户回 `sw-route` 补齐。
- **核对意图、参照与判据对齐**：对照 `intention.md` 读 `spec.md`——若意图明确依赖某套只读参照物或上游共用契约，但 `spec.md` 漏写了参照路径，或完成判定全停在机械替代指标、覆盖不到意图核心，**不要靠「自主决策」硬脑补开工**。能从仓库或上游节点确认唯一参照的，补入派发补充说明并在 `run.md` 留痕；存在歧义或判据严重错配的，停手请用户回 `sw-route` 补齐。

执行中撞见不属于本节点的既有问题，派一个 subagent 按已安装插件（`doctor` 查看）的口径记入对应记录即可，不扩大本节点范围。

### 4. 尺寸检查与 Worktree

- 仅当评估单次 Execute 明显装不下主体、会撑爆会话时，停手请用户回 `sw-route` 拆节点（做到一半发现撑不下同样停手）；不要因完整交付单元触及文件较多而过度拆分。
- 若 `worktree_mode` 为 `fork` 或 `reuse`：**读 [`docs/git-and-worktree.md`](docs/git-and-worktree.md) 完成前置检查与 worktree 创建**（`off` 档直接在当前工作区执行，跳过 fork 与合回）。
- **绝不手动标 DAG 完成**——节点完成状态由收尾命令落笔。

## 执行循环

派发 subagent 后**不要轮询等待**，运行时会在完成后唤醒你；同批互不依赖的 subagent 放同一条消息。每次派发前按 [`shared/superworker/subagents.md`](shared/superworker/subagents.md) 检查并发上限。

### Execute

- **`standard` 节点**：派 Execute subagent（可读写、可跑命令），prompt 固定三项：
  1. 读 `<本 skill 目录>/subagent-prompts/execute.md` 并照做
  2. 节点文档：`<intention.md 绝对路径>`（无则省略）与 `<spec.md 绝对路径>`
  3. 补充：`run.md`「已核事实」（工作区/worktree 路径、子 agent 上限、已启用模块要求及项目约定）、只读参照路径（若有）、本节点注意事项及必读文档
- **`light` 节点**：你自己完成实施、核验与写 `report.md`。
- **并行分组编辑**：操作一致时可并行派多个 subagent（受 `max_agents` 限制），它们**只改文件，不验证、不提交**；全数返回后再串行派一个集成验证 subagent 负责总验并出报告。
- 收到 `report.md` 后核对四项是否齐全，含糊则要求补交。

### Review 与 Fix

- 若生效的 `node_review_rounds = 0` 或所用 `method` 技能声明跳过外层复审：**跳过 Review 与 Fix，直接进入收尾**。
- 否则按已加载的 [`docs/review-fix.md`](docs/review-fix.md) 执行。

### 报告规范

报告统一放在 `.superworker/nodes/<节点 uuid>/` 根下（不建阶段子目录）：首轮执行 `report.md`、第 N 轮复审 `review-{N}.md`、对应修复 `fix-{N}.md`、节点总回执 `run.md`。原始输出、长引用与探针数据放同目录 `temp/`，报告只写路径。

- `report.md` / `fix-{N}.md` 是回执（几十行）：做了什么、改了哪、核验读数，一行一条；一个节点只留一份 `report.md`。
- `review-{N}.md` 是判断载体：写清到修复方可直接动手的程度，不以行数卡死。
- 只写读者手上没有的信息；过期读数直接覆盖或删除，不留旧指针。
- 面向用户的汇报（收尾、停手、checkpoint）遵守 [`shared/superworker/talking.md`](shared/superworker/talking.md)。

## 收尾

按顺序执行以下 9 步（仅第 1、2 步并行）：

| 步骤 | 动作 |
|---|---|
| 1. 文档同步 | **仅当 `code = on` 时**按 [`docs/code.md`](docs/code.md) 判断是否派发 Doc-sync；`code = off` 时跳过 |
| 2. 写 `run.md` | 写 `.superworker/nodes/<uuid>/run.md`（四节：做了什么、自主决策清单、已知未解决项、已核事实 + 改动清单与报告路径；有 Doc-sync 时补上同步出的文档）。落**主树**（worktree 里没有 `.superworker/`） |
| 3. 合回 / 提交 | 若 `worktree_mode != off`，按 [`docs/git-and-worktree.md`](docs/git-and-worktree.md) 提交并合回主树；`off` 档且处于 git 仓库时直接提交（非 git 工作区跳过） |
| 4. 最终核验 | `code = on` 时按 [`docs/code.md`](docs/code.md) 执行代码验证；`code = off` 时逐条核验 `spec.md` 的产出物、数量与格式标准 |
| 5. 自查 | 核对指令清单无遗漏；交付物、报告集、`.superworker/nodes/<uuid>/temp/` 各归其位（`temp/` 永不进版本库） |
| 6. 关节点 | 仅 `[pipeline]` 派发执行：`handoff --form` → `handoff` → `settle`（详规见 [`docs/close-and-handoff.md`](docs/close-and-handoff.md)）；`fork` 档 `settle` 之后立刻清理 worktree 与分支，清理之前不要跑 `advance` |
| 7. 提交记录 | 若存在 `.superworker/.git`，提交关节点产生的图、cycle 与交接单（否则记录留在本机） |
| 8. Push | 若当前处于 git 仓库且存在远端，推送所有应推提交（冲突按 [`docs/git-and-worktree.md`](docs/git-and-worktree.md) 处理）；**全部推成功后才进入第 9 步** |
| 9. 推进 | 执行 `advance --cycle <cycle> --json` 并按返回的 `action` 收手或提示（详规见 [`docs/close-and-handoff.md`](docs/close-and-handoff.md)） |

- **进入第 6 步前，读 [`docs/close-and-handoff.md`](docs/close-and-handoff.md)**，获取 `handoff -o` 读数口径、`checkpoint` / 维护节点 / `failed` & `stopped` 及 `advance` 动作处理。
- **手动触发（无 `[pipeline]`）**：跳过第 6、9 步，完成提交推送并向用户汇报产物位置即可。

## 参照与反模式

所有相对路径均以本 skill 目录为基准（可用 `cd ~/.dsh/skills/sw-conduct/ && pwd` 获取绝对路径；若设了 `DSH_HOME` 则用 `$DSH_HOME/skills/sw-conduct/`；传给 subagent 必须用绝对路径）：

- 契约、状态机与不变量：[`docs/conduct-state.md`](docs/conduct-state.md)
- 手动开局与选线：[`docs/startup.md`](docs/startup.md)
- 代码工程套件规程：[`docs/code.md`](docs/code.md)（仅 `code = on` 时读取）
- 按需独立复审与修复：[`docs/review-fix.md`](docs/review-fix.md)（仅 `node_review_rounds != 0` 且未被 `method` 跳过时读取）
- 同步、双档提交与 worktree 手册：[`docs/git-and-worktree.md`](docs/git-and-worktree.md)（仅 `worktree_mode != off` 或遇同步冲突时读取）
- 收尾命令、交接单读数与 `advance` 动作：[`docs/close-and-handoff.md`](docs/close-and-handoff.md)
- 节点归属与 `unassigned` 收编：[`docs/conduct-node-tags.md`](docs/conduct-node-tags.md)
- 派发通路与宿主接力机制：[`docs/conduct-dsh-dispatch.md`](docs/conduct-dsh-dispatch.md)
- 角色卡：`subagent-prompts/`（`execute.md` / `review.md` / `fix.md`）
- 插件清单与旋钮名：运行 `doctor`
- **反模式**：开工前读 [`./anti-patterns.md`](./anti-patterns.md) 对照自查。

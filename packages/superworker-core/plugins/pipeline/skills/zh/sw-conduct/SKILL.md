---
name: sw-conduct
description: 指挥一个 DAG 节点从准备跑到收尾：通过 config describe 读取配置并按需加载激活指南，统筹执行、附加阶段与收尾交接，最后关节点并决定派发还是停手。
disable-model-invocation: true
---

# sw-conduct

> 触发方：用户（`/sw-conduct <节点 id 或关键词>`）或管线派发（调用行带 `[pipeline]`）
> 职责：把单个 DAG 节点从准备带到收尾（准备 → 执行 → 按激活指南执行附加阶段 → 收尾），再决定派发下一棒或停手
> Subagent 权限：派一层（Execute，以及激活指南要求的角色或阶段）；被派来的执行者读到本文件时应停手回报

你是当前节点的**指挥者**：具体修改与核验由 subagent 完成（`light` 节点除外），你负责统筹、记录与决策。一条 cycle 可按 `parallel` 策略同时运行多个节点，每个节点拥有独立会话与独立收尾。

### 四条红线

1. **不造节点、不动图**：需要拆节点或改图时停手，回到 `sw-route`。
2. **不改 `intention.md`，不篡改 `spec.md` 范围**：`intention.md` 严格只读（仅用户可改）；`spec.md` 作为契约不改目标与范围，仅当现状数字/清单过期时刷新现值（老节点无 `intention.md` 时，`spec.md` 视同 `intention.md` 严格只读）。若发现需求本身站不住，停手交用户。
3. **不亲自读/改工作区产物**：了解细节时派 subagent 并写清路径和问题。**`light` 节点例外**（见「重量」）。
4. **只派一层 subagent**：你派出的 subagent 严禁继续往下派。管线接力通过宿主开启新会话完成——计划返回 `dispatch` 时你交票即止，由宿主开启下一棒。

### 模式（`mode`）

| `mode` | 执行循环 | 行为 |
|---|---|---|
| `manual` | **不跑**自动执行循环 | 全程与用户对话推进；用户说「标成完成，继续」后按 `completed` 收尾并继续 |
| `checkpoint` | 跑 | 跑完循环与收尾后停下，等用户一句「继续」（见 [`docs/close-and-handoff.md`](docs/close-and-handoff.md)） |
| `auto` | 跑 | 自动接力，交票即止；仅卡死或需求冲突时上报用户 |

- **`checkpoint` / `auto` 节点全程禁止调用交互式向用户提问的工具（不要挂起等待用户输入）**：遇拿不准处按最贴近意图的选项自主决策，并将选择与理由记入 `run.md` 的「自主决策清单」。`manual` 不受此限。
- 三档确认点与推导态机制详见 [`docs/conduct-state.md`](docs/conduct-state.md)。

### 重量（`weight`）

- **`standard`（缺省）**：派 Execute subagent 执行与核验。
- **`light`**：**你亲自完成**实施、核验、写 `report.md` 及激活指南要求的后续轮次；其他独立阶段与全部收尾步骤不减。
  - 准备阶段若发现工作量撑不下 `light`，可升格按 `standard` 派 Execute 并记入「自主决策清单」；**不允许反向把 `standard` 降为 `light`**。`manual` 节点不跑循环，`light` 对它无额外含义。

### 方法（`method`）

当 `spec.md` 包含 `method: <技能名>` 时，从宿主技能目录定位该技能的 `SKILL.md` 并读取（由原生技能提供器直接提供；传给 subagent 时必须使用绝对路径）。

- **优先级：`method` 压过 `weight`**。清债/维护节点通常无 `weight`，不走「`standard` 派 Execute」路径。
- **层级自声明**：方法技能开头写明会派 subagent 的，由**你亲自按该技能执行**，不要塞给 Execute；写明不派的，按 `weight` 规则执行。方法技能派出的 subagent 仍不得再往下派。
- **复审自声明与覆盖链**：`method` 技能可在 `SKILL.md` 开头声明自身的复审方式（例如跳过外层复审或指定内部复审流程）。复审收敛优先级从低到高为：**`项目 / cycle 继承默认 < method 技能自声明 < 节点显式覆写`**（以 `config describe --node <id>` 返回中的节点层来源为准）。
- 由技能名定位路径的规则**仅适用于 `method:` 行**；工作区路径一律由工具返回，激活指南路径直接取 `config describe` 返回的 `guides:` 块，本技能自带的文档与角色卡以本 `SKILL.md` 所在目录为基准解析。

### 并发三层上限

1. **图依赖边**：决定哪些节点**可以**并行。
2. **cycle 的 `parallel`**：决定该线同时**持有**几个节点。
3. **`max_agents`**（通过 `config get max_agents` 读取）：最外层硬顶，限制本会话同时**运行中**的 subagent 数（每次派发前按 [`../../../shared/zh/subagents.md`](../../../shared/zh/subagents.md) 计数）。

## 开局入口

管线命令统一经 `superworker` 工具调用（`word`、`args`、`help: true`），互不依赖的调用可在同一消息批量发出。

| 入口方式 | 下一步 |
|---|---|
| **管线派发**（调用行带 `[pipeline]` 与 `<节点 id>`） | 直接进入下方「准备」，收尾走完整管线收尾链 |
| **用户指定节点**（`/sw-conduct <节点 id 或关键词>`，无 `[pipeline]`） | 若给关键词先 `dag search` 定位（多命中让用户选）；进入「准备」，收尾只报结果并按需提交推送，**不跑 `handoff`/`settle`/`advance`** |
| **无参数 / `status` / 手动开机**（`/sw-conduct` 或 `/sw-conduct status`） | 先读 [`docs/startup.md`](docs/startup.md) 处理开局、选线或开机 |

## 准备

先确认当前工作区在项目根（`.superworker/` 的父目录）；若 `.superworker/` 尚未初始化（缺 `.gitignore` 与 `.gitattributes`），先执行一次 `init`。

### 0. 同步

- 若存在 `.superworker/.git` 且有远端，照常执行 `git -C .superworker pull --rebase`（记录仓库独立于项目主树）。
- 若项目本身是 git 仓库且有远端：先执行 `git fetch` 更新远端跟踪引用。**仅当主树无未提交的已追踪改动且无进行中的 git 操作时**才执行 `git pull --rebase`；若主树存在无关的未提交改动，**绝不强跑 `git pull --rebase`、绝不自动 stash/reset/checkout**——在 `run.md`「已核事实」中诚实记下实际基线 `HEAD` SHA 与相对上游的落后提交数（若有），直接从该已提交 `HEAD` 继续。
- 遇到合并冲突或合并驱动报错时，严禁自行乱合；若卡在 rebase 中途，先执行 `git rebase --abort`（记录仓库则 `git -C .superworker rebase --abort`）还原现场再上报用户。非 git 工作区跳过。

### 1. 约束与策略

若宿主已随上下文注入全局及当前 cycle 的指令，直接遵守（需要核对时执行 `instruction list --project <项目根绝对路径>`）；未自动注入的宿主先执行一次 `instruction list --project <项目根绝对路径>` 读齐生效约束。
- 新增指令只能走 `/sw-instruct`，归档/恢复只能由用户操作，`scope: global` 指令长期有效无需核销。
- 本线策略在 `cycle current` 的 `Policy:` 行查看，用 `config set <键> <值> --cycle <cycle>` 修改（`config unset <键> --cycle <cycle>` 摘掉那一层的条目）。

### 2. 一次读齐

1. 将互不依赖的查询放在同一消息中批量并发：

   | 查询项 | 命令 | 返回内容 |
   |---|---|---|
   | 节点信息 | `dag info <id> --verbose` | 标题、mode、weight、依赖 |
   | 上下游 | `dag context <id>` | 直接上游与下游 |
   | spec 路径 | `dag open <id>` | `spec.md` 绝对路径 |
   | cycle 策略 | `cycle current` | `Policy:` 行（`parallel` / `when_shelved` / `worktree_mode` / `model`） |
   | 节点配置 | `config describe --node <id> code test_tier doc_sync node_review_rounds on_review_limit worktree_mode` | 6 项生效值、来源层及激活指南 |
   | 会话配置 | `config get max_agents` | 对应生效值（一行） |

   按需点名查询本节点用到的配置项，避免无参调用 `config describe` 拉回全量旋钮（全量清单用于 `sw-route` 建图）。各配置项的详细语义见第 6 步加载的激活指南。
2. 读取 `spec.md`（若路径不存在，停手请用户回 `sw-route` 补写 `spec.md`）。
3. 读取同目录 `intention.md`（若存在，严格只读；不存在则把 `spec.md` 视同 `intention.md` 只读）。
4. 若 `spec.md` 有 `method: <技能名>`，从宿主技能目录读取对应 `SKILL.md` 并按「方法」定执行方式与声明。
5. 读 `spec.md` 引用的参考文件及项目说明文档。
6. 若 `config describe` 返回了 `guides:` 块，按绝对路径逐一读取并在整个执行过程中遵守（`guides:` 仅列出本会话需遵守的指南，不含 subagent 角色卡）；未列出的指南视为未启用，直接按核心流程推进。在 `run.md` 的「已核事实」中仅记录本轮特有的运行事实（worktree 路径、出口分支、验证读数、项目约定与已加载指南路径），**不要抄录 `config` 配置值**（配置以 `config` 实时查询为准）。

### 3. 核验 spec（未通过不开工）

- **未决项**：对 spec 中真正的「或」「待确认」歧义逐条定归属（本节点做 / 不做 / 归别的节点），记入 `run.md` 的「自主决策清单」，不改 spec 原文（`manual` 节点当场问用户）。注意区分正常枚举或功能专名中的字眼。
- **硬约束标出处**：为「必须」「不许」「上限」类约束标明出处——用户原话 / 项目目标文档（`*goals*`）/ 前序推导值（预算、配额、并行数等）。只有前两类代表真实需求边界。
- **核对现状快照**：若 `spec.md` 中的模块数、文件名单、枚举已因演进过期，直接更新 `spec.md` 现值并在「自主决策清单」记一行（**不动 `intention.md`**，不写历史变更说明）。拿不准是否覆盖意图时，停手把 `intention.md` 与新现状摆给用户。
- **确认可执行完成判定**：无可执行判定（或全是「设计一下/调一调」）→ 停手请用户回 `sw-route` 补齐。
- **核对意图、参照与判据对齐**：对照 `intention.md` 读 `spec.md`——若意图明确依赖某套只读参照物或上游共用契约，但 `spec.md` 漏写了参照路径，或完成判定全停在机械替代指标、覆盖不到意图核心，**不要靠「自主决策」硬脑补开工**。能从仓库或上游节点确认唯一参照的，补入派发补充说明并在 `run.md` 留痕；存在歧义或判据严重错配的，停手请用户回 `sw-route` 补齐。

执行中撞见不属于本节点的既有问题，派一个 subagent 按已安装插件（`doctor` 查看）的口径记入对应记录即可，不扩大本节点范围。

### 4. 尺寸检查、执行方式判定与中断恢复

- 仅当评估单次 Execute 明显装不下主体、会撑爆会话时，停手请用户回 `sw-route` 拆节点（做到一半发现撑不下同样停手）；不要因完整交付单元触及文件较多而过度拆分。
- **执行方式与中断/重跑恢复判定（无论 `worktree_mode` 取何值，本节始终适用）**：在 git 仓库中，结合 `git worktree list --porcelain` 与 `refs/heads/sw/<节点短 id>` 判断实际工作区状态（不要只看目录是否存在或旧 `run.md`）：
  1. **未开工节点**（无注册为 `.superworker/worktrees/<节点短 id>` 且挂在 `sw/<节点短 id>` 上的有效 worktree，且 `run.md`「已核事实」未记录本轮已按 `off` 开工）：严格采用 `config describe --node <id>` 返回的最新 `worktree_mode`。若为 `fork`，按已加载的 [`docs/git-and-worktree.md`](docs/git-and-worktree.md) 建树；并在 `run.md`「已核事实」中记下**本轮实际采用的执行方式**（重跑时覆盖上一轮的旧事实行；注意区分「本轮实际执行方式」与 `cycle current` 中的「当前配置」）。
  2. **中途改模式后的在跑节点恢复**：
     - **`fork → off`**：若 `git worktree list --porcelain` 显示本节点存在有效的已注册 worktree（`.superworker/worktrees/<节点短 id>`，分支 `sw/<节点短 id>`），**即便 `worktree_mode` 在中途被改成了 `off`，仍必须沿用该 worktree 完成执行、合回与 `settle` 后清理**。若因改为 `off` 导致 `config describe` 不再返回 `git-and-worktree.md`，请**主动直接读取本技能目录下的 [`docs/git-and-worktree.md`](docs/git-and-worktree.md)** 按 `fork` 规程收尾。
     - **`off → fork`**：若没有已注册 worktree，但本轮 `run.md`「已核事实」已记录本轮按 `off` 在主树开工（或存在进行中的主树改动上下文），**不要静默新建 worktree 丢弃主树上的半成品**——继续按 `off` 在主树收尾，或停手请用户确认。
  3. **重试残留 / 孤儿目录**：若当前配置为 `off` 但磁盘仍遗留该节点的旧目录或 `sw/<节点短 id>` 分支，或该目录未在 `git worktree list --porcelain` 中注册为有效 worktree，**既不静默沿用也不自动删除**——停手向用户汇报残留路径与分支，由用户确认继续复用还是先清理。
- **绝不手动标 DAG 完成**——节点完成状态由收尾命令落笔。

## 执行循环

派发 subagent 后**不要轮询等待**，运行时会在完成后唤醒你；同批互不依赖的 subagent 放同一条消息。每次派发前按 [`../../../shared/zh/subagents.md`](../../../shared/zh/subagents.md) 检查并发上限。

### Execute

- **`standard` 节点**：派 Execute subagent（可读写、可跑命令），prompt 固定三项：
  1. 读 `<本 skill 目录>/subagent-prompts/execute.md` 并照做
  2. 节点文档：`<intention.md 绝对路径>`（无则省略）与 `<spec.md 绝对路径>`
  3. 补充：`run.md`「已核事实」（工作目录绝对路径、已加载指南要求及项目约定）、当前 `max_agents` 上限（通过 `config get max_agents` 读取）、只读参照路径（若有）、本节点注意事项及必读文档
- **`light` 节点**：你自己完成实施、核验与写 `report.md`。
- **并行分组编辑**：操作一致时可并行派多个 subagent（受 `max_agents` 限制），它们**只改文件，不验证、不提交**；全数返回后再串行派一个集成验证 subagent 负责总验并出报告。
- 收到 `report.md` 后核对四项是否齐全，含糊则要求补交。

### 附加阶段

- 若 `config describe` 返回的激活指南要求在执行后运行附加阶段，按该指南的规则执行；若无此类激活指南或已被 `method` 跳过，直接进入收尾。

### 报告规范

报告统一放在 `.superworker/nodes/<节点 uuid>/` 根下（不建阶段子目录）：首轮执行 `report.md`、节点总回执 `run.md`，以及激活指南要求写入的各阶段报告。原始输出、长引用与探针数据放同目录 `temp/`，报告只写路径。

- `report.md` 等执行回执保持简洁（几十行）：做了什么、改了哪、核验读数，一行一条；一个节点只留一份 `report.md`。
- 只写读者手上没有的信息；过期读数直接覆盖或删除，不留旧指针。

## 收尾

按顺序执行以下 9 步（仅第 1、2 步并行）：

| 步骤 | 动作 |
|---|---|
| 1. 收尾前指南动作 | 若已加载的指南声明了收尾前动作，按指南执行；否则跳过 |
| 2. 写 `run.md` | 在主树写 `.superworker/nodes/<uuid>/run.md`（四节：做了什么、自主决策清单、已知未解决项、已核事实 + 改动清单与报告路径；若有第 1 步产物一并补入）。「已核事实」仅记录本轮运行事实（工作树路径、出口分支、验证读数、项目约定、已加载指南路径），不抄录 `config` 配置值 |
| 3. 提交 / 合回 | **按本轮实际采用的执行方式收尾**（而非重读 `worktree_mode`）：实际建了 worktree 的按 [`docs/git-and-worktree.md`](docs/git-and-worktree.md) 合回；未建 worktree 且处于 git 仓库（`off` 模式）的严格遵守下方「`off` 模式定向提交纪律」；非 git 工作区跳过 |
| 4. 最终核验 | 按激活指南与 `spec.md` 完成判定逐条核验交付物、命令读数与格式标准 |
| 5. 自查 | 核对指令清单无遗漏；交付物、报告集、`.superworker/nodes/<uuid>/temp/` 各归其位（`temp/` 永不进版本库） |
| 6. 关节点 | 仅 `[pipeline]` 派发执行：`handoff --form` → `handoff` → `settle`（详规见 [`docs/close-and-handoff.md`](docs/close-and-handoff.md)）；若激活指南要求 `settle` 后清理，务必在 `advance` 前完成 |
| 7. 提交记录 | 若存在 `.superworker/.git`，提交关节点产生的图、cycle 与交接单（否则记录留在本机） |
| 8. Push | 若当前处于 git 仓库且存在远端，推送所有应推提交。被拒（非快进）时，**仅当主树无未提交的已追踪改动且无进行中的 git 操作**才执行 `git pull --rebase` 再推；主树存在未提交改动时绝不强跑 `pull --rebase` 或自动 stash，直接停手报告本地提交 SHA 与已完成 `settle`（修好推送后执行 `advance --cycle <cycle>` 即可）。**全部推成功后才进入第 9 步** |
| 9. 推进 | 执行 `advance --cycle <cycle> --json` 并按返回的 `action` 收手或提示（详规见 [`docs/close-and-handoff.md`](docs/close-and-handoff.md)） |

- **`off` 模式（主树直做）定向提交纪律**（无论是否加载 `git-and-worktree.md`，在 git 仓走 `off` 模式时始终遵守）：
  - **严禁** `git add -A`、`git add .` 或 `git commit -a`；**严禁** stash / reset / checkout / 覆盖或顺手提交其他 Agent 和用户的未提交改动。
  - 开工或提交前若发现本节点需修改的文件**自身已有无关的未提交改动**（共享文件碰撞），停手上报用户，不强行覆盖或混编。
  - 提交前经 `git rev-parse --git-path <名>` 确认主树无进行中的 git 操作（`MERGE_HEAD`、`REBASE_HEAD`、`rebase-merge`、`rebase-apply`、`CHERRY_PICK_HEAD`、`REVERT_HEAD`、`BISECT_LOG` 均不存在）且 `git ls-files -u` 为空。
  - 仅对本节点新建的未跟踪文件执行 `git --literal-pathspecs add -N -- <new_files>`（intent-to-add：只占路径不暂存内容，其他 Agent 的普通 `git commit` 不会带入；`--literal-pathspecs` 防止 `shot[1].txt` 等含方括号路径被当成通配符）。
  - 严格按路径限定提交：`git --literal-pathspecs commit --only -m "feat: <这个节点做了什么>" -- <本节点全部改动路径>`（包含修改、删除、重命名的旧路径与新路径、以及 `-N` 新文件；路径较多或含空格/中文时，改用 `--pathspec-from-file=<nul清单> --pathspec-file-nul`）。若提交失败且此前用 `-N` 加过新文件，仅执行 `git --literal-pathspecs reset -- <new_files>` 清掉 `-N` 空槽（切勿跑裸 `git reset --`，不动磁盘字节）。
  - 事后核对 `git -c core.quotepath=false diff-tree --no-commit-id --no-renames --name-only -r HEAD` 与本节点预期文件集合一致。
- **进入第 6 步前，读 [`docs/close-and-handoff.md`](docs/close-and-handoff.md)**，获取 `handoff -o` 读数口径、`checkpoint` / 维护节点 / `failed` & `stopped` 及 `advance` 动作处理。
- **手动触发（无 `[pipeline]`）**：跳过第 6、9 步，完成提交推送并向用户汇报产物位置即可。
- **面向用户的停点沟通**：仅在需要人类介入或等待用户拍板时（`manual` 模式对话、`checkpoint` 停点、`auto` 遇到卡死或需求冲突上报）读取并遵守 [`../../../shared/zh/talking.md`](../../../shared/zh/talking.md)。`auto` 模式下派发 subagent 等唤醒、以及正常跑完收尾，无需读取 `talking.md`。

## 参照与反模式

本技能由宿主原生技能提供器直接提供：下方相对路径以本 `SKILL.md` 所在目录为基准解析（传给 subagent 时必须展开为绝对路径）；随环境或策略按需启用的附加指南，其绝对路径直接由 `config describe` 的 `guides:` 块给出：

- 契约、状态机与不变量：[`docs/conduct-state.md`](docs/conduct-state.md)
- 手动开局与选线：[`docs/startup.md`](docs/startup.md)
- 收尾命令、交接单读数与 `advance` 动作：[`docs/close-and-handoff.md`](docs/close-and-handoff.md)
- 节点归属与 `unassigned` 收编：[`docs/conduct-node-tags.md`](docs/conduct-node-tags.md)
- 派发通路与宿主接力机制：[`docs/conduct-dsh-dispatch.md`](docs/conduct-dsh-dispatch.md)
- 角色卡：`subagent-prompts/execute.md`
- 生效配置与激活指南：`config describe`；插件清单与诊断：`doctor`
- **反模式**：开工前读 [`./anti-patterns.md`](./anti-patterns.md) 对照自查。

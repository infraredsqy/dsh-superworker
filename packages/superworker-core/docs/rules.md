# superworker-core · 动手之前必读

> 这份文件装的是这个仓的**法**：硬边界、记录落盘的口径、语料与测试的规矩。
> 接口架构见 [api.md](api.md)，合并驱动见 [merge.md](merge.md)。只放「不知道就会写错」的条文；读数、一次性计划与报告不进来。

## 硬边界（由 `tests/guard.test.ts` 钉死，违反即红）

- 纯 TypeScript：源码树（`src/`、`tests/`）零外部运行时依赖（import 只许相对路径与 `node:` 前缀），不出现 `@deepseek-ai/*`，不打开会话、不联网。
- 本包没有 CLI、没有安装期脚本、包根没有 `bin/`；唯一的进程入口是 `sw-merge-ledger`（git 合并驱动只能靠进程叫）。
- 引擎不管仓库：工作树、分支、提交、合并与工作树状态由调用方或 agent 自己敲 git。注入的 `GitRunner`（`src/git.ts`）只用来询问 git 事实、读写合并驱动配置，以及在 `ledger.init` 需要时立 `.superworker/.git`。
- 「不起进程」暂定：管线宿主侧会照常起进程，执行只能经 `RecordOpenOptions.executor` 从外部注入。
- 私有包（`"private": true`），不发版；devDependencies 只许 `typescript`、`tsdown`、`vitest`。

## 记录

- 七种记录（节点、线、问题、交接单、会话档、指令清单与脑洞池）格式逐字节定死：核心五种的形状与词表以 `src/types.ts` 和 `src/words/` 为准，后两者住在各自插件目录；落点以 `src/paths.ts` 为准。记录与布局文件在任何平台都写 LF；给人读的文本产物（提示词、运行稿）随平台换行尾。
- 跨平台共享契约夹具在 `fixtures/cross-harness/`（自包含只读样例与零依赖校验器），由 `tests/cross-harness-contract.test.ts` 钉在运行时上；改记录形状、公共词表或控制面契约时必须同步，真身仍是 `src/types.ts` 与 `src/words/`。
- **谁拥有谁写，底座统一**：核心记录归引擎，问题池/`instruction`/`spark` 各自归属插件；记录底座（原子写、跨进程锁、时刻、落点、命令面骨架）与项目根解析（`projectRootOf`）只在引擎保留一份，插件通过宿主上下文 `ctx.base` 与 `ctx.projectRootOf` 复用，不各自再造。
- **写者唯一、锁不嵌套**：同一记录文件同一时刻只有一个写者（跨进程亦然），每种记录独立持锁；任何操作不得同时持有两把锁。
- **节点表只有一个读者**：`ideas.json` 的 `nodes` 表只由 `src/graph.ts` 的 `readNodeTable` 统一读出并归一，各动词、推线、设置链与插件均问这一处。
- 节点目录 `.superworker/nodes/<id>/` 由 add 立起、remove 带走（`dag split` 两件都做）：add 不立 `spec.md`（缺席即「要求还没写」），`run.md` 由派发准备立起。
- 并行档（`worktree_mode` 为 `fork`）：工作树 `.superworker/worktrees/<短 id>`、出口分支 `sw/<短 id>`；git 操作由 agent 自己执行，引擎不留记录也不做合回。

## 命令面

- **一个动词 = 一个操作**：`plan` 只读、`settle` 只收一单、`hold` 只认领、`dispatch` 只开会话、`handoff` 只写票；选项只塑形，永远不换操作。
- **预演是同一个动作减去效果**：`--dry-run` 只用于效果落在线外的 `dispatch` 与 `settle`（写零字节、不开进程）；记录内的读是 `plan` 与 `plan --after`。
- **声明了时机，就得给预演**：插件在 `offer`/`check` 旁提供 `offer_preview`/`check_preview`（同一判据，预演上下文能读、`run` 拒跑）；缺席时真时机照常生效，预演跳过并记 WARNING，`doctor` 列为提示。
- **组合只能是显式合成词**：`advance` = 认领 + 材料 + 会话；`close` = 结算 + 补槽；标准流程永远可用单动作拼出，合成词不新增语义。
- **状态归状态、单归单**：点名下一个用 `hold`，写约束用 `instruction`，审批检查点用 `dag approve`；读用 `plan`，写用对应写动词。
- **批量是同一个操作的 N 条**：同动作套在 N 条记录上时提供批量形状（无载荷收 id 列表，带载荷收行文件）。批量遵循「全量校验、单锁一次原子写、坏行拒整批、N=1 与单条逐字节一致」；互不依赖的不同词不进批量。

## 语料与测试

- `tests/fixtures/plan-tie-stable-order/` 是 `conductor-plan` 重放器的输入材料，由 `tests/helpers/corpus.ts` 统一铺台与对拍。
- 新增逻辑补测试且只锁不变量（锁行为、幂等性与事务性），不锁易变实现细节。引擎读写一律在临时目录进行，完整测试前后仓库根 `.superworker/` 稳定面哈希不变（活会话写入面由 `skipLiveFaces` 排除，`.git` 不入哈希）。
- 用户可见文案的断言钉**词柄与判据**：命令拼写、旗名、错误码、状态词与数据（计数、id）逐字钉为子串，句子其余措辞不整句全等；只有另一个消费方要逐字匹配的固定句（如 doctor 的固定提示句）才算契约整句钉，且钉法与句子常量放在一起。

## 文档

- **文档只写高层设计**：写设计意图、边界与反直觉取舍，不复述代码能直接看出的符号、字段或实现步骤；触及篇幅或行数约束时做抽象与删减，严禁合并段落或拉长单行绕过限制。
- 技能文本里写命令词必须带组名（写 `dag search`，不写裸 `search`）：技能是没有上下文的单页。
- 插件声明（`plugin.json`）是唯一权威：旋钮、读数、度量、命令与文件写在那里，文档只解释含义，不抄第二份。
- 路牌、指针与行号/叙事等通用文档纪律以仓根 [design-principles.md](../../../docs/design-principles.md) 为权威，此处不重抄。

## 快档命令

- `pnpm typecheck`（`tsc --noEmit`）、`pnpm test`（`vitest run`）、`pnpm build`（`tsdown`；Node 26+）
- 慢档：`SW_SLOW=1 pnpm test`（Windows pwsh 用 `$env:SW_SLOW='1'`），覆盖真 git 子进程与跨进程锁用例

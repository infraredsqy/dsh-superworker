# superworker-core · 动手之前必读

> 这份文件装的是这个仓的**法**：硬边界、记录落盘的口径、语料与测试的规矩。现状住在
> [api.md](api.md)（接口面）与 [merge.md](merge.md)（合并驱动）。
> 这里只放「不知道就会写错」的条文；读数、一次性的计划与报告不进来。

## 硬边界（运行期边界由 `tests/guard.test.ts` 钉着，违反即红）

- 纯 TypeScript：源码树（`src/`、`tests/`）不出现 `@deepseek-ai/*`，不打开会话、不联网。
- 进程面只有一个入口——`sw-merge-ledger`（git 的合并驱动只能靠进程叫它）；本包没有命令面：没有 CLI、没有安装期脚本、包根没有 `bin/`（调用它的那一层在包外）。接口面里写了它的产物与出口。
- 引擎不管仓库：工作树、分支、提交、合并、工作树状态、git 那边的锁与目录布局都不是它的事，那些 git 命令由 agent 自己敲。注入的 git（`src/git.ts` 只有形状）只用来问 git 自己的事实——这个目录在不在 checkout 里、`info/exclude` 落在哪、项目根在仓库根下哪一段——以及经 git 自己的命令做三件事：写、读配置里的两个合并驱动键，和给 `.superworker` 立它自己要的那个仓库（`ledger.init` 的 `ownRepo`：要才立，已经在场的一个字节不碰）。
- 「不起进程」这半是暂定的：管线宿主的半端会照常起进程。执行只能经 `RecordOpenOptions.executor` 从外面注入。
- 私有包（`"private": true`），不发版；零运行时依赖，devDependencies 只许 typescript、tsdown、vitest。

## 记录

七种记录（节点、线、问题、交接单、会话档、指令清单与脑洞池）在磁盘上的格式逐字节定死：节点、线、问题、交接单、会话档的形状与词汇以 `src/types.ts` 为准，指令清单与脑洞池的在各自的插件目录里；落点以 `src/paths.ts` 为准。记录与四份布局文件在任何平台都写 LF；给人读的文本产物（提示词、运行稿）随平台换行尾。

- 跨平台共享的契约夹具在 `fixtures/cross-harness/`：记录与 Sidecar 控制面契约的 JSON Schema、逐份对应的合成样本、公共词表与一个零依赖校验器。整个目录自包含、只读，外部仓库可整体收作对齐 `.superworker/` 磁盘格式与 Sidecar 控制面协议的契约样例。它不是第二份权威——磁盘记录的形状与词汇的真身仍是 `src/types.ts` 与 `src/words/`；`tests/cross-harness-contract.test.ts` 把夹具钉在运行时上，改记录形状、公共词表或控制面契约时两边一起动，契约测试红就是没同步。
- 记录归一个模块所有，谁拥有谁写：节点、线、交接单、会话档归引擎，问题池归问题池插件，指令清单归 `instruction` 插件、脑洞池归 `spark` 插件（后两者的形状、落点与词汇都在各自的文件夹里，引擎不读也不写）。记录的**底座**（字节格式、读、原子写、跨进程锁、时刻、记录目录的落点、项目设置原文的读、命令面骨架与它打印的两件文本）是引擎的一份（`src/jsonio.ts`、`src/ledgerlock.ts`、`src/clock.ts`、`src/paths.ts`、`src/plugins/verb-surface.ts`），插件的记录也走这一份——经 `ctx` 装配处交出的 `ctx.base` 取用；一个插件在自己的文件夹里解析命令行上点名的项目目录，同样只有引擎这一份答案（`src/paths.ts` 的 `projectRootOf`），经同一处装配交出的 `ctx.projectRootOf` 取用。插件走了接缝，storage 就只剩自己记录的落点、锁路径、词汇与字段读写——底座与目录解析两样都在引擎那边，这一层一个字都不留；不读这两格的插件照常工作。可判定的错误码在 `src/errors.ts`。
- 跨模块只守一条。**写者唯一**：同一个记录文件同一时刻只有一个写者，跨进程也一样——每种记录带自己的锁，池子的锁是 `.superworker/meta/issues.lock`、指令清单的是 `.superworker/meta/instructions.lock`、脑洞池的是 `.superworker/meta/sparks.lock`，与项目锁不同名、也不共用一把。
- **节点表只有一个读者**：引擎里 `ideas.json` 的 `nodes` 表只由 `src/graph.ts` 的 `readNodeTable` 一处读出并归一（缺席读空表、非节点记录的那格丢掉、顶层不是对象当场拒绝）——动词、推线、设置链、会话档与插件的图半端都问这一处，不各自再读一遍。
- 任何一次操作不得同时持有两把锁（不嵌套）。
- 节点目录 `.superworker/nodes/<id>/` 由 add 立起、remove 带走，`dag split` 两件都做（换上的节点照 add 立目录，旧节点连目录一起走）：add 只立目录、不立 spec.md（它的缺席就是「要求还没写」），run.md 由派发准备立起。
- 并行档（`worktree_mode` 为 `fork`）：工作树 `.superworker/worktrees/<短 id>`、出口分支 `sw/<短 id>`；那几步 git 由 agent 自己敲，引擎不留那几步的记录、不做合回、也不替它写判决。

## 命令面

- **一个动词 = 一个操作。** `plan` 只读（一个字节不写）、`settle` 只收一单、`hold` 只认领、
  `dispatch` 只开会话（材料不在盘上时顺手落——那是开它所需的准备）、`handoff` 只写票。选项只塑形：
  说哪条线、哪个项目、怎么回（`--json`）、用哪个路由（`--model`）、读哪一单的收尾
  预演（`--after`）、只走一遍不留效果（`--dry-run`）——选项永远不换操作。
- **预演是同一个动作减去效果。** `--dry-run` 只出现在效果落在线外的两个动词上：`dispatch`（起会话、
  烧 token）与 `settle`（写 path、标图、跑收尾缝）。它照走那个动作的门槛与判据，写零字节、不开进程，
  答案由引擎自己的读给出（`dispatchPreview` / `settlePreview`）。记录内的写不给这个旗标：它们的读就是
  `plan`，收尾的读就是 `plan --after`。
- **声明了一个时机，就得给那个时机的预演。** 插件实现在 `offer` / `check` 旁边交出 `offer_preview` /
  `check_preview`：同一条判据，预演的上下文能读、`run` 拒跑。没有预演的插件照常在真时机里生效，演练时
  被跳过并留一条点名的 WARNING；`doctor` 把这条缺口当提示列出，不当声明问题。
- **组合只能是一个名字就写着合成的动词。** `advance` = 认领 + 材料 + 会话；`close` = 结算 + 补槽。
  要按次序做几步就跑那个动词本身；标准流程永远可以用单动作拼出来（`plan` → `hold` →
  `dispatch`），合成词不新增语义。
- **状态归状态、单归单。** 点名下一个跑 `hold`，写约束跑 `instruction`，审批检查点跑 `dag approve`；
  收尾只管它自己那一单。读用 `plan`，写用那几个写动词，各有各的名字。
- **批量是同一个操作的 N 条。** 同一个动作套在 N 条记录上时，给它一个批量形状，
  而不是让调用方发 N 次：每条不带自己的载荷就收一个 id 列表（`hold <node…>`、`issue resolve <id…>`），
  每条带自己的载荷就收一个行文件（`dag add --from-file`、`issue add/update --from-file`）。
  判据是领域的原子单位：一把锁、一次原子写、一个聚合答案就是一批，一张票、一个会话、一条设置
  就不是。批量形状按同一把尺子写：先全量校验、再落一次写；坏行、认不得的依赖、成环都拒整批，
  一个字节不落。已知事实（`add` 的重复 id、`mark` 的未知 id）按词自己的口径逐行点名，不算坏行。
  N=1 与单条逐字节一致。互不依赖的**不同**词不进批量形状——那是调用方一条消息发几行的事。

## 语料与测试

- `tests/fixtures/plan-tie-stable-order/` 只是输入材料：`conductor-plan` 的重放器自检拿它铺台、对拍期望产物。
- 重放器在 `tests/helpers/corpus.ts`：铺台、对拍与那份输入材料的读取都从它走。
- 新增逻辑补测试，且只锁不变量：锁行为不变量与幂等 / 事务性，不锁易变的实现细节。测试都放 `tests/`；引擎操作（读写 `.superworker` 记录）一律在临时目录做，完整套件前后仓库根 `.superworker` 的哈希不变——守卫盖的是记录树的稳定面（`init` 落下的种子件与不属于已知面的字节）：活会话写入面由 `skipLiveFaces` 面排除，记录仓自身的 `.git` 无论哪个面都不入哈希。
- 守卫只看源码树的运行期边界：无 spawn、无外部依赖（import 只许相对与 `node:` 前缀）、不出现 `@deepseek-ai/*`、不开会话、不联网，命中即红。

## 文档

- 路牌只放「这一层有什么、什么时候看」，一行一条、一条一个意思、上限 15 行；文件清单、函数清单和读数归代码，目录的事归那个目录的路牌。
- 技能文本里写命令词必须带组名（写 `dag search`，不写裸 `search`）：技能是没有上下文的单页，裸词读的人不知道该落到哪个组。
- 一个事实只住一处：能现算的（读命令、读代码）不写进散文；改一次要动两处，那就是冗余。
- 不写变更叙事（「原来……现在……」），不写被否的方案与原因；git 就是档案室。文档里不写行号、不写章节号，指针单向。
- 插件的声明（`plugin.json`）是唯一权威：旋钮、读数、度量、命令与文件都写在那里，文档只解释它们是什么意思，不抄第二份。

## 快档命令

- `pnpm typecheck`——tsc --noEmit
- `pnpm test`——vitest run
- `pnpm build`——tsdown；Node 26+，用 pnpm 装依赖
- 慢档：SW_SLOW=1 pnpm test——真 git 子进程与跨进程锁那几组只在这一档跑（快档里呈 skipped；Windows pwsh 用 $env:SW_SLOW='1'）

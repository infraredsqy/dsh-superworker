# DSH 派发链（conduct 管线）

> 面向会话的操作指引见 [`close-and-handoff.md`](close-and-handoff.md)（收尾与 `advance` 动作）和 [`startup.md`](startup.md)（手动开局）。
> 本文件记录**设计原因**与**故障排查**，供定位派发问题时对照。默认路由下整条派发链仅涉及三个模块：面板接力（`src/host/relay.ts`）、原生会话启动器（`src/host/executor.ts`）与引擎派发入口（`packages/superworker-core/src/conductor.ts`）；路由旋钮 `dispatchHost` 指向外部宿主时，接力改走外部宿主适配器（`src/host/antigravity-adapter.ts`），完成通知经外部停止桥（`src/host/stop-bridge.ts`）送回同一个判定。不存在外部 spawner 脚本，也没有任何步骤拼接 CLI `argv`。

## 1. 会话由谁启动

**每种触发均由宿主自身在进程内执行：**

- **面板手动派发**：`dispatchCell`（`relay.ts`）在单次调用内完成三步——引擎 `conductor.dispatch` 按需落盘派发材料（仅在 prompt 尚未落盘时）、调用执行器接缝启动会话、确认会话成功创建后再写入 `started` 认领标记。
- **自动接力**：由 `turn/end`（一轮结束）与 `session/disposed`（会话离开宿主——崩溃、被停或上下文耗尽，`turn/end` 不会再有）两个事件触发，同样由宿主在进程内经同一个判定推进（引擎 `advance`：计划为 `dispatch` 时启动下一批会话，计划为 `wait` 时严格停止、不越权推进）。接力仅监听**本宿主自身创建的会话**（`dispatch` 返回时记入 `tracked` 表）。
- **外部会话的完成通知**：路由指向外部宿主时，会话开在别人的应用里，本宿主的事件总线不会有它的任何事件——接力特意不追踪这些会话，它们的完成只能经外部停止桥（`src/host/stop-bridge.ts`）回到同一个判定：一条路是带自签凭据的环回回调门（凭据、在册会话、`fullyIdle === true` 三关校验，后台任务未结束的中间停止一律忽略），另一条路是回调遗漏时的低频状态轮询兜底；两条路都把在册的节点 id 交给判定，且敲门除停止事实外还可携带应用自己的话——说明本轮为何结束的 `terminationReason`，与在门处截断的错误文本（空白折叠、512 字符）；门地址与凭据由发现文件 `.superworker/meta/stop-callback.json` 交给外部 hook 自取。

**唯一接缝是 `Executor`**：引擎只调用 `dispatch(request)`，自身从不直接创建会话。宿主将 `openNodeSession`（`executor.ts`）挂载到该接缝上，单次启动分五步：
1. 检测宿主是否提供 `agents` 服务（缺失则报错拒绝，明确指出缺失组件）。
2. 从记录目录读取该节点的 prompt（`<record>/meta/launch/<cycle>/<node>/prompt.txt`）。
3. 在对应工作区下创建 agent 与会话并关联到该工作区（仅传 `cwd` 创建的会话不会归入任何分组，会在面板中散落到「未分组」）。
4. 先注册本轮结束监听器，再将 prompt 作为首条指令送入会话。
5. 为该节点写入一条 `run` 备忘。会话 ID 由宿主生成（`session-<uuid>`），仅作面板导航寻址用，不对用户暴露。

**prompt 仅包含单行调用命令**（`prepare.ts` 中的 `promptTextOf`：`/sw-conduct <node-id> [pipeline]`），不含其他冗余信息。节点标题、spec 路径与收尾命令均由会话按需自查；用户指令也不拼进 prompt，而是由宿主随每轮上下文动态注入（无可见指令或关闭 `injectInstructions` 时不注入）。把动态信息拼进静态 prompt 只会制造过期副本。

## 2. 引擎与磁盘写入顺序

```
读取 started 认领 -> 插件派发闸 -> 落盘材料（仅 prompt 缺失时） -> executor.dispatch -> 写入 started
```

- **先读认领**：`conductor.dispatch` 首先检查该节点的 `started` 标记是否已落盘；若已存在，直接返回 `already_open`，不写任何文件，也不调用 executor。
- **后落材料**：若 prompt 已在盘上则跳过准备；否则由 `prepareDispatch` 写入 prompt 与本轮 `run.md`（`run.md` 独占创建，已存在则保持不动）。标准流程中，`hold` 只写认领，材料统一在 `dispatch` 阶段落盘。
- **最后写认领**：仅在会话确认创建成功后才写入 `started`。若此时写盘失败，按严重事故处理：会话已启动但磁盘无记录，调用直接抛错并附带会话 ID，提示「再次派发将启动重复会话」。
- **派发闸前置**：插件可在派发时机拒绝启动，理由逐条记入 `dispatch_blocked`。被拦截时不落盘 prompt、不开会话，上一步已钉住（`hold`）的节点保持原状，仍留在该 cycle 手里。
- **顺序代价**：一旦 `started` 落盘，`plan` 即视该节点为运行中，永不重复派发。因此「先确认可开、再落认领」必须由启动侧保证；无 opener 进程的行为见下一节。

## 3. 无 opener 进程：零写入原则

引擎命令层（`answer()`）中涉及拉起会话的命令都会先检查**当前进程是否具备启动会话的能力**（`io.openerAvailable`，由调用方通过 `sessionOpenerAvailable()` 传入，排练模式下恒为真）。`settle` 不启动会话，不受此检查影响。

- **`dispatch <cycle>`**：先逐节点读取磁盘上的 `started` 标记，已存在则记为「已启动」；仅对尚未启动的节点继续。若确认当前进程无 opener，**在进入引擎前直接拒绝**：返回退出码 `2`，不写任何字节，并在提示中说明应通过面板（超级工坊）派发、prompt 预期落盘位置以及面板派发时会负责落盘材料，同时给出人工补救的两条路径（在面板点击派发，或新开会话粘贴调用行）。若无可派发节点，则提示已启动的节点不会重复派发。
- **`advance`**：正常输出计划并钉住节点，但不落盘材料（材料归派发步骤），启动阶段仅在结果中写入 `spawn_error`，不认领任何节点、不进入引擎。这样可避免占位 opener 在写完认领后才报错，留下「已标记运行、实际无会话」的僵死状态。
- **`settle <node>`**：仅记录步骤、更新节点状态并执行收尾插件接缝，不写 prompt、不开会话。这正是技能将收尾拆为 `settle` 与 `advance` 两条命令的原因：前者把步骤落进记录，后者负责钉住、落材料与派发。

**排练模式（Dry Run）**：当环境变量 `DSH_CONDUCT_SPAWN_DRY_RUN` 不为空且不为 `0` / `false` / `False` 时，`engine.mjs` 会向引擎注入 `SimulatedExecutor`：走完完整调用链并返回模拟会话 ID `sess-N`，但不真实创建会话，也不落盘 `started`。排练不会在磁盘留下需清理的痕迹，演练完成后可直接执行真实派发。

**宿主侧同样遵循该开关**：排练模式下原生 opener 不创建 agent，返回 `host: "drill"` 且不含会话 ID（接力因此不会将其纳入追踪），同样不写认领，无需任何回滚。

## 4. 派发链的失败模式与排查

- **启动被拒**：`openNodeSession` 的每次拒绝都返回错误码与说明（如 `no-session-service`、`prompt-missing`、`open-failed`）。executor 抛错时，引擎不写 `started`（材料可能已落盘）、不改记录，错误原样透传：面板按钮直接展示给用户，自动接力仅记一行 warn 日志而不向事件总线抛异常。
- **会话已开但认领未落盘**：引擎抛错并给出会话 ID，提示先补写认领。此时盘上有 prompt 但无 `started`，下一次派发会重复拉起会话——应按错误提示补写认领，或撤销后重来。
- **会话已死但认领仍在**：`started` 是唯一的「已启动」依据，`plan` 不会再次派发。恢复路径：执行 `cycle retry <cycle> <node> --drop`（同时撤销认领与旧交接票），再 `hold <node> --cycle <cycle>`，最后 `dispatch <cycle>`——这是除一种情况外所有死亡的人工走法：外部路由上由应用自己报为以 `ERROR` 结束的轮次，改走下文接力的有界恢复链。
- **外部路由的线停着不动**：外部会话不上事件总线，完成只走停止桥。先看宿主日志里的 `external stop` 行——会话未在册、`fullyIdle` 不是 `true` 都会被忽略并各留一行说明，凭据不符则被门直接拒之门外（不留日志）；回调门没起来时低频轮询仍会兜底推进，轮询探针先问 Sidecar 注册表（发现文件在、pid 活、健康探针过才成立；401 记 unreachable，`stopped` 才读作 gone，`failed` 不算完成——读不出原因的轮询绝不伪造完成），Sidecar 读不了再走原 hub 发现链；两条路都沉默才需要人工介入。
- **外部路由的报错轮次**：门在停止事实之外还读应用自己的 `terminationReason`，且只有 `ERROR` 一个词会启动恢复——那是环境性死亡（区域、代理、配额），下一次尝试可能就成了；并且只在计划仍说 `wait` 时：收尾了格子的轮次照常推进，任何上游词都不会重开已关闭的格子。这些词只有回调门的敲门能携带——轮询那边读到的只有状态词（Sidecar 的会话状态或 hub 的 runState）。恢复链每次通知只走一格，且按格子跨通知有界：先按原模型重派至多 `antigravityErrorRetryLimit` 次（出厂 2），再按 `antigravityFallbackModels` 逐个切换、各一次（Antigravity 原生模型 ID，如 `flash`；出厂为空），每步之前先等 `antigravityErrorBackoffMs`（出厂 2000 毫秒，刻意压在 hook 自身五秒超时之下）；清单耗尽后，该格子改开在本宿主自己的 DSH 适配器上——恢复链的最后一档，在 antigravity 路由上永远在位。每个格子各自记着自己用掉的重派次数与换过的备选模型，这份记录永不清零，所以一个持续坏掉的上游至多被重派「重试上限 + 备选模型数」次，此后的每次 `ERROR` 通知都直接走本地兜底。其余一切原因——预算闸 `TERMINAL_CUSTOM_HOOK`、`MAX_INVOCATIONS`、更新的应用编出的任何词——只观察、只判定，绝不重试。线的状态从日志读：每条带原因的通知留一行 `external stop`（`terminationReason=… retriable=yes|no` 外加截断后的错误摘要），恢复的每一步都记在 `dispatch relay recovery` 名下。三个设置都宽松读取——本构建读不出的值一律回出厂值。
- **外部路由的通道选择**：open/wake/status/stop 四动词先问 Sidecar、再问 hub。Antigravity 插件自带的 Sidecar 在控制面开始监听时写机器本地的 `sidecar-discovery.json`（pid、环回端口、bearer token、协议版本；启动原子写入、退出时删除），适配器按「文件形状 → bearer token → pid 存活 → `GET /health`（带 token，envelope `ok` 且 pid 一致）」校验通过才认定 Sidecar 存活：open 经控制面注册项目并建会话，wake/status/stop 走其会话端点（含 hub 从未承载过的受控取消），`usage` 仍读 brain transcript、与通道无关；状态读数带 `channel`（`sidecar` / `hub`）诊断字段，仅诊断用。发现文件缺失、畸形、pid 已死或健康探针失败一律平滑降级原 hub 通道，行为与从前一致；鉴权失败（文件无可用 token、控制面答 401）当场明确报错，绝不静默改走 hub——鉴权是唯一不降级的跳过。
- **外部路由遇上应用离线**：Sidecar 存活时应用离线（hub 不在）不挡开局——会话经控制面创建。仅当降级走 hub 路时才轮到旧语义：面板设置 `antigravityLaunchCommand`（出厂为空）未填时，离线派发当场拒绝并提示先启动应用；填了整条启动命令则接力以隐藏窗口拉起应用，并在有界就绪轮询（上限一分钟，每两秒重走一遍完整的发现校验链）内等 hub 存活，就绪即照常开局——超时或命令本身拉起失败，都携带最后一次发现理由当场拒绝。外部路由的派发迟迟不回，先怀疑是这段就绪轮询而非挂起。
- **外部路由的派发权限预检**：建会话之前——以及向既有会话投递 rework 消息之前——适配器都会经应用自带的 `agentapi get-conversation-metadata` 读取生效的 `commandExecutionPolicy`。`open` 读的是发现校验链已点名的那条会话（新会话继承的是人的预设，此刻还不存在自己的会话），不增加第二次请求；`wake` 问的是目标会话自身的 metadata，即确切事实。适配器认识为无人值班的策略（`TURBO`；这份词表是唯一的扩充点）静默放行；其余非空策略词先在宿主日志里以一条结构化 `warn` 行点名，再按面板设置 `antigravityApprovalHandling` 处置：`warn`（出厂值）照常派发，`refuse` 在任何会话或消息存在之前就按名拒绝派发。读不出有效策略可判的读数——键缺失、机器记为「无显式策略」的空词、查询失败、CLI 不在——在**两种**处置下都告警并安全降级放行：预检拦得下的只有明确的审批型策略，其余读数都化作日志里的一行提示，派发照常往前走。Sidecar 通道没有可问的策略路——预检按既有「读不到即安全放行」语义告警（warn 行点名 `channel=sidecar`）并放行；hub 通道的预检行为零变化。
- **派发被 `approval-required` 拒绝**：目标会话的策略要求人工审批命令，而管线永远答不上来。把会话（或人的预设）切到无人值班策略，或把 `antigravityApprovalHandling` 设为 `warn` 照常派发；该拒绝与任何其他启动拒绝同路呈现（手动派发由面板按钮展示，自动接力只记一行 warn）。
- **rework 文本原样送达**：Windows 上的隐藏窗口 CLI 路会先读一次应用的 `.bat` 包裹、直接 spawn 它点名的可执行文件（包裹里的固定词在前），argv 转义仍是 Node 自己的——文本里的 `%` 词不会被展开，多行指令也能活下来；形状认不出的包裹才退回带引号的 `cmd.exe` 路。
- **双线并行撞锁**：另一条运行中的 cycle 可能正在同一工作树上执行 git，写操作遇到 `index.lock` 属于瞬时冲突。等待数秒后重试同一命令，若重试两三次仍未释放，立即停手交由用户处理——锁文件属于存活进程，严禁手动删除。
- **排查顺序**：面板看不到会话 → 检查会话挂载的工作区；按钮派发被拒 → 阅读返回的 `detail` 字段；因缺少 opener 被拒 → 说明当前进程本身不具备拉起会话的能力，与配置无关。

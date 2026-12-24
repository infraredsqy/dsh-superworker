# superworker-core 接口架构与设计契约

> 本文只阐述接口层的**职责划分、设计意图与关键不变量**。
> 精确的导出清单、TypeScript 签名、字段定义、错误码枚举与词面参数，以源码与 `--help` 为唯一权威：`src/index.ts`（出口）、`src/types.ts`（记录与返回类型）、`src/errors.ts`（错误码）、`src/words/`（词表）。

## 入口、句柄与词面

- **`open(root, options?)` 交回记录句柄**：形状为 `{ root, ledger, conductor, config, sessions, locations }`。**动作路径即 API 路径**（如 `ledger.dag.add`、`conductor.settle`），全部命名空间均为真实现、无桩。
- **依赖按边界注入，不隐式依赖环境**：
  - `RecordOpenOptions.executor` 是外部执行的唯一注入点；缺席时 `conductor.dispatch` 直接抛错且不落盘。
  - `git`（`GitRunner`）不挂在句柄上，由 `ledger.init` / `ledger.register` / `conductor.doctor` 按次传入；未传则跳过问 git 的部分，不判红。
  - `homeDir` 与 `pluginsDir` 在句柄上统一解析（点名优先于环境变量，再落回缺省），保证测试与宿主沙盒隔离。
- **`locations` 收敛落点拼法**：`RECORD_DIR_NAME`（`.superworker`）与 `SIGNALS_DIR_NAME`（`signals`）集中由 `src/paths.ts` 导出给宿主半端，避免多处硬编码。
- **唯一进程入口 `sw-merge-ledger`**：git 合并驱动只能以独立进程拉起，这是包边界上唯一保留的 `bin` 入口，只负责转发 `argv` 与退出码，不含合并规则。
- **词面唯一应答口 `answer(argv, io)`**：输入命令行与 `WordsIO` 接缝（替代隐含的 `cwd`、`stdin`、执行器与宿主会话身份），返回 `{ code, stdout, stderr }`。退出码分层：`0` 成功，`1` 一般运行拒绝，`2` 用法错误或 `plan`/`settle`/`advance` 遇坏盘拒绝，`3` 词开始后开会话失败（含 `dispatch` 遇坏盘）。
- **`projectRootOf` 统一认主树**：遇到 linked worktree（`.git` 文件指向主树）时自动回溯到含 `.superworker/` 的主树，使 worktree 会话与主树会话读写同一份记录；宿主半端与插件上下文 `ctx.projectRootOf` 共用这同一份实现。

## `superworker.ledger`（记录、图、线与迁移）

### `init` 与 `register`

- **记录不进项目仓库**：布局固定为 `.superworker/` 站在项目外、靠 `info/exclude` 排除。若 `.superworker` 已被项目 git 跟踪，直接拒绝并引导咨询 agent 处理；`.superworker/.git`（`ownRepo`）只建不删，重跑幂等。
- **底线先落，附加件 fail-soft**：四份布局文件（`.gitignore`、`.gitattributes`、`AGENTS.md`、`config.json`）在任何环境都先落；无内容需写时不取记录锁。`ownRepo`、`info/exclude` 与合并驱动注册作为附加件，失败只记 `warnings`、不回滚底线。
- **起手预设出生即解绑**：新立或 `force` 重置 `config.json` 时，按 `--preset` 或全局 `starter_preset` 写入初始预设字段；此后与全局预设解绑，重跑 `init` 或改全局均不回溯覆盖。

### `dag`（节点与依赖图）

- **单动作与批量语义严格对齐**：`addMany` / `link` / `split` 先做全量校验（含行内可选节点层 `config` 经合并旋钮注册表校验，口径同 `config.set`）与内存连边（坏行、非法配置、悬空依赖、成环即拒整批，零字节落盘），再单锁一次落盘（各节点 `config.json` 随批原子写入并在失败时整批回滚）；`addMany(..., { cycle })` 先解线再落图后染色，保证不产生指向图外的悬空引用。
- **`dag rm` 与 `dag split` 是双表原子事务**：两者同时修改 `ideas.json` 与 `state.json`，在同一把记录锁内先做字节快照再先后落盘（`split` 只许替换未开始的节点，继承其上下游与状态，新节点顶替原节点在所属线 `nodes` 子图中的位置）；任一步失败按快照回滚，节点目录仅在双表落定后删除。
- **图上读法**：`list` 与 `conductor.next` 共用同一份 `graph` 排序（紧急×重要）；长列表超过 `LONG_RESULT_LIMIT` 时在尾部附续查指针，绝不静默截断。

### `cycles`（工作线）

- **显式染色与认领分离**：一条线记录持有 `nodes`（显式染色子图）、`holding`（当前认领）与 `path`（只追加的历史步）。**一个未完成节点同一时刻只归属一条线**（由 `nodes` 与 `holding` 双重互斥保证）；已交付节点拒绝再认领或染色。
- **状态全部派生不落盘**：运行态、等待态、暂停态与归档态均在读侧即时算出。`nodes` 子图全部交付且 `holding` 为空即读作已归档，归档线拒绝派发直至显式染入新工作；历史残留的 `status`/`tags` 等废弃字段读侧静默跳过。

### 旧目录与迁移

- **旧名收敛于 `src/legacy.ts`**：全树仅此一处知晓旧记录目录名；`doctor` 与 `migrate` 共用 `migrationPreconditions` 做前置校验（任一命中即拒且不动盘）。
- **跨边界数据不越权**：`migrate` 负责目录改名、`info/exclude`、`.gitattributes`、重注册与复制旧 home 配置；插件自有记录内的路径改写（如问题池 `plan_path`）通过 `plan_paths_moved` 缝交回插件自己的写者与锁处理。

## `superworker.config`（四层解析链）

- **覆盖链**：`node → cycle → project → global → builtin`。`set`/`unset` 必须显式点名一层（绝不为不存在的线/节点造层）；`get`/`list` 向上聚合，`routes` 以外的标量由窄层整格覆盖宽层。
- **写侧严格、读侧容忍**：`set` 遇未知键、不允许的层、非法值或非项目目录立即拒绝（`RecordError`）；读侧遇配置文件中残留的未知键、错层键或不合法值静默跳过并继续回退，但文件损坏或顶层非对象仍报错拒绝。
- **`count` 的三态语义**：`0`（显式不触发）、`unlimited`（显式无上限）与 `unset`（本层未说话，回退下层）互不为别名；旋钮声明可通过 `floor` 抬高下限。
- **`routes`（`model`）按宿主分键合并**：各宿主的模型 ID 互不相通，因此 `routes` 是唯一不整格覆盖的种类（核心的 `model` 与插件自带的 `*_model` 一族同属这类）——窄层只改点名宿主的条目，其余宿主继续沿用宽层；读数 `sources` 相应按宿主记录来源层。
- **模型与思考强度绑定成同一组选型**：每宿主的条目是「模型 + 可选思考强度」的绑定体，条目整条替换。窄层重述模型而不带强度，即为「该模型用自身默认强度」——旧模型的强度绝不跨模型携带（便宜模型配的高强度不许静默落到贵模型上）；不带模型的孤立强度在写侧拒绝、读侧跳过。链上未落值的宿主整套跟随宿主自身默认（含默认强度）。

## `superworker.sessions`（本机会话档）

- 会话 ID 属于本机佐证（`.superworker/meta/sessions/<节点>.json`），不跨机同步。
- **读侧容忍、写侧幂等**：单档缺失或损坏读作空档（不拖垮 `list`）；`note` 在项目记录锁内合并去重，同一会话已存在时返回 `false`，避免宿主重试写出重复条目。
- **保留宿主标识**：读写保留非空 `host` 字串，缺失或非法值回落 `'dsh'`；`note` 未显式指定宿主时沿用 `open` 的 `drivingHost`（缺省仍为 `'dsh'`）。

## `superworker.conductor`（流水线推线与预演）

- **职责正交拆解**：
  - `next`：只读规划，零写盘、不持锁。派生 `ready`/`running`，停手点仅由节点 `mode`（`checkpoint`/`manual`/`auto`）与线策略 `when_shelved` 决定，不设额外数字计数停点。
  - `settle`：单锁内严格串行四步——(1) 校验 `holding` 与非 `pending` 交接单并落 `path`/图态；(2) 询问 `close` 插入插件（新节点挂在下一候选之前并染色进当前线；若发生插入则本轮结束）；(3) 仅当子图清空且手空时询问 `cycle_drain` 插入插件；(4) 仍为空则线读作归档。
  - `dispatch`：按序执行「读 `started` 记号（已存在即幂等返回 `already_open`）→ 查线调度闸与插件 `block` 门 → 补写缺失的启动材料 → 调 `executor.dispatch` → 最后落 `started` 记号」。`started` 落盘前若 executor 失败则零副作用；若 executor 已开会话而 `started` 落盘失败，则报错附带会话 ID 告警。
  - `close` / `advance`：分别为「`settle` + 补槽」与「补槽 + 落材料 + 开会话」的显式合成词，不新增底层语义。
- **预演与真执行同源**：`settlePreview` / `dispatchPreview`（对应 `--dry-run`）复用同一套门槛、判据与插件 `*_preview` 缝，写零字节、不开会话（插件 `block` 理由作为数据返回，线调度闸照常抛错）。
- **体检与插件命令路由**：`doctor` 对插件声明、实现入口与四格记录状态做严格校验并产出诊断；`answer` 遇到核心词表外的命令先问一遍插件装配，转交 `pluginCommand` 在本进程内执行。

## 插件契约

- **纯数据声明 + 闭集校验**：每个插件是插件目录下的独立文件夹，含 `plugin.json`（声明旋钮、读数、度量、命令、指南、`requires` 前置依赖与 `merge.strategy`）及 `impl.mjs`。装载只读声明不执行代码。
- **时机门与预演成对**：支持 `close/insert`、`cycle_drain/insert` 与 `dispatch/block` 三种时机组合；实现需在 `offer`/`check` 旁提供 `offer_preview`/`check_preview`。
- **插件路由三旋钮与离线三档**：自动插入型插件可声明 `*_host` / `*_model` / `*_on_offline` 三个专属旋钮（`*_model` 为 `routes` 种类，按宿主分键）——后缀即契约，核心不点名插件；未声明三旋钮的插件（锚点绑定型，如验收）落地路径不变。收尾与排空在插入前按「节点手动覆写 > 插件专属 > 线与项目通用 `host`/`model` > 驱动宿主默认」解析路由，通用一对不带节点层读取（被关的节点对被插入的节点没有发言权）；仅非空覆写写进新节点自己的 config.json，其余交还解析链。目标宿主离线时按声明策略三选一：`skip` 放弃本次插入、主线照走，`fallback` 回落驱动宿主并只为驱动宿主重解模型（离线宿主的模型 ID 绝不跨宿主携带），`wait` 照常插入等待；skip 与 fallback 各留一行可识别 WARNING 走既有 warnings 通道。离线判定经宿主预检缝（与 `conductor.preflight` 同一来源），未接探针时不问离线、按原样落地。
- **降级事件走独立有界数据面**：skip/fallback 除 WARNING 行外另落一份机器本地的单槽记录（按线与插件一槽、覆盖写不追加，重复只涨计数与刷时刻；同插件同线下一次干净落地即自动清除，另有显式读取与按槽清除原语）。字段封闭、只装结构化事实，不装任何自由文本；降级不是派发故障，绝不混入 relay-fault。
- **前置门与静默跳过**：`requires` 按祖先链传递校验（带环检测）；前置未安装、损坏或开关关闭时，本插件整轮静默跳过而不报错。
- **运行时容忍、体检严格**：坏插件在运行时降级为 WARNING 跳过，不阻断主流程；`doctor` 则逐项显式报错。
- **共享底座不越界**：插件通过宿主上下文 `ctx.base` 复用引擎的原子读写、记录锁、时刻、落点、命令面骨架及 `readGraph` / `readCycles`，通过 `ctx.projectRootOf` 解析项目根，不直接解析核心记录文件。

## 执行者接缝、开关、错误码与记录归属

- **执行者接缝**：`Executor.dispatch(request)` 的 promise 在会话**已打开**时即返回，节点产出通过 `signals/` 交接单回传并由 `settle` 结算；`SimulatedExecutor` 供测试与演练复用（`dryRun: true` 时不真正开会话、不落 `started`）。
- **运行时开关**：环境变量（`SUPERWORKER_HOME_DIR`、`SW_DOORS_DIR`、`SUPERWORKER_PLUGINS_DIR`、`DSH_CONDUCT_SPAWN_DRY_RUN`、`DSH_CONDUCT_MODEL`、`DSH_SESSION_ID`）在**每次调用**时现读不缓存，优先级恒为「显式选项 > 环境变量 > 出厂默认」。
- **可判定错误码**：调用方判定错误只读 `RecordError.code`（全集见 `src/errors.ts`），绝不解析 `message` 文案；OS 级磁盘错误保留 Node 原生 `code`。
- **七种记录归属**：节点、线、问题、交接单、会话档的类型与落点由 `src/types.ts` 与 `src/paths.ts` 定义；指令清单归 `instruction` 插件、脑洞池归 `spark` 插件，引擎源码树不感知后两者的具体字段与词表。时刻统一采用 UTC `Z` 后缀（微秒形与秒形按记录种类区分，见 `src/clock.ts`）。
- **机器本地旁路记录有界**：`relay-fault` 由一个写者统一落盘——核心 `advance` 的派发失败路径与宿主中继共用它，可见性不系于某一个宿主进程；`detail` 落盘前压平单行并硬截断，多行堆栈与超长文本进不了记录。

# superworker-core 接口面

这份文件是本包接口面的唯一参考。名字与签名已经冻结，不另行改名；改动要先过指挥者。

- `open(root, options?)` 交回一个记录句柄，里面是 `ledger` / `conductor` / `config` /
  `sessions` 四个命名空间；`options` 的形状是 `RecordOpenOptions`。
- `RecordOpenOptions { executor?: Executor; homeDir?: string; pluginsDir?: string }` —— `executor` 是执行的唯一注入点；不传执行者时，`conductor.dispatch`
  直接抛错，记录一个字节都不动。git 不走这里：`ledger.init`、`ledger.register` 与 `conductor.doctor`
  每次调用自带一个 `git`（形状就是 `src/git.ts` 里的 `GitRunner`），句柄上不存 git；哪一次调用不传，
  那一次问 git 的部分就不问（doctor 的合并驱动一格只说没问，不判红）。`homeDir` 是机器层设置的 home
  （`<home>/.superworker/config.json`）：句柄把它交给每一个读这一层的命名空间——`config` 的 global 层，以及
  `conductor` 的派发准备、体检的预设两格与插件上下文；同一个句柄只有一套机器层。不传时按 `SUPERWORKER_HOME_DIR`，再缺省到本机
  home。`pluginsDir` 是这个句柄扫描的插件目录
  （设置声明的并入、插件命令、doctor 与两道时机门读的都是它）：点名优先于 `SUPERWORKER_PLUGINS_DIR`，两者都压过
  缺省的 `<root>/plugins`；不点名时读法照旧。
- 句柄的形状是 `{ root: string; ledger; conductor; config; sessions; locations }` —— `root` 是打开时给的项目根，原样保存；
  `locations` 是这个根那份记录树的落点（`RecordLocations { paths; signal; launchPrompt }`）：
  谁要把一个落点印出来就问它。`.superworker` 的拼法收在 `paths.ts` 的 `RECORD_DIR_NAME`，票根目录的拼法收在同处的
  `SIGNALS_DIR_NAME`——两者都导出给宿主半，因为面板要读 `signals/<线>/<节点>.json` 才分得清「这一格交了活」和「
  它停在交付之前」（会话自己的 `turn/end` 两种情况都是 `completed`，分不出来）；改名前的旧目录拼法全树只剩
  `legacy.ts` 一处——这个名字总得落在某个地方，不收进一个模块就会落到每个模块，要认得旧目录的那几个读法都问它取事实。
- `superworker.ledger.dag`、`superworker.ledger.cycles`、`superworker.config` 各自的动词、
  `ledger.init` / `ledger.register` / `ledger.cleanTemp`、`superworker.sessions` 与
  `conductor.next` / `conductor.close` / `conductor.advance` / `conductor.settle` / `conductor.settlePreview` /
  `conductor.dispatch` / `conductor.dispatchPreview` / `conductor.doctor` / `conductor.handoff` /
  `conductor.handoffForm` / `conductor.pluginCommand` / `conductor.pluginCommands` / `conductor.prepare` /
  `conductor.startedHolding`
  都在句柄上，全是真实现；没有一个桩。动词各有几张，看各节的表就知道——表里数几行就是几个，
  这里不再另抄一份手维护的总数。
- 动作路径即 API 路径：`ledger.dag.add` 这样的动作路径，同时就是将来 API 的命名空间路径——
  按这个拼写找方法，从句柄一路点下去就能到。

## 运行时导出

```text
acceptedLayers
BUILTIN_KNOBS
COMMANDS
CONSULT_PROMPT
DEFAULT_STARTER_PRESET
GROUPS
LEGACY_DIR_NAME
LONG_RESULT_LIMIT
PLUGIN_SKILL_FILE
RECORD_DIR_NAME
SIGNALS_DIR_NAME
STARTER_PRESET_KNOB
STARTER_PRESET_NAMES
STARTER_PRESETS
SimulatedExecutor
answer
declaredKnobSpecs
describe
globalDoorPath
globalDoorsDir
globalStarterPreset
hasLegacyRecord
helpText
isRecognizableLegacyRecord
knobSpecs
legacyRecordDir
loadPlugins
longResultPointerOf
migrationPreconditions
open
parse
projectRootOf
skillFolders
skillProblems
specOf
starterPresetStanding
topHelp
usageError
```

`BUILTIN_KNOBS` 是引擎自己的设置声明（`KnobSpec`：种类、出厂默认、词表、所收的层），`knobSpecs(declared?)`
是它与插件声明并成一张表的唯一并点；谁要给别人递一份设置的候选值（面板给每行递的下拉词）就从这里读，
不抄第二份。`acceptedLayers(spec)` 是一个旋钮收哪几层的唯一读法——声明写了 `layers` 就按它，没写就是
整条链四层；`layer_not_allowed` 的拒绝、`keys` 的收窄都从它取。`declaredKnobSpecs(folders)` 是插件声明的那一半（doctor 读的同一张表）：扫好的插件目录进来，
交回插件声明的那几个设置格，并过 `knobSpecs` 即全表。`STARTER_PRESETS` / `STARTER_PRESET_NAMES` / `STARTER_PRESET_KNOB` / `DEFAULT_STARTER_PRESET` 是起手预设的那一面（源在 `src/presets.ts`）：两套预设的字段表（`code` 出厂 / `general`，每套 `code`、`node_review_rounds`、`review_auto` 三个字段）、两套的名字、命名机器缺省预设的那格全局设置与出厂名；`globalStarterPreset(homeDir?)` 容忍地读那格设置（缺席、读不动、解析不了都答出厂 `code`），`starterPresetStanding(root, { homeDir })` 只读交回一个项目的站况（`StarterPresetStanding`）——预设随 `init` 落盘的口径在 `superworker.ledger` 的 init 一节。`PLUGIN_SKILL_FILE` 是技能文件名（`SKILL.md`）；`SimulatedExecutor` 是执行者接缝；`open` 是句柄入口。`LEGACY_DIR_NAME` / `legacyRecordDir` / `hasLegacyRecord` / `isRecognizableLegacyRecord` / `migrationPreconditions` / `CONSULT_PROMPT` 是旧目录那一问的六个词，见下面「旧目录与迁移」。
`loadPlugins` / `skillFolders` / `skillProblems` 读的是插件自带技能——`loadPlugins` 装载插件目录，
`skillFolders` 交出一个插件带的技能目录，`skillProblems` 说出它与声明对不上的两种情形（度量点名的
方法没有技能、一个技能名被两个插件交出）。读的是同一个插件目录，判什么由调用方定：引擎只交结论，
装与卸归装它的那一侧。

`globalDoorsDir(homeDir?)` / `globalDoorPath(host, pid, homeDir?)` 是统一的本机宿主门牌落点：
`<home>/.superworker/doors/<host>-<pid>.json`。解析顺序是专用开关 `SW_DOORS_DIR` 最优先，其次
调用给的 home，再次 `SUPERWORKER_HOME_DIR`，最后用户家目录；`hosts` 的通用扫描与宿主写统一门牌都问
这一处，不再各自拼目录。旧宿主门牌路径的兼容读写不经过它。

`answer(argv, io)` 是词面（words layer）的唯一应答口：一行命令进来，交回
`{ code, stdout, stderr }`——两个流已是命令面会写出的字节（非空、以换行收尾）。`code` 是这条命令的
退出码：`2` 是这行话取不了（用法错，或引擎用带码的拒绝——`RecordError.code`——说明了这行话不合；
`plan` / `settle` / `advance` 遇上读不动的记录——解析不动、不是 UTF-8、锁等不到、设置文件坏了——
也答这一档，读盘失败照词自己的档位走，不折进 `1`），`3` 是词开始之后会话没能开起来（`dispatch`
读不动记录同答这一档），`1` 是其余失败（引擎按普通 `Error` 抛出的记录类拒绝也走这一格）。带码的
表只做「`1` 收紧成 `2`」一个方向：其余动词遇同样的读盘失败答 `1`，而从没有一格被它放低过。
`io` 是本次调用的
接缝（`WordsIO { root; executor?; git?; homeDir?; pluginsDir?; openerAvailable?; readInput?; packageRoot?; callerSession?; language? }`）：`root`
替代「进程当前目录」这个隐含依赖（不接受 `--project` 的词读的就是它），`executor` /
`git` 注入，`openerAvailable` 说出本调用能否真开会话（`dispatch` / `advance` 据此照实回答：开不出
会话的进程里 `dispatch` 一个字节都不写就拒，`advance` 只钉节点、不落材料、不认领会话，两边都把
面板（超级工坊）与那几份 prompt 的位置念出来），`readInput` 是「取输入」的那条接缝：`handoff -o -`
的字节从它来（调用方自己的流，词面不碰本进程），没给的调用按名字拒绝 `-` 并指向 `@path`，
`packageRoot` 是「这套东西部署在哪」那一格：`version` 与 `doctor` 的第一行印它，调用方知道就交进来，
不给时按本模块所在的包根答（引擎产物的那个根）。`callerSession` 是调用方的会话身份（调用方是
会话时才有）：创建或首次绑定线的动词把它记成那条线的路由会话锚点——验收轮从锚点链出它的会话
源头；锚点是本机的佐证，不随记录走，也从不进词的答案。CLI 调用不交这一格，什么也不记。
`language` 是调用方服务读者的语言：声明指南路径里的 `{lang}` 占位符按它先解、再落到随包的两档
回退语言，`config describe` 的 `guides:` 块据此递出读者自己语言的文档绝对路径；缺席时只走回退档。
本进程自己的四个词（checkout 的 doctor、version、
migrate、合并驱动的进程交接）与其余词一样在词面的表上、由词面路由——命令面的适配器要不要先抢着答是它自己的
选择，不是这张表缺了词。`describe()` 交出词表的静态索引数据（`WordsIndex`：形状说明、三个
自述词、动词与组的行、版式常数），顶层清单与 agent 面的帮助页渲染同一份；`topHelp(io)` 交出拼好的
顶层清单文本（插件词按 `io` 现读；调用方手上已扫好那份清单时随第二个参数交进来，一遍扫描既回答
「这个词是不是插件的」又回答顶层清单）。`COMMANDS` / `GROUPS` / `specOf` / `helpText` / `parse` /
`usageError` 是那张词表与它的桥、打印器、解析器与用法错误——一张表喂解析、打印与路由，谁需要表
从引擎拿（`COMMANDS` 是平铺后的读法：顶层动词按词、组动词按 `"<组> <动词>"`，它由 `GROUPS` 的
`commands` 现推，组动词只有一份）。`LONG_RESULT_LIMIT`（4000，按 UTF-8 字节计——与 `Buffer.byteLength` 同一把尺子，不是字符数）与
`longResultPointerOf(stdout, word)` 是长结果的上限与指针，只在这一处定义：`dag list` / `dag search` /
`issue list` / `issue top` / `session list` 五个词的应答超过上限时，投影层在尾部补指针问的下一句词，绝不静默截断；词面的打印
不走它（印出的字节是它自己的契约）。`projectRootOf(named, start)` 是「这一行话落在哪个项目根上」
那一问的唯一口径：`named` 给了就按它——按进程当前目录解，`start` 不参与——否则按 `start`；linked
worktree 的 checkout 根（`.git` 是文件、指向 `<主树>/.git/worktrees/<名>`）回溯到真有 `.superworker/`
的主树，其余（子目录、子模块、没有记录的主树）原样答它自己。宿主半身那道「这个会话的根上有没有记录」
的存在性检查也问这一处，于是 worktree 里跑的会话与它主树上的会话看到的是同一份指令记录。插件这一侧
经宿主上下文的 `ctx.projectRootOf` 问同一处：两处装配都把引擎那一个函数原样递进去，插件拿到的就是
同一个答案。

包另有一个进程入口 `sw-merge-ledger`（`package.json` 的 `bin` 里只有这一条，
产物是 `dist/merge-ledger.mjs`）：git 的合并驱动只能靠进程叫，它是边界上唯一那个例外，做的是
argv 与退出码的搬运，一条合并规则都不在它里面。

类型出口在 `src/index.ts` 里按命名空间逐项列出——记录类型、各命名空间的输入 / 选项 / 返回形状，
外部调用方按名字 `import type` 就能拿到：`DagInfo`、`DagInfoEdge`、`DagInfoOptions`、
`CycleStanding`、`ConductorDispatchInput`、`InitPresetReading`、`SessionShow`、`StarterPresetName`、
`StarterPresetStanding` 都在这张清单上。

## 旧目录与迁移

记录目录改名过一次。新拼法 `.superworker` 收在 `paths.ts`（`RECORD_DIR_NAME`）；改名前的旧拼法全树只剩
`legacy.ts` 一处（`LEGACY_DIR_NAME`）——这个名字总得落在某个地方，不收进一个模块就会落到每个模块，于是它
落在这里一次。模块只回答关于一个工作区根的三个问题，不读、不写任何记录：有没有旧目录（`legacyRecordDir`
给出它的位置，`hasLegacyRecord` 答在不在；读不动的根当作从没有过）；是不是这个管线 `init` 立的那份
（`isRecognizableLegacyRecord`，认的是每份记录目录都有的那两枚 init 标记；认不出的目录全系统当作不存在，
只有 `migrate` 把它明说出来而不是猜）；迁不迁得动（`migrationPreconditions`，`doctor` 与 `migrate` 共用这
同一份判断，不写两遍）：`ready`，或 `MigrationRefusal` 的五条拒绝之一——记录被项目 git 跟踪、新旧目录
同存、锁在场、worktrees 非空、旧目录认不出。每条拒绝都指向「consult 一个 agent」，不给人手改的指令；
`MigrationReading` 是这一次判断的读数。`CONSULT_PROMPT` 是面板那条链接开新会话时交出的固定第一句——
写死的一句话，而不是从工作区拼出来的句子：拼句子会把两个目录名再拼一遍。

`migrate` 是词面上的一个顶层动词，收一个可选的位置参数点名要迁的记录代（`migrate 0.1.0`）：它把一份
工作区在旧目录下的记录搬进 `.superworker`。不带参数时列出已知的记录代，不动任何字节；不认得的代拒绝
并列出已知代；已迁完的工作区再跑是空报告。搬的六件事：目录改名；`info/exclude` 删旧行写新行；记录目录
里 `.gitattributes` 的合并驱动词改写；重注册合并驱动；机器层设置从旧名字的 home **复制**到新 home
（目标已存在则跳过，旧目录原样不动）；问题池里 `plan_path` 值的旧前缀改写——不改这一步，下一次
落盘会把旧目录重建出来。第六件归池子的主人：池子归问题池插件，引擎对它一个字节都不读也不写，只把
新旧两个目录名交给池子的写者（`LedgerMigrateOptions.poolPlanPaths`，词面从插件目录里那道
`plan_paths_moved` 门取），它在自己那把 `issues.lock` 下数一遍、改一遍，交回「还有几条指着旧目录」
与「改了几条」，报告照这两格说；没交写者时报告留一句 WARNING 点名这一步没做，而不是绕过主人去读。
插件目录是调用方的事：嵌入方（直接把 `answer` / `open` 接进自己进程的那一层）要连同随包的插件目录一起递
（`WordsIO.pluginsDir`，宿主半端的 `answerHandleOf` 递的就是 `shippedPluginsDir()`）；不递时引擎按
`pluginsDirOf` 只看 `<root>/plugins` 与环境开关，**不会**回落到包内那份 `plugins/`——一份工作区里装了什么
是那个部署的事实，引擎不替它假装装过，这一步就只剩上面那句 WARNING。
任何一条拒绝命中就整份不动，报告与 `init` 同构：做了什么、跳了什么、为什么。

## superworker.ledger

记录目录（`.superworker/`）的读写入口。

| 动作 | 签名 | 一句话语义 |
| --- | --- | --- |
| `ledger.init` | `init(options?)` | 为项目立起 `.superworker/` 记录目录，交回这一次做了什么的读数 |
| `ledger.register` | `register(options?)` | 把合并驱动的两个 git config 键写进本项目（`[merge "superworker"]` 一节）；这台机器已经答得上的注册原样留着，交回此刻生效的命令串；不是 git checkout、或没给 git 时静默跳过，交回 `null` |
| `ledger.migrate` | `migrate(generation?, options?)` | 把旧记录目录里的一份工作区搬进 `.superworker/`：不给代号就只列已知代，给错代号当场拒，两种情形都不动一个字节 |
| `ledger.cleanTemp` | `cleanTemp(options?)` | 列（给 `remove` 就删）每个节点自己的 `temp/`：一处清扫，只整目录 |

### superworker.ledger.init 与 superworker.ledger.register

`init(options?)` 的选项是 `LedgerInitOptions { force?; ownRepo?; git?; preset?; homeDir? }`。

**一份记录不进项目的仓库。** 布局只有一档：`.superworker` 站在项目仓库之外，项目仓库的 `info/exclude`
里有一行把它挡在外面。记录目录被项目 git 跟踪时 `init` 直接报错拒绝——把记录从 git 手里摘出来要动
历史，那是一句该问 agent 的话，文案就指向它。`.superworker` 自己的仓库只有 `ownRepo` 要的时候才给
（缺省要）：`.superworker/.git` 不在时，经调用方插进来的 `GitRunner` 跑一次 `git init --quiet`；
`.git` 已经在场时一个字节不碰。引擎只给不收：`.superworker/.git` 一旦在场就留在原处，删它等于删历史，
这个决定留给人。幂等：重跑不改变任何已经对了的落点。

**底线先落，附加件后做。** 四份布局文件（`.gitignore`、`.gitattributes`、`AGENTS.md`、
`config.json`；`config.json` 只在缺席或 `force` 时写）在任何环境里都落——没有 git、不是
checkout，都一样；字节不同就从常量重写，一样就一个字节不碰。没有内容要写的那一次（字节都在、
`config.json` 又在场，也没点名 `force`）既不落盘、也不取记录锁：锁只在真有 `config.json` 要落时
才取，缺席与否进锁后再问一遍——隔一次的 `init` 不排在 `config set` 的写后面。自有仓库的读数、
`info/exclude` 那一行、合并驱动的两个键是三件附加件：做不成就往 `warnings` 里点名，不抛、不回滚。

**起手预设随新配置一起落。** 这次立起（或 `force` 重置）的 `config.json` 携带起手预设的三个
字段（`code`、`node_review_rounds`、`review_auto`）：命令面 `init` 词的 `--preset code|general`
点名这一次用哪套，没点时读机器层的 `starter_preset` 设置（出厂 `code`；容忍读——机器层自己的
状态拦不住 `init`）。已在那里的 `config.json` 一个字节都不覆盖：项目从出生起就显式携带这三个
字段、与全局起手预设解绑，之后改全局预设或重跑 `init` 都不回溯到它，改这层设置只有 `config set`
一条路。动作侧的同两格是 `LedgerInitOptions.preset` / `homeDir`（点名 > 机器层；点名这
两套之外的名字当场 `TypeError`，词面已被 `--preset` 的词表拦在前面）。

**交回 `InitReport`**，字段与取值就是下面这些：

| 字段 | 取值 |
| --- | --- |
| `written` | 这次真写了的布局文件名 |
| `ownRepo` | `'created' \| 'present' \| 'skipped' \| 'skipped-no-git'` |
| `exclude` | `'written' \| 'skipped-not-a-checkout' \| 'failed'` |
| `mergeDriver` | `'written' \| 'kept' \| 'skipped-no-config'` |
| `mergeDriverCommand` | 这一轮之后 `merge.superworker.driver` 里的那个命令串（这一轮写的，或留着没动的）；什么都没注册成时 `null` |
| `preset` | `{ name; applied }`：这次生效的起手预设名（点名的那套，或机器层 `starter_preset`、出厂 `code`），与 `applied: 'written' \| 'kept'`——`written` 是这次真把预设落进了 `config.json`，`kept` 是配置已在、落盘留在门外 |
| `warnings` | 每一件没做成的附加件一条人话：没做什么、为什么、`.superworker` 现在是什么状态 |

`exclude` 的落点问 git 要：`git rev-parse --git-path info/exclude`（引擎不自己拼 git 的目录布局）；
行本身是 `/<项目根相对仓库根的路径>/.superworker/`，那个前缀从 `git rev-parse --show-prefix` 来，所以同一个
仓库里的几份 `.superworker` 各写各的行，别家的行一个字节都不动。

`register(options?)` 只做那两个键：`merge.superworker.name`（git 给驱动看的标签）与 `merge.superworker.driver`，
都经 `git config --local` 写（config 文件的锁与原子性归 git）。命令串在写的时候现算；不是
checkout、没给 `git` 或者 git 拒绝时静默跳过，不抛。

**已经答得上的注册原样留着。** `init` 与 `register` 都先读一遍 `merge.superworker.driver`：这个命令串要是
本机此刻真答得上的那一条绝对命令（哪种写法算答得上、写的是什么，见 [merge.md](merge.md)），那就一个字节
都不改写，读数记 `kept`，命令串照交回——重跑 `init` 不会把人选好的、能用的驱动悄悄换掉。没有注册、或
注册已经答不上时，才按写的时候现算的那一条重写。

**`cleanTemp(options?)` 是那一处清扫**：扫的是这个项目自己的节点目录，一个节点最多一个
`nodes/<id>/temp/`。选项是 `CleanTempOptions { node?; remove?; force? }`：`node` 收全 id 或前缀，
`remove` 才是真删（不给只列、一个字节不动），`force` 连一条线此刻握着的节点也清（它的会话已经没了、
认领还没放下时的那一档）。交回 `CleanTempReport { targets; running; removed }`，三格都是
`CleanTempEntry { name; node; worktree; dir; files; bytes }`：`targets` 是这一轮要删（或列出来）的，
`running` 是被线握着跳过的那几个，`removed` 只在 `remove` 下填，记的是真删掉的（删不掉的不算）。
工作树那一块不进：目录名是用户数据，出处无从证明。

### superworker.ledger.dag

图：节点与边的读写，动词如下。

| 动作 | 签名 | 一句话语义 |
| --- | --- | --- |
| `ledger.dag.add` | `add(input)` | 登记一个节点：标题必填，依赖、模式、重量可选（`inserted_by` 是插件落插入件时带的身份格，人写的 add 不写它） |
| `ledger.dag.addMany` | `addMany(rows, options?)` | 一批登记为一次图的写：行可带 `ref`，坏行 / 悬空依赖 / 成环拒整批，一个字节不落；`options.cycle` 把整批染进一条线 |
| `ledger.dag.split` | `split(id, rows)` | 把一个还没开始的节点换成整张子图：行的形状与 `addMany` 同形，入口行继承原节点的上游、出口行接管它的下游，落盘时继承原节点状态；已经开始（已交付 / 被线握着 / 已出过 path 步）的节点拒整批（`node_started`），一个字节不落；旧节点的目录与其 `spec.md` 一并移除（`dag rm` 口径） |
| `ledger.dag.remove` | `remove(id, options?)` | 把节点取下图：该 id 同时从各线 `nodes` 子图、`holding` 与 `path` 步里摘除（两本记录一次事务，见下），它的目录与会话档一并删掉；还有依赖者时拒绝，除非 `force` |
| `ledger.dag.update` | `update(id, patch)` | 改节点的标题 / 模式 / 重量 |
| `ledger.dag.link` | `link(id, dependsOn \| dependsOn[])` | 加依赖边；自查环，成环即拒绝；交数组时是一批、一次写入，全部落或一条都不落 |
| `ledger.dag.unlink` | `unlink(id, dependency)` | 摘一条依赖边 |
| `ledger.dag.setStatus` | `setStatus(id, status)` | 改状态；落 completed 时写完成时刻，离开即摘除 |
| `ledger.dag.approve` | `approve(id, at?)` | 记人对本次交付的认可；时刻不得早于完成时刻 |
| `ledger.dag.revive` | `revive(id)` | 把 shelved 的节点放回 todo |
| `ledger.dag.get` | `get(id)` | 读一个节点的记录；不在图上时为 `null` |
| `ledger.dag.info` | `info(id, options?)` | 读一个节点的详情：记录 + 两个方向的边、就绪、两个读数与会话名单；未完成且无线所属时带 `unassigned: true` |
| `ledger.dag.context` | `context(id)` | 读上下游传递闭包 |
| `ledger.dag.search` | `search(query, options?)` | 按正则搜：默认档只搜标题、纯内存，不打开节点目录里任何文件；`verbose` 深档把候选节点的 `spec.md` 正文也读进来匹配，命中带 `match`（`title` / `spec`），正文命中另带片段，缺 spec.md 的候选跳过 |
| `ledger.dag.list` | `list(filter?)` | 按状态 / 就绪列出，重要与紧急排序；未完成且无任何线染色、无线持有的行带 `unassigned: true` |
| `ledger.dag.specPath` | `specPath(id)` | 节点 spec.md 的落点路径 |
| `ledger.dag.validate` | `validate()` | 查环、悬空引用与重复边；孤立点点名不翻红 |

**`addMany(rows)` 是一批的一次写入。** 每一行与 `add` 同形，多一格 `ref`：这一批自己的
`depends_on` 先点 `ref`，点不到才按图上的 id 解析；交回按行的次序，带 `id` 与行上有过的 `ref`。
整批先校验每一行、先在内存里连边，最后才立节点目录、写一次图——坏行（不认得的字段、空标题、
认不得的 `mode` / `weight`、不是字符串数组的 `depends_on`、重复或撞上已有 id 的 `ref`——已退役的
`tags` 字段按不认得的字段拒）、
点不到的依赖、成环，三者任一都拒整批，一个字节都不落。`link` 交一个数组时是同一把尺子：每一条
依赖先解析完再逐条连边，一次写入，全部落或一条都不落。

**`addMany(rows, { cycle })` 是「落图 + 染色」两处书面、一把锁。** 一批只认一条线，跟单条
`add` 只认一条线是同一个道理：线归这一次调用，行键仍是封闭集合——行里写 `cycle` 会照不认得的字段
整批拒下。线在落图**之前**按名字解析（`cycle_not_found` 当场拒整批，图一个字节不动）；两处书面在同一把
记录锁内完成，**图先落**，再把整批按行的次序追加进那条线的 `nodes` 子图，所以任何时刻都不会有人被指向
图外。`dag split` 的换色另当别论：它让新节点顶在原节点在子图里的位置。

**`dag add --cycle` 是两段串行写。** 词面先落图、再把新节点 `attach` 进命中的线：染色被拒（线的 id
不在册，或排他闸命中——节点已属另一条线）时，图上那一写不回滚，节点留在图上、读作 `unassigned`，
等 `cycle add` 收编。

**`dag add --from-file --cycle` 走的是另一条路：一把锁里的两处书面。** 整批要么连图带色一起落，
要么一个字节都不落——线不在册时连节点目录都不会立起来。单条 add 的「图先落、染色可拒」是为着一个
节点的可挽回；整批则把挽回留在调用之前。

**`split(id, rows)` 是一次替换、一把锁、两处书面。** 行是 `addMany` 的行（同一把坏行尺子，`ref` 在这一份
文件里点自己人、点不到才按图上的 id 解析），交回 `DagSplitReading`：

- **只换还没开始的节点。** 目标是 `todo` 或 `shelved`，且没有任何线握着它、它的 id 没出过任何一条线的
  `path`；已交付（`completed`）、被握着、或已经走过一步的，一律拒绝码 `node_started`，图与线册一个字节都不
  动。目标把状态传下去（`todo` → `todo`，`shelved` → `shelved`），不传别的：模式与重量由行自己说，
  `inserted_by` 谁也说不出来——行键是封闭集合（`ref` / `title` / `mode` / `weight` / `depends_on`），替换落下
  的就是手工节点，与 `dag rm` 之后重建同口径。插件若要靠 `ctx.nodesInsertedBy(identity)` 认回自己的插入件，
  就得在替换之后自己补记，引擎不替它补。
- **接线。** 子图内部入度为 0 的行（这一行不点本文件里任何 `ref`）是入口，各继承原节点的**全部**上游依赖；
  内部出度为 0 的行（本文件里没有别的行点它）是出口，接管原节点的**全部**下游依赖者（原先点名原节点的节点改成
  点名每一个出口）。行自己写的 `depends_on` 照常先点本文件的 `ref`、再点图上的 id，但**不许点正在被换掉的
  节点**（那条上游关系是入口行的继承，落不到一条可写下来的边上）。整条缝在内存里接完才查环——边级查环判不了
  一张接了一半的图，所以这里对整个表跑一次环检测，成环即拒。
- **落盘。** 先校验全量、再落：一次节点目录、`ideas.json` 与 `state.json` 两本记录一次事务
  （`jsonio.recordTransaction`；回滚、撤目录与摘除的次序见下面「`dag rm` 与 `dag split` 是两本记录的一次
  事务」）。线册那一半是把原节点（按排他闸最多一条）在 `nodes` 子图里**原地**换成这批新节点（保持原来的
  次序），线的 `updated_at` 跟着动。
- **N=1 与单条一致**：一行时它既是入口又是出口，上游下游都过它，落下的形状与「原地换了一个同签名的节点」
  逐字节同形（生成的 id 当然是新的）。
- 会话档照 `addMany` 的样子给每个新节点尽力记一笔；`dag split` 的 `--from-file` 与本方法读的 `ref` /
  `depends_on` 语法、坏行口径完全同源。

**`dag rm` 与 `dag split` 是两本记录的一次事务。** 两个动词都同时改 `ideas.json` 与 `state.json`，所以它们
在**同一把记录锁**内把两本写包成一次事务：先按字节快照两本（`split` 连同 `nodes/` 的清单一起），图先落、
线册随后；第二本写失败时两本按字节放回，`split` 这一轮立起来的节点目录与其会话档一并撤掉，节点自己的目录
与会话档只在两本都落定之后才删——任何时刻都不会出现「图上有、线册还指着旧节点」的半份记录。两本里后写的
线册那一步读不出来（`state.json` 不解析）就**整份拒绝**、一个字节不动：把 id 从各线子图、认领与 `path` 步里
摘掉是摘除的一部分，只摘一半会留下 `doctor` 一直报的悬空记录。

**`info(id, options?)` 是节点详情。** `get` 原样交回记录；`info` 多给只有图能回答的那几格。它的选项是 `DagInfoOptions { verbose?: boolean }`，交回 `DagInfo`，键序固定：

| 字段 | 取值 |
| --- | --- |
| `id` / `title` / `status` / `mode` | 记录里的词；标题缺席读空串，状态缺席读 `todo`，模式缺席读 `auto` |
| `depends_on` | 本节点记录里的依赖，按记录的次序；每项 `{ id, title }`，图上已经没有的那个读 `(unknown)` |
| `depended_by` | 图上每条记录里写了本节点的那些节点，按节点表的次序；`{ id, title }`，标题缺席读空串 |
| `ready` | 与 `list` 的 `ready` 同一把尺 |
| `urgency_level` / `importance_score` | 与 `list` 同一份算法（未完的子图上算）；`shelved` 的节点不入排序，两个都读 0 |
| `weight` | 只在 `light` 时有这一格 |
| `created_at` / `updated_at` | 只在 `verbose` 时有 |
| `sessions` | 会话档的两个名单；两个都空时整格缺席 |
| `completed_at` / `approved_at` | 有那个时刻才给 |
| `unassigned` | 只在未完成且没有任何线染色、无线持有时有（`true`）：等 `cycle add` / `dag add --cycle` 收编 |

`verbose` 时两个方向的每一项多一个 `status`：依赖那侧缺席读 `(unknown)`（与它的标题同一格），被依赖那侧缺席读空串。`info` 与 `get` 一样是读动词：不持锁、不问 init 门槛；图上没有这个 id 时当场停下。

`sessions` 格走本机会话档，读的是记录自己：本引擎只开 dsh 会话，宿主那一格一律读作 `dsh`，档里写的是哪个词都不改变读数、也不算错误（另一个实现仍在往这些记录里写它自己的词，那是数据）。`DagInfoOptions` 只有 `verbose` 一格。

### superworker.ledger.cycles

线：一条工作线的立、跑、停、收，动词如下。

| 动作 | 签名 | 一句话语义 |
| --- | --- | --- |
| `ledger.cycles.create` | `create(input)` | 立一条线；`id` 必带，没写的键一个都不落 |
| `ledger.cycles.start` | `start(input)` | 立线、把开线节点染进 `nodes` 子图、钉住其中就绪的（点名已交付的节点当场拒下，线也不立——与 `attach` 同一判定）；同时写 state.json 顶层的 `current` 默认线指针 |
| `ledger.cycles.remove` | `remove(ids)` | 批量摘除未开跑的线（`cycle rm`，一把锁全落或全不落）：任一目标手里握着节点、走过步（`path` 非空）或已 `archived` 则整批拒绝；未开跑的染色节点回到 `unassigned`，若 `current` 指向被删线则一并清掉，随后清扫对应的 `signals/<id>/`、`meta/launch/<id>/` 与 `meta/routes/<id>.json`；被删 id 允许重用 |
| `ledger.cycles.attach` | `attach(id, nodes)` | 把节点染进这条线的 `nodes` 子图（收编 `unassigned`；对已归档线染色即显式解除归档）；点名已交付（`completed`）的节点当场拒下——与 `start` 同一判定；一个未完成节点同一时刻只归属一条线，一批是一次写入、要么整批落、要么一个字节都不落 |
| `ledger.cycles.pause` | `pause(id)` | 写上显式暂停位：不再认领、不再开会话（在手的照常结算）。幂等 |
| `ledger.cycles.resume` | `resume(id)` | 摘掉暂停位。幂等 |
| `ledger.cycles.rename` | `rename(id, title)` | 改线的标题 |
| `ledger.cycles.setPolicy` | `setPolicy(id, key, value)` | 写线自己的策略，交回整个有效集 |
| `ledger.cycles.list` | `list()` | 全部的线 |
| `ledger.cycles.current` | `current()` | 未点名时的落线：顶层 `current` 指针命中的线优先，其下是唯一手里握着节点的线；多条同时在跑且无指针时拒绝点名；没有时为 `null` |
| `ledger.cycles.show` | `show(id)` | 一条线的完整记录 |
| `ledger.cycles.policies` | `policies(id)` | 这条线的有效策略集：缺省在前，线自己写了的盖上去 |
| `ledger.cycles.standing` | `standing(id, node)` | 一个节点在这条线里的站况：`holding` / `walked` / `nothing`，外加磁盘上那张票 |
| `ledger.cycles.holder` | `holder(node)` | 这个节点现在归谁：握着它的那一条线（多于一条时为 `null`）、握着它的全部线、已经走过它的线，外加记录上的全部线——「谁握着」的判定只在这里读一次，词面只把它译成句子 |
| `ledger.cycles.hold` | `hold(id, nodes)` | 认领一个节点（或一批）进这条线的在册名单，未染色的顺手染进 `nodes`：一个未完成节点只归属一条线（按子图与认领双重闸），一批是一次写入、要么整批落、要么一个字节都不落；已交付的节点拒绝认领 |
| `ledger.cycles.close` | `close(id, input)` | 结算一步：判决进 path，认领放下 |
| `ledger.cycles.retry` | `retry(id, node?, options?)` | 撤旧票、改写 pending，线册不动；`{ drop: true }` 连认领一起摘掉，会话已经死掉时重来要的是这一档；`{ summary: '…' }` 是改写后那张票上的那句话，没给时用固定的那句 |

**派生读法，盘上一个字都不存。** 运行态（手里有节点）、等待态（人闸）、暂停态（显式
`paused` 位）、完结与归档态全部派生：一条线的 `nodes` 子图全部交付且手里空着即归档
（旧记录里没有 `nodes` 的线，手里空着且 path 内节点已全部完成，读侧直接视为已归档）；
归档线拒绝派发，直到 `cycle add` / `dag add --cycle` 把未完成的工作显式染回去。
`dag rm` 把那个 id 也从每条线的 `path` 步里摘掉（历史里不留下指着图上没有的节点的步）：**摘掉即视为没走过**，
那一步的完工不留在编年史里——一条线若只走过被删的那一个节点，它此后读作「没有可归档的完工」而不是已归档；
`path` 步指向图上没有的节点这一档只留给手改的或早于这一步的记录，那种步读作已交付。
线记录里残留 `status` / `tags` 这类旧键（别的实现或旧版本写下的）当未知键跳过：不抛、
不拒读整条线，也不参与任何读法。

**`standing` 交回 `CycleStanding { cycle; node; standing; since?; step?; signal }`**：`holding`
时 `since` 是认领时刻；`walked` 时 `step` 是 path 里最近一条点名它的步（判决与起止时刻）；
`signal` 是 `signals/<线>/<节点>.json` 那张票读出来的 `{ status; summary; outputs }`，没票时为
`null`。读动词：不拿锁、不碰门槛、一个字节都不写。

线自己的策略键：`when_shelved`（节点没交付被放下时停线还是继续）、`parallel`
（同时认领几个节点；线层没写时沿链读——project、global、出厂缺省 1——所以它也在
`config` 的宽层门上读写）、`model`（这条线开的会话用哪条模型路由，**按宿主分键的一张表**：键是
那台宿主自己认的路由。读的时候逐宿主合并——窄层点到了哪台宿主，那台就听窄层的；窄层没提的宿主
继续往下取宽层的答案，所以线层给一台宿主写了模型，不等于把别的宿主的默认抹掉。全部层都没提到某台
宿主时，交给开会话的那一次调用与那台宿主自己的默认模型）；其余是插件声明的旋钮。
全部落在记录的 `policies` 槽里。线记录里残留别的键（别的实现写下的旧词那种）
当未知键跳过：不抛、不拒读整条线，也不进入有效集。

## superworker.config

设置：一条解析链上的读写，动词如下。链上窄的盖宽的：node（`<root>/.superworker/nodes/<节点>/config.json`）
→ cycle（线记录的 `policies` 槽，同一个线层）
→ project（`.superworker/config.json`）→ global（`<home>/.superworker/config.json`），
最底下是旋钮声明里的出厂缺省。

`ConfigLayer` 一次点一层，四种拼法：`{ project: true }`、`{ global: true }`、`{ cycle: '<线 id>' }`、
`{ node: '<节点 id>' }`。`set` / `unset` 必须点名那一层——没有缺省层（一次点名零层或两层当场
`TypeError`）；点名的线 / 节点不在记录上也当场拒绝，绝不为调用方造层。

| 动作 | 签名 | 一句话语义 |
| --- | --- | --- |
| `config.get` | `get(key, at?, dir?)` | 读一个设置项、到点名那一层为止的生效值 |
| `config.set` | `set(key, value, at, dir?)` | 往点名的那一层写一个设置项 |
| `config.unset` | `unset(key, at, dir?)` | 撤掉点名那一层的设置项，露出下一层 |
| `config.list` | `list(at?, dir?)` | 到点名那一层为止的全部设置，每一项都是 `{ value, source }` |
| `config.keys` | `keys(at?, dir?)` | 这几个设置动词此刻认得的旋钮名，排序后的字符串数组 |

`get` 与 `list` 都交回 `ConfigReading { value: ConfigValue | null; source: ConfigSource; sources? }`；
`source` 是五个词之一：`node` / `cycle` / `project` / `global`，或 `builtin`——链上没人说话，
生效的是声明里的出厂缺省。`get` 交回一条读数，`list` 交回 `Record<string, ConfigReading>`；
`get` 没有值可交时 `value` 是 `null`（只有插件声明的旋钮可能这样），`source` 照样说清是哪一层。
不点名 `at` 时读两层宽层（global → project）。`list` 没有键可拒，就照那一层往上给：旋钮不收那一层的，
读数来自它下面那层。

**`source` 的形状跟着 `value` 的形状走。** 标量值（同一种旋钮只有一句话）的 `source` 是一个层名。
按宿主分键的值（`routes`，今天只有 `model`）天生是好几句话，而且可以来自不同的层——线层写了自家
主机的路由、项目层留着另一台主机的，两条同时生效——所以它的 `source` 是**按宿主分键的一张表**，
与 `value` 同键；此时 `source` 这个单词仍是最窄开口的那一层，它说的是「这一格最窄有人说话的地方」，
不是任何一台主机的归属。没有哪个调用方需要「每台来自哪层」时，`sources` 就不必看。

这条规则值得说明为什么不是给 `model` 开特例：一台宿主的路由是只有那台宿主读得懂的字，条目之间
不可互换，所以「这一层说了某台」不能顺带变成「这一层说了所有宿主」（见 `routes` 种类）。既然如此，
一格的来源就不可能是一个词。输出层按值的形状分键，第七种、第八种值种类都不用再动印法。

`config list` 把整份读数印成**一个 JSON 文档**（一个键一行，JSON 允许对象内换行）：

```json
{
  "max_agents": {"value": 3, "source": "builtin"},
  "model": {"value": {"dsh": "ollama/qwen3-4b", "antigravity": "hydrogen"},
            "source": {"dsh": "cycle", "antigravity": "project"}}
}
```

层名一律是上面那五个词本身，不印文件路径、不印中文短语、不加括号：这是一份有解析器的输出，
解析器反解出来的第二个词汇表就是两个半端之间会悄悄坏掉的那条缝。

`keys(at?, dir?)` 交回此刻这份清单上的名字，排序后的字符串数组：引擎自己的设置加上已装插件声明的旋钮。
不点名 `at` 时只留收宽层（project 或 global）的那些——三个设置动词写的就是这两层，`--global` 点的
正是后面那层。点名一层时交的是**这条链**走得过的那些名字：读到 node 层，链就走完四层，
所以四层上的旋钮都点得到；读到 cycle 只走三层；读到 global 只剩机器层。判据只有一条——
`list` 为这一档印得出的名字，`get` 就点得到。收窄到 global 一层的旋钮也在不点名那一档里，不然
doctor 列得出、`list` 印得出，却没有一个词点得到它。
调用方要印「这几个动词收哪些名字」时印的就是这一份，插件装上或摘掉，下一次调用就换。

五个动词都带一个可选目录 `dir`：缺席时用句柄自己的项目根。无论哪种，那个目录都得自己有一份
`.superworker`——没有就是 `not_a_project`，不会往上找更宽的目录。句柄自己的根也不豁免：fork 档的节点在
自己的 worktree 里干活，那份 worktree 里没有 `.superworker`，在那里问设置得到的是「这不是
superworker 项目」，主树的设置一个字都漏不出来。相对路径按进程当前目录解。

值的种类五种：`number`（正的数值）、`integer`（正整数）、`count`（非负整数，或唯一的词 `unlimited`
表示「不设上限」）、`word`（词汇表里的词）、`switch`（`on` / `off`
两个词），读写两侧过同一道校验门。写侧不合种类当场拒绝（`invalid_value`），什么都没写；线层骑在线
记录上，认不出的值当没说。`count` 是唯一收 0 的种类：写下的 0 是「0 个，即不触发」这一生效值，不是
缺席的别名；`unlimited` 是写下的「没有上限」；`unset`（把键从层上拿掉）仍是「这一层什么都没说」，
回退到下一层或出厂缺省——0、`unlimited`、`unset` 三者各是一件事，互不作别名的解读。旋钮可以用
自己声明里的 `floor` 把这道下限抬到 1 及以上：种类门之上再过一道旋钮门，低于下限的写侧值当场拒绝、
盘面读到的值当没说（回退下一层或出厂缺省），与种类外的值同一口径；不带 `floor` 的 count 保持
种类原本的三态口径。

第六种是 `routes`（宿主名 → 路由的表），今天只有 `model` 一项。它是唯一**不整格覆盖**的种类：
链上每一层按宿主合并，窄层点到哪台宿主那台就听窄层的，窄层没提的宿主继续取宽层的答案。理由是
这类值的条目彼此不可替换——一台宿主的路由是另一台读不懂的词——所以「这层说了某台宿主」不能顺带
变成「这层说了所有宿主」。写侧同理：`config set model <路由> --host <宿主>` 只写那一台宿主的格子
（层上已有的其它宿主条目原样保留），`config set model '<整张表 JSON>'` 写的就是这张表，
`config unset model --host <宿主>` 只摘那一台、摘掉最后一台才把整格从层上拿掉。写之前读的是
**这一层自己**的格子、不是链的生效值：把生效值写回去等于把上层的条目抄到这一层，这一层从此不再
跟着上层变。

读侧因此也逐宿主记下出处：叠合时每一台宿主记下**说这句话的那一层**，读数把它交在 `sources` 里
（见上一节）。少了它，「这一行是不是本层写的」只能拿整格最窄的层名硬套，而这个套法对没被点名
的那些宿主是假的——它们听的分明是更宽的那一层。

旋钮名得在清单上，否则 `unknown_key`（拒绝里把可配的名全列出来）。核心内置的旋钮：

- `max_agents`（`integer`，缺省 3）：一个会话同时在飞的子代理上限。
- `node_review_rounds`（`count`，缺省 `unlimited`）：单节点内部独立复审轮数上限——`0` 直通不进复审，
  正整数是最多 N 轮，`unlimited` 不设上限。
- `on_review_limit`（`word`，`stop` / `continue`，缺省 `stop`）：有限轮复审到顶且仍有未解决 critical
  时的动作——`stop` 停手上报，`continue` 记入已知未解决项后照常收尾。
- `worktree_mode`（`word`，`off` / `fork` / `reuse`，缺省按项目算：git 项目 `fork`，其余 `off`）：
  节点要不要自己的 worktree。`reuse` 在词汇表里，但这台引擎只在 `off` / `fork` 两档里干活，
  按模式读它、读到 `reuse` 就拒绝（`worktree_mode_unsupported`）。
- `starter_preset`（`word`，`code` / `general`，缺省 `code`）：新工作区起手带哪套预设——
  `init` 把这套的三个字段显式落进新项目的 `config.json`（见 `superworker.ledger` 的 init 一节），
  改它只改「下一个项目从哪起手」，已立的项目一个都不动。

`max_agents` 与 `worktree_mode` 只收 project / global 两层（`layer_not_allowed` 的拒绝里点名它收哪几层）；
`node_review_rounds` 与 `on_review_limit` 顺着整条链收四层（node → cycle → project → global）；
`starter_preset` 只收 global 一层——新工作区从哪套预设出生归机器自己拿主意，项目层对它没有话语权。
`test_tier` 由 `code` 插件声明（见插件一节），不在核心清单里。引擎另有一批只收
线层的旋钮——上一节线自己的 `when_shelved`——读写要点名 `--cycle`；`parallel` 与 `model`
线层之外还收 project（`model` 只收这两层），所以宽层读也答得出它们。其余旋钮由插件声明，
顺着整条链收。

出厂缺省的规矩，只管引擎自己的声明：每一项都带一个缺省（字面量，或按项目根现算的函数）——缺了它、
写成 `null`、或字面量与自己的种类不合，合并清单的那一刻就拒绝并点名那一项（那是声明问题，抛
`TypeError`），所以核心设置不会读到「没配」，那个缺省的 `source` 就是 `builtin`。有两种缺席本身就读作一个答案，
引擎自己的格子也可以写 `null`：只收窄层、宽层没有读者的旋钮，以及没有词表的自由词旋钮——手里没有那套有限的词
可以回退，缺席正好是它要说的话，线自己的 `model` 路由就是这一种，它没写时由开会话的那一次调用与宿主的默认模型
决定。插件声明的格子不走这道门，
但 `default` 一样必填：写 `null` 才是「没有出厂值」，字段缺席是声明问题。

读侧被拦住的就是这几处，再没有别的：那个目录自己没有 `.superworker`（`not_a_project`，五个动词都先查
它）、`get` 点了一个不在清单上的名（`unknown_key`）、旋钮不收那一层（`layer_not_allowed`）、
点名的线不在 `state.json` 里（`cycle_not_found`）、点名的节点不在图上（`node_not_found`）、一个节点
被两条线同时认领（`ambiguous_holder`），以及一层文件读不动或解析不了（`invalid_utf8` /
`parse_failure` / `invalid_config_file`）。其余关于文件的情形一律沉默，因为它们不改变任何读数：文件
里出现认不得的名字（插件被摘掉了、键改过名）、名字落在不收它的层里、值不合种类，三者都跳过——
生效的是下一层，或声明的出厂缺省。这些错写侧才是逮它们的地方：`set` 当场拒绝收不下的层、不认识的
名、不合种类的值。点名层本身写错（零层、两层）不属于上面这些，是 `TypeError`。

节点层的读数落在那条认领该节点的线上：没有线认领就跳过线层，两条线同时认领就是 `ambiguous_holder`
（一个节点一次只归一条线，不猜是哪条）。写节点层前会再查一次节点还在不在图上：检查与落盘之间夹着
一次 `dag.remove` 时，不会把那个目录又造回来。

## superworker.sessions

会话档的入口，动词如下。

| 动作 | 签名 | 一句话语义 |
| --- | --- | --- |
| `sessions.list` | `list()` | 全部会话档，按节点给，每条带节点 id、标题与档本身 |
| `sessions.show` | `show(node)` | 一个节点的会话档；没写过时两个名单都是空的 |
| `sessions.note` | `note(node, role, session)` | 往这个节点的会话档里记一条会话：新写交回 `true`，同一会话已经在那一档里就交回 `false` |

`show` 交回 `SessionShow { node, title, v, discussion, run }`：节点 id 与图上的标题都在，标题经节点表
的唯一读（`readNodeTable`）从 `ideas.json` 取（记录没写标题时读空串；`ideas.json` 的顶层是一个数组、
一个词、一个数或 `null` 时，这条路上当场拒绝，答 `parse_failure`——「读侧一律容忍」那一条讲的是
下面会话档自己的读）。`list` 每条是
`SessionNoteSummary { node, title, note }`，按节点 id 排；节点已经不在节点表上时标题读空串，那一页照给。

会话档住 `.superworker/meta/sessions/<节点>.json`（会话 id 是本机的东西，不进记录）。读侧一律容忍：
文件缺席、读不动、版本认不得，三者都读作「没写过」，两个名单都是空表；条目里没有会话 id 的
丢掉，时刻认不得就是 `null`。宿主那一格：本引擎只开 dsh 会话，读取与展示一律读作 `dsh` ——
档里写的是哪个词都不算错误（别的实现仍在往这些记录里写它自己的词，那是数据），也不拿会话 id
的形状去猜。`list` 只给说得出一句的档（两个名单都空的不进清单），按节点 id 排；一个档读不动或
认不得，只丢它自己，别的条目照常给出。
`show` 认全 id 与唯一前缀：前缀认出多个节点、或一个都认不出，都当场拒绝，不替调用方猜。

`note` 是这一层唯一的写口：一条会话记进 `discussion` / `run` 之一（`role` 只收这两个词，别的当场
拒绝）。读写是一次动作、全程持这个项目的记录锁，所以同一个节点上的两个写者——开它会话的宿主，以及
引擎自己在登记节点时记 discussion 的那条路——不会互相丢掉条目。同一个会话 id 已经在那一档里时不再
写，交回 `false`（部分失败后的重试不该把同一个 run 记两遍）。文件按规范形状整份重写：两个名单、
`{v, discussion, run}`，原有条目过写者自己的清理，别的什么都不动：条目里写下的宿主原样写回、一个
字节不改，新写的条目落 `host: 'dsh'`。`node` 收全 id：前缀是给人读的
id，写口认的是节点已有的那个目录。

## superworker.conductor

流水线：推线走的一组动作，动词如下。

| 动作 | 签名 | 一句话语义 |
| --- | --- | --- |
| `conductor.next` | `next(input?)` | 读一份只读规划：下一步该干什么，不执行、不写记录；`after` 问的是收尾预演 |
| `conductor.settle` | `settle(input?)` | 收这一单：判决进 path、认领放下、图落 `completed` / `shelved`、收尾插件缝跑完；不补槽、不落材料、不开会话 |
| `conductor.settlePreview` | `settlePreview(input?)` | 收这一单的预演：同一对门槛、同一份收尾判据、收尾缝问各家自己的预演，写零字节；交回 `SettlePreview { action; dry_run; cycle; node_id; result; delivered; graph; target; filled; seam; warnings; plan }` |
| `conductor.close` | `close(input?)` | `settle` 加应用步而不开会话：按图上顺序补满空槽 |
| `conductor.advance` | `advance(input?)` | 把线推一格：补满空槽（钉）→ 落每格的材料 → 一格开一个会话；交回 `AdvanceReceipt { cycle; pinned; dispatches; plan }` |
| `conductor.prepare` | `prepare(input?)` | 把一次派发的材料落下来、不开会话：提示词落到它的位置、运行稿立在节点目录、交接单模板随材料交回 `PreparedDispatch { cycle; nodes }`；只有规划交回 `dispatch` 时才有材料可落，别的计划当场拒绝、一个字节不写 |
| `conductor.dispatch` | `dispatch(input?)` | 把一格交给一个会话，交回收据 `DispatchReceipt { action; cycle; node_id; node_title; prompt; prompt_text; session? }`；`action` 只有 `opened` / `already_open` 两个词 |
| `conductor.dispatchPreview` | `dispatchPreview(input?)` | 派发的预演：这格会收到的请求（材料落点与是否已在盘上、`model`），拦下缝问各家自己的预演、理由当数据交回 `blocked`；不落材料、不落记号、不开会话 |
| `conductor.startedHolding` | `startedHolding(input?)` | 这条线握着、且会话已经开出去的那些节点：派发写下的 `started` 记号由引擎读，调用方不必自己试这个文件 |
| `conductor.handoff` | `handoff(input)` | 写一张交接单，落在 signals 下的「线 id / 节点 id」 |
| `conductor.handoffForm` | `handoffForm(input?)` | 这条线要的交接单形状：它问哪几个读数格（不写一个字节） |
| `conductor.pluginCommand` | `pluginCommand(input)` | 把一个词连同它的行交给声明这个词的插件，在本进程里跑，交回 `PluginCommandAnswer { word; plugin; ran; text; code; error }`；调用方手上已有本轮装配时随 `input.assembly` 交进来，这个词就在同一遍扫描里路由（词面层判断「这个词是不是插件的」时正是这么交的） |
| `conductor.pluginCommands` | `pluginCommands()` | 装上的插件声明的命令词，按文件夹次序，带路由表认的那个名字 |
| `conductor.doctor` | `doctor(options?)` | 体检：记录齐全、引用不悬空、没有成环 |

推线几步的口径：`next` 是只读规划；`settle` 在**同一把记录锁内严格串行四步**——两个门先过（节点
不在认领名单是 `not_holding`，交接单缺席或还是 `pending` 是 `nothing_to_settle`，都一个字节不动），
进锁后线与交接单各重读一次、结算按重读的这份算；动过的记录先留字节快照、中途失败按快照放回去。
四步是：(1) 结算这一单——判决进 `path`、认领放下、图落 `completed` / `shelved`；(2) 收尾插入缝
（`('close', 'insert')` 的节点级插件）在同锁内询问并落图，插进来的节点挂在**这一单本该开的下一个
节点之前**（结算判据挑中的那个是插入的目标，它被重挂到新节点之下）、并染色进这条线的 `nodes`
子图——**任一家插入了新节点，本轮到此为止**，不触发 `cycle_drain`；(3) 仅当这条线的子图内剩余
未完成节点数为 0 且手里空着时，触发 `('cycle_drain', 'insert')` 插件，同样的询问与落图；(4) 仅当
所有 `cycle_drain` 插件都未插入（子图仍是清空的）时，这条线从此读作已归档（里程碑）——归档是
派生读法，不落一个字节。结算自己不补槽、不落材料、不开会话。

`close` 与 `advance` 是同一个应用步的两种收尾：先补满空槽（线自己的 `parallel` 减手里的节点数，
按图上的次序取，只在这条线自己的 `nodes` 子图内取，受停点门槛、显式暂停位与别的线的持有约束），
再读一次计划——交回 `dispatch`
就把手里还没开过会话的格子交给执行者（每格一个赛跑着开，一格里一个会话）。`close` 不交执行者
（工具在 `RecordOpenOptions.executor` 缺席时的那个档），`advance` 交；两者都不结算——节点结束这件事
归 `settle`。线自己没有可写开关：想点名下一个节点是 `ledger.cycles.hold`，审批检查点是
`ledger.dag.approve`，判定用的策略住在线与节点自己的记录里（节点的 `mode`、线的 `when_shelved`），
结算只读它们。

`prepare` 是派发准备的写侧、单独一个入口——它读同一份规划、只接受交回 `dispatch` 的那一份，把
提示词与运行稿按同样的落点落下（交接单模板随材料交回；线配了 `source: ticket` 的读数且过了
`handoffForm` 那道读数门时，模板多带一格 `reading`），不开会话、不碰执行者；`dispatch` 是整段
派发——先读这一格
（线、节点）的 `started` 记号：它已经在盘上就直接答 `already_open`（不碰执行者、不写一个字节；
`session` 缺席，那张收据属于当初开出它的那次调用），否则先问线自己的调度闸（暂停位或已归档——
与 `next` 拒派同一把尺，错误码 `dispatch_blocked`，文案即闸句，已含放行命令），再过插件的拦下缝
（任何一家拦就是拦，错误码同上，理由逐条列在错误文案里），再做派发准备（与 `prepare` 同一份材料）。
这一格（线、节点）的提示词**已经在盘上**时，准备这一步整个跳过：那份提示词是应用步落的，
而「提示词在盘上、`started` 记号不在」这一对盘上事实本身就是一次派发，哪怕规划此刻还在等交接单
——跳过时不落第二份材料，只落 `started` 记号。绿灯才把请求交给注入的执行者，请求带着这一格解析
出来的 `model`（本次调用点名 > 线的策略 > 机器的开关）。交回的只是收据：`opened`
带 `session`，说的是会话已经开着；节点的收场由 worker 写交接单、再由 `settle` 结算。记号随之落盘，
规划从此把这一格算作在飞，不再派第二遍；执行者缺席或抛出时，记号不落、记录一个字节都不动。记号
写不下去当场抛出：会话已经出去了而盘上没有凭证，文案带会话 id，并说清再派一次会开出第二个会话；
凭证落盘之后才回成功。演练档（`DSH_CONDUCT_SPAWN_DRY_RUN`）下会话不开、记号也不落，格子仍然是
可派的，演练从来不需要拆。`handoff` 把交接单落盘：线要在册、节点要在认领名单里（否则 `not_holding`，
什么都没写就拒绝），判决词只收 `completed` / `failed` / `stopped`（`pending` 是重跑的记号），
票据落在 `signals/<线>/<节点>.json`，同一节点的第二张票整文件顶上。

**预演是同一个动作减去效果。** `settlePreview` / `dispatchPreview` 是上面两个写动作的读版：同样的
门槛（`settle` 那对数、`heldNodeId`、`started` 记号的存在、线自己的调度闸）、同一份判据
（`settleClose`）、同一条解析链（`modelOf`），插件缝问的是各家自己的预演（`offer_preview` /
`check_preview`），上下文带 `preview: true`、`run` 拒跑。`dispatchPreview` 把插件拦下的理由当数据
交回（`blocked`）而不抛；线自己的调度闸不进这份名单，它与真派发一样当场抛出（错误码与文案同句）。
`settlePreview` 的 `target` 就是插入缝的落点——这一单本该开的下一个节点，`seam` 是各家预演交回的
节点（还没有 uuid，所以没有正文），`plan` 是这条线收完之后读到的计划。两个预演都写零字节：材料不落、
记号不落、认领不落、图不动，进程里没有执行者也能答。命令面用 `--dry-run` 叫它们（`settle --dry-run`、
`dispatch --dry-run`）；记录内的动作没有这个旗标——它们的预演是 `next`（收尾那半边是 `next` 的
`after`）。
`doctor` 两半都接：插件面是严格面——装上的插件先逐插件列一条（名字、摘要、旋钮、前置依赖（`requires`）、
方法、来源、命令，外加自带的技能——技能从插件文件夹里数出来，其余全从声明读出），再逐条列坏点；
记录面四格——`init` 的四份布局
齐不齐、图有没有环与悬空引用、线手里的节点还在不在图上，以及合并驱动的两个键在不在本项目
的 git 配置里（这一格要一台 git：`doctor(options?)` 的 `options` 是
`ConductorDoctorOptions { git?: GitRunner }`，与 `ledger.init` / `ledger.register` 一个形状；
这一次调用没给 git、或这里不是 checkout，那一格只说没问、不判红；丢给 git 的每一问都带一个
上限，到点没答这一格判红——问的是哪条 git 命令、上限多少、实等多久都点出来，没读到的注册
不当作在场，下一步该怎么办也一并说清，其余格子照常算完，不被这一格拖住）。
记录格与迁移格之间还坐两格起手预设的迁移提示：`cycle-kind`——某条线记录还带着引擎已退役的
`kind` 字段（读侧早把未知键跳过了，记录读得好好的，这格落成绿色提示）；`config-code`——
项目配置没有显式的 `code` 设置（预设出生之前的老形状，链条一直在替它答出厂那格）。两格都是
检出才出现：`.superworker` 不在场时不判定；线册读不动不在这里添抛错（归管它的格子）；项目配置
在盘上却读不出文档时同样不添抛错，也换不来 `config-code` 这格——对着读不出的字节猜「没有显式
`code`」是误报，那个状态归点名它的设置动词；格子上那句是写死的固定提示（改用 `code` 旋钮管
代码工程插件 / 设显式 `code` 或应用一套起手预设），宿主的一键应用是推进它的那只手。
没有 `.superworker/` 的新项目不算红，那一格只说该跑一次 `ledger.init`。

**`close` 是 `settle` 加应用步，不开会话。** 用同一套收尾判据，落地多走一步：按图上顺序补满空槽。
开不开会话是 `close` 与 `advance` 的唯一区别；下一个点谁是认领（`ledger.cycles.hold`）的事，检查点
放行是审批（`ledger.dag.approve`）的事。

**`handoffForm` 交回 `HandoffForm { cycle; readings }`**：`readings` 是这条线要 worker 上报的读数格
（`source: ticket` 的声明），按声明次序，一格一个 `{ key; ask }`。出槽过一道读数门，两问都答在
同一条已解析链上：声明它的插件这一轮能开口——自己的开关是 on，`requires` 的整条祖先链同样满足
（判据就是插件一节闭集校验里那道门）；它的 `when_knob` 在链上有生效值。套件关着的工作区因此一个
代码工程的读数也不问。它读线、读设置链，一个字节都不写；这条线不在记录里时拒绝。

**插件的命令词走 `pluginCommand`。** 路由表里没有这个词时答 `{ plugin: null, ran: false }`——调用方
据此说「没有这条命令」；有的话就在本进程里按插件契约跑（`main(argv, ctx)`），跑完算 `ran: true`，
它答了文字就填 `text`（只做动作、不答文字的命令照样算跑过），`main` 交回一个数字就把这个数字填进
`code`——那是这个插件要调用方留下的退出码，交回别的（或什么都不交）时 `code` 是 `null`；抛出则
`ran: false` 并把那句话放进 `error`，抛出的错误自带 `code: 2` 时（用法错误）这个数字同样填进
`code`，其余抛出——包括自带别的数字的——`code` 是 `null`。这一格只认 `2` 一个值，不是一条
通用的退出码通道；不认的数字折成 `main failed` + `1`。插件自己的
stdout / stderr 是它在本进程里直接写的，调用方不必、也不能替它重印一遍。调用方拿到 `code` 就原样
交回。

**词表外的词由词面层先问一遍「是不是插件的」。** `answer()` 对不在表里的词只看一遍插件目录：
同一份装配既回答「这个词有人认领吗」，也回答「没人认领时顶层清单上该印哪些插件词」。认领了就走
`pluginCommand`（`input.assembly` 把同一份装配递进去，不再扫第二遍）；没人认领答 `code: 2` 加顶层
清单。插件目录读不出来时按「什么都没装」处理——与顶层清单同一份容忍，拼错的词因此照旧答那句可诊断
的拒绝，而不是从词面层抛出。
认领了的词也有一档这样的答复：插件命令的上下文带着本项目的图快照，记录读不出来（`ideas.json` 坏档）
时引擎答 `code: 2` 加一句点名插件、那个词与那条记录的拒绝（`Nothing was run`，并指向 `doctor`），
不把异常抛给宿主——工具面与面板写入口都只 await 这一句话，没有第二处 catch。

### 只读规划（`conductor.next`）

`next` 读图、线、交接单与派发记号，算出「下一步该干什么」，一个字节都不写：它不持锁、
不认领、不写 prompt、不碰执行者。写侧是各自只做一件事的动作：`conductor.settle` 收这一单
（判决进 path、认领放下、图落态、收尾插件缝跑完），`conductor.dispatch` 开一格自己的会话，
`conductor.advance` 把认领、材料、会话按次序串成一步（宿主自己推线时用）。回答本身就是一份计划：
挑中谁、为什么是它、被谁挡在外面、这一步之后停在哪儿。

动作是下面这几个词之一：`dispatch`（节点已被认领：交给执行者；它这一格的材料还没落时 `dispatch` 顺手
补上）、`open_node`（线手上还没有节点、或收尾空出了槽，该把排序挑出来的那几个钉下来）、
`stop_pipeline`（没得做了 / 有人叫停 / 这条线不在服务中）、`wait`（时候没到：交接单还没结果或
还是 `pending`、会话已经开出去了）、`ask_user`（状态自己说不清）、`no_cycle`（一条线都还没有，
开线是人的意思）。

- **ready 与 running 是读出来的标签**：ready = 自己是 todo、依赖都交付（悬空依赖视同交付）、
  且没有别的线拿着；running = 某条线此刻拿着的 todo。盘上只有三态与线的 `holding`，两个标签
  互斥、读的时候算，谁也不解释谁。
- **挑点只有一份排序**：紧急乘重要的次序在 `graph` 层只有一份（`rankScores` + `eisenhowerOrder`），
  `ledger.dag.list` 与规划都从它取，规划只按就绪、这条线自己的 `nodes` 子图与别的线的持有删行；
  一条线一次挑到 `parallel` 所容的槽位，被挡在外面的分开说明原因（子图里还有没就绪的 / 别的线拿着），
  并列按图上已有的稳定次序。显式暂停位与派生的归档态各自有一句自己的停手理由，都排在挑点之前。
- **停手只有两处，两处都摆在开工之前**：停手位先由节点自己的 `mode` 定（`checkpoint` 收尾即停、
  `manual` 的闸在会话里、`auto` 收尾就开下一个）；线自己的 `when_shelved` 决定节点没交付之后这条线走不走。
  没有第三个由数字推出来的停点：要跑到第几个节点就歇，把那个节点画成 `checkpoint`。
- **计划交动作，不交写侧的命令**：收节点、落 prompt、钉下一个这些机械步留在动作身后，计划
  只把「还没跑」这件事说成 `settling`。

问法（`NextQuery` 的可选字段，都可不给）：`cycle` 点名一条线；`after` 点名一个已经交回交接单
的节点，问「按它收，这条线会走到哪」（收尾预演，只算不写）。

命令面一眼对应：`plan` 读这份计划，`settle <node>` 收一单（预演是 `settle --dry-run`），`hold <node>`
钉住计划点的那个，`dispatch <cycle>` 开它的会话（预演是 `dispatch --dry-run`）；`advance` 是钉、材料、
会话三步的合成词，标准流程不必经过它。

## 插件

插件让引擎在固定的时机做固定的事；引擎不实现任何具体插件。一个插件是插件目录（缺省
`<root>/plugins`，一个插件一个文件夹）里的一个文件夹：一份纯数据的声明 `plugin.json`、一个
实现入口 `impl.mjs`，自带技能（`skills/<语言>/<方法>/SKILL.md`）也住在文件夹里、随插件装与
卸。装载只读声明、绝不执行它，时机的门才调用实现；实现装进本进程，插件命令也在本进程内
跑，不联网、不启动外部进程。唯一的例外是 file-split：它的收尾巡检要从
节点自己的树取改动事实——worktree 还在时起无 shell 的 `git` 子进程问它，
没有仓库的根上看文件的修改时刻；每一次问话都 fail-soft，答不上来就当
没有这份事实，读不出任何事实的收尾插不了任何东西（设计出处见
[../plugins/file-split/docs/design.md](../plugins/file-split/docs/design.md)）。

- **闭集校验**：声明的顶层键与每格的键都过闭集，未知键拒绝；声明可以列旋钮、读数、度量、
  来源、文件、命令、指南、前置依赖与合并策略。指南（`guides`）是插件自带、随插件走的文档：
  每格带自己的文件夹内路径（`{lang}` 是唯一的占位符，词面按调用方语言先解、再落到随包回退语言）、
  可选 `when_knob`（旋钮在链上的生效值不在场、off 或 0 时指南不生效）、可选 `reader`
  （`main` 缺省 / `subagent`）与可选一句话简介。`reader` 说的是**谁来读这份文档**：`main` 是本会话
  自己照着做的规程，`config describe` 把它的绝对路径附在答案尾部；`subagent` 是派出去那个会话的材料
  （一张角色卡），交到它手上的时机是它被派发的时候，所以 `describe` 的 `guides:` 块不列它——
  同一份答案既当规程又当别人的角色卡，读到的人只能自己分辨哪半是给自己的。简介只在 `--verbose`
  时跟在路径后面；全不生效时整段省略；
  声明点名的指南文件过一次在盘检查（`{lang}` 解到任一档回退语言在场即算在），与 `files` 的在盘
  检查同住一格（`folderProblems`，doctor 与运行期可用性都读它）——doctor 报出缺文件一条，可用性
  同把它当门槛：全档缺文件整个插件暂不可用（旋钮与门都不出场），补回任一档回退语言即恢复。
  `requires` 是前置依赖：一个非空的插件名表，
  引擎在装载与节点/线结算（`offer` / `check` 及其 `*_preview`）时逐一道问——任一前置插件没装
  （被禁用的插件不进装载表，读作没装）、声明读不动、或它自己的 `enable_knob` 在当前解析层级
  是 off，本插件这一轮就静默不触发，不报错也不留 WARNING（工作区不带那套套件是工作区的形状，
  不是插件的坏点）；这道门传递地走，前置的前置同样被问，祖先链上任一站不住（没装、坏声明、
  开关 off）都拦住整条下游——走链带着防成环的记认，两份声明互指前置也一次走完；父依赖先问、
  自己的开关后问，前置拦下的那一轮，自己的开关不再被问；不写这一格的插件没有前置，按自己的
  开关行事。
  合并策略写的是驱动实现的那条规则（`merge.strategy`，今天只有
  `by-entry`，按条目求并）：写一个驱动还没有的策略，声明期就拒绝、文案点名它还没实现——合并是一次
  进程调用，没有插件装载的上下文，执行归驱动（见 [merge.md](merge.md)）。旋钮格必带 `kind` 与
  `default`：`default` 写 `null` 表示这一格没有出厂值，
  写具体值就按它当出厂值（种类不合同样是声明问题）；字段缺席也是声明问题，整个插件不可用——
  不只是这一格落空。
  count 格还可带 `floor` 写这一旋钮自己的下限（1 及以上的整数；只许 count 带，别类带上或形状不对
  都是声明问题，`null` 与缺席读作没写、保持种类原本的 0 下限）：默认值低于下限是声明问题，
  写侧与读侧则照上面那条旋钮门的口径。
  时机有三个（close 收尾 / cycle_drain 子图排空 / dispatch 派发），与动作（insert 插入 /
  block 拦下）合成一格才算数——close 与 cycle_drain 只能插入，dispatch 只能拦下，声明出表外的格子、
  或只写时机不写动作，都是声明问题；两半都不写也可以——只带旋钮或只带命令的声明（`code`
  套件就是只带旋钮的那一种），它不占任何时机。
- **插入与拦下两道门，加一道排空门**：收尾插入——插件交一份 offer（节点标题、去重身份、正文），经核心
  机制落图，节点、spec.md、依赖边都成为图的一部分，并染色进所属线的 `nodes` 子图；`cycle_drain`
  插入——线自己的子图清空且手里空着时被问，插出的节点同样染色进这条线，下一轮照常调度；派发拦下——
  各家各交一句理由，任何一家拦就是拦（错误码 `dispatch_blocked`，理由逐条列在错误文案里）。插入只
  发生在收尾与排空这两步——都在 `settle` 的同一把锁内串行（见推线几步的口径）；`next` 是只读规划，
  不写记录、不插节点。
- **offer 的去重身份**：offer 可带 `identity`（度量的方法名，或插件自己的名字；缺席读插件名），
  落地的节点把它写进 `inserted_by` 格。`ctx.nodesInsertedBy(identity)` 读回还开着（todo）的同身份
  节点——一度量同时只有一个活节点，就是靠这一格去重。
- **每个时机欠一份预演**：实现入口在 `offer` / `check` 旁边交出 `offer_preview` / `check_preview`，
  同一条判据、同一套上下文——预演的上下文能读（`knob` / `reading` / `capture`），`run` 拒跑并留
  一句 WARNING（效果归真时机）。没有预演的插件照常在真时机里生效；预演时它被跳过、留一条点名的
  WARNING，`doctor` 把这条缺口当提示列在插件面里（不是声明问题、不判红）。
- **记录跟着目录走的那一步也归主人**：`migrate` 改记录目录名时，插件自己的记录里若有指向记录目录内的
  路径，实现入口在 `offer` 旁边再交一道 `plan_paths_moved(change, ctx)`（`change` 是新旧两个目录名）：
  引擎不读也不写那份记录，只把这一格交给它，它在自己那把锁下改一遍，交回 `{ pending, rewritten }`
  两个数供报告。没有这道门的插件照样工作，只是这一步不做，`migrate` 的 WARNING 点名它。
- **运行时容忍、doctor 严格**：坏插件在运行时折成一句 WARNING、这一轮不出力，主流程照常；
  doctor 把坏点逐条列出——声明、实现装载、自带技能、认领的来源，外加对着替身项目把实现
  真实问一遍（声明配了门而实现缺入口、答非所问都算坏点）——另报两张撞名表：插件旋钮撞
  内置设置名、插件命令撞核心动词，都是核心赢并报告。
- **宿主上下文**：插件在一个时机看到的是调用方已读好的现场（线记录、手里的节点、交接单、
  图快照）加几样能力：按名字取旋钮（走 `superworker.config` 的整条解析链，插件声明的旋钮并入同一张
  清单）、取读数（`ctx.reading(key)`：声明里 `source: ticket` 的格子从交接单的 `outputs.reading` 取；没有
  任何声明点过这个 key 时也读交接单的同名数（调用方点的是那个名字）；**有声明点过、但那个来源没人服务**
  （`doctor` 报的那条未服务声明）时读 `null`——注册表不肯供的数，判断也不该拿到）、按去重身份取还开着的
  插入节点、在本进程内跑一个插件命令（交回它是否真的跑起来了：词没人
  认领、实现没有入口、命令抛错都是没跑起来；跑完而没答文本仍算跑起来了）、节点 spec.md
  的落点、把命令行上一个目录换成「它落在哪个项目根上」（`ctx.projectRootOf(named, start)`：运行期与
  doctor 替身两处装配递进去的都是引擎那一个 `projectRootOf`，插件问到的就是引擎自己的词答的那一个
  答案；linked worktree 的 checkout 根回溯到主树，其余原样——插件的命令面因此只认这一格，识别规则
  只在 `src/paths.ts` 一处），以及记录底座 `ctx.base`——插件自己的记录层从这一格取机制：记录在
  盘上的字节格式、读、原子落盘、跨进程记录锁（带进程内排队）、两种时刻拼写、平台行尾、记录目录的
  落点（`recordDir(root)`，插件自己的记录挂在它下面；插件文件夹不再自己拼 `.superworker`）、节点自己
  工作树的落点（`worktreeDir(root, nodeId)`：`<record>/worktrees/<短 id>`，并行档那一段是引擎布局的；
  短 id 的宽度归引擎（`graph.short`），插件交完整节点 id、不自己截，手里没有 id 时答 `null`）、
  自己那份声明的读（`declaration(moduleUrl)`：交自己的 `import.meta.url`，答旁边 `plugin.json` 的解析
  结果，每进程只读一次；缺席、读不出、顶层不是对象一律答 `null`）、
  项目设置原文的读（`projectSettings(root)`：
  `.superworker/config.json` 解析成一个对象，缺席、读不出、顶层不是对象一律答 `null`——手改的设置
 文件里一个笔误不该叫停一次收尾）、命令面向人打印的三件（`jsonText(value, indent?)` 一行 JSON 加本
 平台行尾、`numberText(value)` 六位有效数字的拼写；进位落进定点写法，999999.7 印成 `1000000`、
 `listing(groups)` 一张清单的薄形状——每个状态组一行组头带条数，组下每行几格用两个空格隔开，
 与 `dag list` 同一份规则，`src/listing.ts` 是它唯一的一处）与
  命令面骨架
  （一段文本的字节拼写不在这一格：记录永远是 LF，引擎自己那一份从 `src/jsonio.ts` 取，插件要落自己
  的文本时按它自己记录的口径自己编码）；
  记录的落点、锁路径、词汇与命令词归插件自报，底座本体引擎只有一份（`src/plugins/base.ts`），插件
  不经这一格够不到它，不读这一格的插件照常工作。读图与读线册也从这一格取表：`readGraph` 是图那张表
  唯一的读（就是 `src/graph.ts` 的 `readNodeTable`），`readCycles(root)` 是线册那张表唯一的读
  （`src/cycles.ts` 的 `readStateLedger`：`cycles` 表缺席或不是表读空、不是线记录的那格丢掉，每条线
  的 `holding` 已归一成规范形状 `[{id, since}]`——两种盘上形状与空串规则都归引擎），插件不自己读
  `ideas.json` / `state.json`、也不自带第二套容错。验收那道判断还从这一格取两个机内落点：
  `hostCapability(root)`（宿主的能力声明 `<record>/meta/host.json`，落点由 `src/paths.ts` 的
  `hostCapabilityPath` 认领：交回落点与 `fork` 读出，缺席、读不出或不是 `fork: true` 一律读 `false`）与
  `readRouteSession(root, cycleId)`（一条线的路由锚点 `<record>/meta/routes/<线>.json`，落点是
  `paths.routeSessionPath`、读法是 `sessions.readRouteSession`：交回落点与那一个会话 id，没有锚点读
  `null`）——插件里不再出现 `meta` / `routes` 字面量。命令面骨架吃的是插件自己那张表，另有几格
  按词声明：`eol`（这个词的文本用哪个行尾）、`refusalHead`（拒绝只答句子，还是把用法页的头
  一行带在它前面）、`emptyArgv`（一行没点动词算求助还是算拒绝）、`lineChecks`（写动词的行在
  拿锁之前先过哪道自检，被它拒掉的一行在盘上不留一个字节）、`contextOf`（一行能点名别的项目
  时它跑在哪个上下文下，写动词的锁也落在那个上下文上）。没声明的格子取接缝的默认：平台行尾、
  带上那个头、算求助、不查、调用方交进来的上下文。预演时上下文多一格 `preview: true`，
  `run` 拒跑。插件可用 `enable_knob` 挂自己的开关，开关解析出 off 就整轮跳过；`requires` 点了前置时
  同一道门还问前置（见上一节闭集校验里的 `requires`），任一前置不满足同样整轮静默跳过——真时机与
  预演走的是同一道门。
- **出口**：插件契约的类型经 `src/index.ts` 按类型出口。

## 执行者接缝

- `interface Executor { dispatch(request: DispatchRequest): Promise<OpenedSession> }` ——
  引擎之外的执行只从这里交进来；接口上没有拉起进程、打开会话的入口。派发把节点交给一个会话，
  promise 在会话**开着**的那一刻结束：节点的结果由 worker 写成交接单、再由 `close` 结算。
- `class SimulatedExecutor implements Executor` —— 模拟开出一个会话：按次序交回 `sess-1` /
  `sess-2` …，并把收到的每次派发请求记在 `dispatched` 里；脚本是 `'open'`（缺省）、`'throw'`
  （开不出会话就抛）或 `'hang'`（永不落定），给函数就按请求与序号逐次现算。
- `DispatchRequest { cycle?; node?; role?; inserted_by?; prompt; model?; dryRun? }`，
  `OpenedSession { sessionId?; host? }`。`inserted_by` 是收尾或排空插件把节点插上图时落进记录的
  那格身份（offer 去重身份的那一格）：派发照记录原样带给执行者，执行者侧分辨「插件插的一步」
  与「人钉的一步」只看这一格，不必回头读记录；人加的节点不写它。后几格都由派发这一次调用现读：
  - `model`：这场会话用哪条模型路由，整格交给执行者。它是**这台宿主**该用的那一条：链上的
    `model` 表逐宿主合并后取这台宿主的格子，所以一条只给别的宿主写过模型的线，在这台宿主上
    仍然取宽层为这台宿主写的那条。次序是本次调用点名的 `model` > 链上这台宿主的格子 >
    机器的 `DSH_CONDUCT_MODEL`（只填**驱动宿主**那一格）；都没说时缺席，执行者自己的缺省说了算。
  - `dryRun`：演练档开着时是 `true`（缺席即关）。调用照做、回执照给，但执行者不许真的开一场会话。

## 运行时开关

环境变量，读在**每次调用**上，不在 import 时缓存。显式选项永远压过它，它压过出厂缺省；一个都
没设时，行为与没有这些开关时一字不差。

| 开关 | 读在哪 | 语义 |
| --- | --- | --- |
| `SUPERWORKER_HOME_DIR` | 机器层设置的 home | `<home>/.superworker/config.json` 的 home；沙盒靠它把机器层关进临时目录，不碰真的 `~/.superworker` |
| `SW_DOORS_DIR` | 统一宿主门牌目录 | `<doors>` 的直接覆盖，压过 `homeDir`、`SUPERWORKER_HOME_DIR` 与用户家目录推出的位置；`~` 开头按本机 home 展开 |
| `SUPERWORKER_PLUGINS_DIR` | 插件目录 | 一个插件一个子目录的那个目录；去掉首尾空白，空值读出厂缺省 `<root>/plugins`；以 `~` 开头的路径按本机 home 展开（光杆 `~` 就是 home 本身） |
| `DSH_CONDUCT_SPAWN_DRY_RUN` | `conductor.dispatch` | 演练档：值不是 `''` / `0` / `false` / `False` 就是开，请求多带 `dryRun: true` |
| `DSH_CONDUCT_MODEL` | `conductor.dispatch` | 下一场会话用哪条模型路由（整格交给执行者）。它只填**驱动宿主**那一格：一次调用只说得出一台宿主认的词，把它交给别的宿主就是泄漏。本次调用点名与链上这台宿主的格子都压过它；都没说时这一格缺席，执行者的缺省说了算 |
| `DSH_SESSION_ID` | 登记节点的三个动作（`ledger.dag.add` / `addMany` / `split`） | 本进程自己的会话 id：登记节点时作为这个节点的 discussion 会话记进它的会话档。尽力而为，写不进去也不回滚已登记的节点。本引擎只在登记节点时读它 |

除演练档外，其余开关都把值去掉首尾空白之后再用，空值当没说；路径形的值里 `SUPERWORKER_PLUGINS_DIR` 与
`SW_DOORS_DIR` 认 `~`（展开到本机 home），其余开关按写下的字面读。演练档是例外：它原样读、不去空白，值只在 `''` / `0` /
`false` / `False` 四个词上是关——`' 0 '`、`'   '` 都算开。

## 可判定错误码

错误码就是契约，文案由调用方自己写。`RecordError` 带 `code`（下面这些词）、`path`（出错时面对的那份
记录或那把锁）与 `message`；判一个抛出的值是不是带某个码的 `RecordError` 只读 `code`，不碰文案。

| 层 | 错误码 | 什么时候 |
| --- | --- | --- |
| 底座 | `invalid_utf8` | 读到的字节不是 UTF-8 |
| 底座 | `parse_failure` | 字节是 UTF-8，但 JSON 解不动；顶层不是 JSON 对象的记录文档也答这个码（`state.json` 与 `ideas.json` 各有一道形状门——把坏文档读成空记录，会让读者把「什么都没握」「图上没有节点」当真） |
| 底座 | `lock_timeout` | 等锁到上限都没拿到，什么都没改 |
| 设置 | `unknown_key` | 旋钮名不在清单上（拒绝里把可配的名全列出来） |
| 设置 | `invalid_value` | 值不合种类：写侧拒绝，什么都没写 |
| 设置 | `layer_not_allowed` | 这个旋钮不收要写 / 要读到的那一层（拒绝里点名它收哪几层） |
| 设置 / 记录动作 | `cycle_not_found` | 点名的线不在这个 `state.json` 里（设置的线层与线动词是同一个码） |
| 设置 | `node_not_found` | 点名的节点不在图上，或它的拼法当不成一个节点目录名（分隔符、`.` / `..` 都当不成路径）；空 id 不归这个码——它在更早的层参数校验里就是 `TypeError` |
| 设置 | `ambiguous_holder` | 一个节点被两条线同时认领，节点读数落不到线层：不猜是哪条，线层不读 |
| 设置 | `not_a_project` | 交给设置动词的那个目录自己没有 `.superworker`（不往上猜） |
| 设置 | `invalid_config_file` | 那一层文件的 JSON 顶层得是一个对象（键 -> 值），别的形状报这个码 |
| 设置 | `worktree_mode_unsupported` | 按模式读 `worktree_mode` 读到的不是 `off` / `fork`（`reuse` 一读到就拒绝）；模式原样交回，什么都没改 |
| 记录动作 | `node_started` | `dag split` 点名的节点已经开始（已交付、被某条线握着、或它的 id 已出过某条线的 `path` 步）：这个动词只换还没开始的节点，图与线册一个字节都没动 |
| 流水线 | `dispatch_blocked` | 派发被门拦下：插件的拦下缝（理由逐条在文案里），或线自己的调度闸（暂停位 / 已归档，文案即闸句、带放行命令）；什么都没改 |
| 流水线 | `nothing_to_settle` | 收线结算被拒：这个节点的交接单缺席或还是 `pending`，没有判决可结算 |
| 流水线 | `not_holding` | 点名的节点不在这条线的认领名单上：票没处写、这条线没东西可结算 |

其它磁盘失败（权限、路径越界……）按 Node 自己的错误抛：那些本来就带可判定的 `code`，底座不再
叠一层词汇。

## 冻结的记录类型

五种记录的形状（类型、键名、取值词汇）在 `src/types.ts`，落点如下：

| 记录 | 落点 |
| --- | --- |
| 节点 | ideas.json 的 `nodes` 表值 |
| 线 | state.json 的 `cycles` 表项 |
| 问题 | issues.json 的 `issues` 表值 |
| 交接单 | signals/&lt;线&gt;/&lt;节点&gt;.json（整个文件就是一条记录） |
| 会话档 | meta/sessions/&lt;节点&gt;.json |

指令清单是第六份记录，归仓库自带的 `instruction` 插件：形状、落点（该插件自己读写的
`.superworker/instructions.json`）、它的锁路径、词汇与「键序即构造序」那条字节习惯都在
`plugins/instruction/`，字节格式、锁协议与时刻的拼写走底座那一份，引擎不读也不写——
引擎的源码树里没有这条记录的拼写，那个插件的装与卸不改变引擎的任何一格。

脑洞池是第七份记录，归仓库自带的 `spark` 插件：形状（`id` / `title` / `note` / `status` /
`promoted_to` / `created_at`）、落点（该插件自己读写的 `.superworker/sparks.json`）、它的锁路径
（`.superworker/meta/sparks.lock`）与词汇（`open` / `promoted` / `dropped`）都在 `plugins/spark/`，
字节格式、锁协议与时刻的拼写同样走底座那一份，引擎不读也不写——引擎的源码树里没有这条记录的
拼写，那个插件的装与卸不改变引擎的任何一格。

时刻有两种拼写，都是 UTC 加字面 `Z`：微秒形用于节点与问题的时刻；秒形用于线、交接单与会话档。

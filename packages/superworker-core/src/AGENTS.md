# src/ — 引擎本体：记录动作、推线、设置、记录 IO 底座与插件框架
> 本文件是路牌，上限 15 行：一行一条、一条一个意思——只说这一层有什么、什么时候看；文件清单、函数清单与读数归代码。

**硬边界由 `tests/guard.test.ts` 钉着**；口径见 [../docs/rules.md](../docs/rules.md)。
- `open.ts` `index.ts` `ledger.ts` `types.ts` `node-runtime.d.ts` — 句柄的装配、四个命名空间、包的出口与冻结的记录类型（含 Node 内置面声明）
- `dag.ts` `graph.ts` `cycles.ts` `planner.ts` `plan-types.ts` `conductor.ts` `prepare.ts` — 记录动作面与推线：图、线、只读规划、计划词汇、派发准备、收尾结算，以及交接单形状与插件命令词的路由
- `dag/` `cycles/` `conductor/` — 三个命名空间的动词分组子模块：入口只捕获根并接线，动词实现按组住在这些子目录里（改动动词时看入口与对应分组）
- `config.ts` `sessions.ts` `env.ts` `clock.ts` `tempclean.ts` — 设置解析链、会话档、运行期开关、时刻、临时清理
- `paths.ts` `jsonio.ts` `ledgerlock.ts` `errors.ts` `fs-helpers.ts` `state.ts` `signals.ts` — 记录 IO 底座：落点（含「哪个目录是项目根」）、读写、锁、错误码，行表与交接票的读取原语（不依赖设置链与线动作）
- `legacy.ts` `migrate.ts` — 旧记录目录唯一的事实来源（在不在、认不认得出、迁不迁得动）与把一份工作区的记录搬进 `.superworker` 的那个词；doctor 与 migrate 共用同一份前置判断
- `initledger.ts` `git.ts` `executor.ts` `doctor.ts` — 立起 `.superworker` 并接上 git（布局表、exclude 行、git 事实与合并驱动的注册各在 `initledger/` 下的一支）、记录与 git 那半体检、git 接缝、执行者接缝
- `merge-ledger-bin.ts` `ledgermerge/` — 唯一的进程入口与它背后的合并驱动
- `words/` — 词面：一张词表与它的解析、打印、读法与路由（`answer` / `describe`），命令面与 agent 面共用的那一层；接缝全部经 `WordsIO` 注入。动词实现按词族分组住在 `words/verbs/` 下，导入路径仍经 `verbs.ts`
- `hosts/` — 主机发现的接缝契约类型（`HostsProbe` 与读数形状）；发现与回环探测实现在宿主半端，经 `WordsIO.hostsProbe` 注入词面
- `plugins/` — 插件框架：声明校验、装载、时机门、命令词路由表（`commands.ts`，核心词由词面层交入）；交到 `ctx.base` 的底座、命令面骨架（`base.ts` / `verb-surface.ts`）与 `ctx.projectRootOf` 那一格（引擎 `paths.ts` 的那一个函数，此处只负责递）也在这层

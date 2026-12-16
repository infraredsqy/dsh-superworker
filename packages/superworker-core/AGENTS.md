# superworker-core — 纯 TypeScript 的 superworker 引擎：记录、线、设置与推线；`superworker` 词面与超级工坊的宿主半端都从这一份读

> 本文件是路牌，上限 15 行：一行一条、一条一个意思——只说这一层有什么、什么时候看；文件清单、函数清单与读数归代码。

**动手之前先读 [docs/rules.md](docs/rules.md)** — 这个仓的法：硬边界、记录的落盘口径与测试的规矩。

- `docs/` — 接口面、合并驱动与法（见 [docs/AGENTS.md](docs/AGENTS.md)）。改接口、动合并、拿不准边界时看
- `src/` — 引擎源码：记录动作、推线、设置、记录 IO 底座与插件框架（见 [src/AGENTS.md](src/AGENTS.md)）
- `tests/` — 单测与守卫（见 [tests/AGENTS.md](tests/AGENTS.md)）。改逻辑或加用例时看
- `fixtures/` — 跨平台共享的 `.superworker/` 记录、公共词表与跨宿主契约夹具（`cross-harness/`：自包含的只读样例与零依赖校验器，见 [fixtures/cross-harness/AGENTS.md](fixtures/cross-harness/AGENTS.md)）。要给外部仓库或别的实现对齐磁盘格式或控制面协议时看
- `plugins/` — 仓库自带的八份插件：代码工程套件、问题池、脑洞池、指令清单、验收、测试耗时度量、大文件自动拆分，与随发布件走、由宿主的技能提供方按工作区供显隐的两份管线指令（见 [plugins/AGENTS.md](plugins/AGENTS.md)）
- `package.json` `tsconfig.json` `tsdown.config.ts` `vitest.config.ts` — 包的形状（私有、唯一进程入口）与构建、测试口径。改发布面或构建时看
- `.superworker/` — 这个包自己不立记录目录：引擎操作一律在临时目录做；管线的记录在仓根那一份（gitignored，跟着那个工作区走）
- `.tmp/` — 临时产物，随时可删，不进版本库

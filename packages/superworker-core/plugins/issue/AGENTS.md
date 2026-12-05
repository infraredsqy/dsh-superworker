# issue/ — 问题池插件：收尾时认池子的加权读数，越过声明的线就插一条维护节点

> 本文件是路牌，上限 15 行：一行一条、一条一个意思——只说这一层有什么、什么时候看；文件清单、函数清单与读数归代码。

- `plugin.json` — 声明：旋钮、读数、度量、命令面与自带的文件。这几样的唯一权威，先读它；每档权值是代码里的常量，不在这份声明里。这个插件是唯一「记录面 + 执行面」都有的：`issue_pool` 是执行面的开关，出厂 `off`，设置页把它列在安装开关下面（本机默认）
- `impl.mjs` — 实现入口：收尾那一步读池子、判越线、交一条插入 offer；记录目录改名时应答 `plan_paths_moved` 门，把池子的 `plan_path` 交给池子自己的写者
- `tools/` — `issue` 的命令面与池子存储（`.superworker/issues/issues.json`）；`storage.mjs` 的 `SEVERITY_WEIGHTS` 是每档权值的唯一一处，命令面与面板读数都从它取；`repointPlanPaths` 是那次改名的唯一写者（自己那把 `issues.lock` 下）
- `skills/` — 随插件装与卸的技能，zh / en 各一套：scan 扫、discuss 和用户裁定、repair 修到线下
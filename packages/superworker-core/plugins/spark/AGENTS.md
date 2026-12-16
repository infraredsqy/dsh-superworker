# spark/ — 脑洞池插件：`spark` 这组词、`.superworker/sparks.json` 这份记录与它自己的锁

> 本文件是路牌，上限 15 行：一行一条、一条一个意思——只说这一层有什么、什么时候看；文件清单与函数清单归代码。

- `plugin.json` — 声明：认领的命令词与自带的文件。唯一权威，先读它；插件只占命令面、不占时机格（declare.ts 的 spared 分支）
- `impl.mjs` — 实现入口：命令面转发到 `tools/`；脑洞不进图，这个文件夹不写 `ideas.json`
- `tools/storage.mjs` — 池子的落点（`.superworker/sparks.json`）、词汇（`open` / `promoted` / `done` / `dropped`）与它自己的锁（`.superworker/meta/sparks.lock`）；字节格式、锁协议与时刻走 `ctx.base`。记录是「顶层 `version` + 一个集合键、每项自带 `id`」的形状，合并驱动按条目合并，布局文件无需改动
- `tools/commands.mjs` — `spark` 的五个动词：`add` / `list` / `promote` / `done` / `drop`；升级只记录关联的节点 id 或 Cycle 名，`done` 记下管线外已完成，不碰图

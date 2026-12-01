# 手动开局与选线

> 何时读本文件：用户手动输入 `/sw-conduct`（无节点参数）、`/sw-conduct status` 或直接描述需求开跑，且**不是** `[pipeline]` 管线派发时。

先执行 `cycle list` 查看现有线，再按输入分流：

| 输入与当前状态 | 执行动作 |
|---|---|
| `/sw-conduct status` | 执行 `cycle list` + `cycle current`，只读汇报，不推进 |
| `/sw-conduct`，恰好 1 条 `running` 线 | 执行 `advance --json` 继续推进 |
| `/sw-conduct`，多条 `running` 线 | 裸 `advance` 会被拒并列出候选；把候选报给用户，按用户点名执行 `advance --cycle <cycle_id> --json` |
| `/sw-conduct`，仅有 `waiting` / `idle` 线 | 列出候选由用户点名（不要替用户选），确认后直接执行 `advance --cycle <id> --json`（若停在检查点先 `dag approve <node_id>`；要重做 `shelved` 节点先 `dag revive <node_id>`） |
| `/sw-conduct`，尚无任何 cycle | 走下方「开机」 |
| 用户直接说要做的事，尚无 cycle | 走下方「开机」，`--title` 填用户原话 |

## 开机（无 cycle 时）

前提：图里必须已有就绪节点，且它们属于这条新线——用 `--nodes` 染入（或事后 `cycle add`）。空图直接刹车，提示用户先去 `/sw-route` 建图。

```pwsh
cycle start <slug> --title "<用户原话>" --nodes <就绪节点 id>
advance --json
```

- 多条线可随时并行创建；不带 `--cycle` 的调用落到默认线指针（`current`）命中的线——需要别的线时显式点名 `--cycle <id>`。
- `cycle start` 的 `--nodes` **必填**（start 要染色并钉节点；一条没有染色任何节点的线会拒绝开机）。染进去的节点就是这条线的全部子图：本线只调度它们。`kind` 缺省 `code`；纯净执行线传 `--kind none`（按类型订阅的插件一概不触发）。`--title` 只填用户原话，仅用作 cycle 名称，不进入任何 prompt。
- 若本线 `plan` 因「子图为空」停下、但图上仍有未归属节点，不要在这里直接改图或强行 `cycle add`，告知用户先归属节点（或运行 `/sw-route`）。

## `advance` 之后的收手规则

`advance` 会按图排名钉住可用槽位（最多 `parallel` 个）、落地 prompt 与本轮 run 文档，并交给执行器开出会话：
- **有宿主 opener**：宿主当场开出新会话，本会话到此结束，**不要等待**。
- **无 opener**：返回 `spawn_error` 且不认领任何节点，点名面板；把 prompt 路径与调用行（带 `[pipeline]`）交给用户后收手。

收手前告知用户本轮会推进到哪里；全自动模式可说明：「已进入全自动，会持续推进到图里没有就绪节点，或达到本线的 `stop_after_nodes` 上限。」

> 推进边界由节点 `mode`（如 `checkpoint`）、`when_shelved` 与 `stop_after_nodes` 实时推算：到达停点时 `advance` 返回 `stop_pipeline` 且不钉新节点，放行对应停点后再 `advance --cycle <cycle>` 即可继续（原理见 [`conduct-state.md`](conduct-state.md)）。

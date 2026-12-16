# DSH 派发故障排查（Flight Manual）

> [`conduct-dsh-dispatch.md`](conduct-dsh-dispatch.md) 的按需故障恢复手册。

- **启动被拒**（`no-session-service`、`prompt-missing`、`open-failed`）：不写 `started` 认领。面板向用户展示返回的 `detail`，自动接力仅记一行 warn 日志而不向事件总线抛异常。
- **会话已开但认领未落盘**：盘上已有 prompt 但无 `started`，再次派发会重复拉起会话；应按错误提示补写认领或撤销后重试。
- **会话已死但认领仍在**：`started` 存在期间 `plan` 不会重派。人工恢复：`cycle retry <cycle> <node> --drop`（清除认领与旧交接票）→ `hold <node> --cycle <cycle>` → `dispatch <cycle>`。外部路由上的 `ERROR` 终止则先走下方自动恢复链。
- **外部路由停滞**：外部会话不上宿主事件总线。检查宿主日志中的 `external stop` 记录，确认回调是否被忽略（未在册或未空闲）或轮询是否降级/不可达。
- **外部 `ERROR` 自动恢复**：仅当外部终止原因为 `ERROR` 且计划仍为 `wait` 时，触发有界自动恢复（原模型重试 → 备选模型 → 本宿主 DSH 兜底），其余终止原因直接等待不重试。进度记录在 `external stop` 与 `dispatch relay recovery` 日志中。
- **外部通道与审批预检**：派发优先走 Sidecar 控制面，不可用时降级为 hub（鉴权失败除外，直接拒绝）。遇到 `approval-required` 时按宿主策略告警放行或拒绝；切至无人值守或仅告警模式即可继续。
- **双线并行撞 `index.lock`**：同一工作树内另一条 cycle 正在执行 git 引起的瞬时冲突。等待数秒重试 2–3 次；若仍未释放，停手交由用户处理，严禁删除存活进程的锁文件。
- **排查顺序**：面板看不到会话 → 检查工作区挂载；按钮被拒 → 阅读返回的 `detail`；因缺少 opener 被拒 → 属无启动能力进程的预期行为，非配置错误。

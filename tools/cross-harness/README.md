# 跨宿主接力实验

EXP3 复用 EXP2 的八格图和逐字节判据。将 t1、f1 交给 Codex，追加 DSH 验收格 v。两条线都在独立的本地 Git 仓库运行，每次用新目录，旧现场可继续核对。

```text
                    s DSH
              ┌───────┼────────┐
          t1 Codex   m1 AG    b1 DSH
              │       ↓        ↓
              │      u AG     b2 AG
              │       └───┬────┘
              │        f1 Codex
              └───────┬───┘
                    f2 AG
                      ↓
                    v DSH
```

## 准备

在 DSH 仓根运行，使用 Node.js 26+、Git 和本仓构建的 Core。首次使用先装好仓库依赖。

```pwsh
pnpm --filter superworker-core build
node tools/cross-harness/prepare.mjs --root ../sw-cross-exp3
```

目标目录由脚本新建。只在该目录建立一个无远端的 Git 仓、一个基线提交和本地台账。每格有独立的 spec 和选型，模式为 auto/light，三路并行、独立工作树，跳过额外复审、文档同步和自动维护。准备完成时只有 s 就绪，尚未认领或派单。

模型可用 `--dsh`、`--antigravity`、`--codex`、`--effort` 覆写，最后一项用于 Codex。选型只写在实验节点上。用各端的 `hosts --models <host>` 核对本机可用的 ID。

## 实机接力

先在 Antigravity 打开实验目录，建议也在 Codex 共享桌面打开它，提前处理首次访问的文件夹信任提示。DSH 无需预先打开目录。以下是从 Codex 对该目录调用的 SuperWorker 命令，先看计划和宿主预检，开跑时只发一次 advance。

```text
plan --cycle exp3-mixed --json
cycle preflight exp3-mixed --json
advance --cycle exp3-mixed --json
```

观察 s 后的三路并发，以及 u 和 b2 汇入 f1、t1 和 f1 汇入 f2。每个执行聊天按 sw-conduct 自行结算并接力。f2 按实际结算顺序拼接八行总单，v 独立核对后写自己的文件。若中途有人补推或改派，验收时单独注明。

## 复核

```pwsh
node tools/cross-harness/verify.mjs --root ../sw-cross-exp3
```

只读核对结算、依赖、目标宿主、已有的运行会话注记、文件字节、总单顺序和各格提交。并行时 Git 提交顺序与结算顺序可以不同。

实机方向另查发起聊天的 `advance --json` 回执。用 `spawned` 对照脚本列出的会话或节点 ID，`spawn_skipped` 不算新派发。依赖图只能预测方向，缺失的会话注记会标出。用原聊天核实实际模型和是否有人工补推。

| 预期方向 | 目标节点 |
| --- | --- |
| Codex → DSH | s |
| DSH → Codex | t1 |
| DSH → Antigravity | m1、b2 |
| Antigravity → Codex | f1 |
| Codex → Antigravity | f2 |
| Antigravity → DSH | v |

## 复跑双宿主基准

```pwsh
node tools/cross-harness/prepare.mjs --exp2 --root ../sw-cross-exp2-new
```

EXP2 从 DSH 发起，线名 `exp2-mixed`。t1、f1 仍由 DSH 接手，到 f2 收线。复核命令自动识别 EXP2，也能直接核对旧实验目录。

离线回归用 `node --test tests/cross-harness-rehearsal.slow.test.mjs`。测试使用临时仓库、真实 Core 和模拟执行器，不消耗模型额度。

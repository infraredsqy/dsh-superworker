# Git 同步、记录仓库与 Worktree 手册

> 何时读本文件：当 `config describe` 的 `guides:` 块返回本文件（`worktree_mode != off`）时读取；此外在中途切换 `worktree_mode` 为 `off` 后恢复并收尾已有注册 worktree、准备第 0 步遇到同步冲突、或需要提交记录仓库时也读取本文件。

## 一、`.superworker/` 的同步与冲突处理

记录归跑管线的这台机器：它不进项目仓库（`init` 把 `/​.superworker/` 写进仓库的 `info/exclude`）。除非它自己立了仓库（存在 `.superworker/.git`）——那时历史、远端与合并都归那一份。记录只在本机时，换机、重克隆与 `git clean -xdf` 都会带走它。

### 准备第 0 步：拉取同步

**两条命令都必须在项目根执行**（fork 模式下切勿在 worktree 目录内执行 `git -C .superworker`）：
- 记录（存在 `.superworker/.git` 且有远端时）：`git -C .superworker pull --rebase`（独立于项目主树，不受主树未提交改动影响）
- 代码（有远端时）：先执行 `git fetch` 更新远端跟踪引用；**仅当主树无未提交的已追踪改动且无进行中的 git 操作时**才执行 `git pull --rebase`。若主树有无关未提交改动，**绝不强跑 `git pull --rebase`、绝不自动 stash/reset/checkout**——在 `run.md`「已核事实」中诚实记下实际基线 `HEAD` SHA 与相对上游的落后提交数（若有），直接从该已提交 `HEAD` 继续（`fetch` 不代表已集成远端提交）。
- 无 `git remote` 的仓库直接跳过 pull 与 push。

### 冲突处理

- `.superworker/` 下的记录 JSON 由自定义合并驱动处理（图、cycle、指令、交接单按领域规则合并；其他带集合键且项含 `id` 的 JSON 如 `.superworker/issues/issues.json` 按条目求并）。
- `config.json` 显式退出合并驱动，两侧均改时按冲突保留本侧交用户裁定。
- **遇到合并驱动报错或代码冲突**：严禁自行乱合。若卡在 rebase 中途，先 `git rebase --abort`（记录仓库则 `git -C .superworker rebase --abort`）还原现场，再上报用户。
- 若被本地未提交改动阻塞（多为上个会话提交未落地），重试一次；仍失败则停手问用户。

### 收尾第 7 步：提交关节点记录

节点代码与文档已在第 3 步收成主树的一次 `feat:` 提交；第 7 步只收关节点命令写入的图、cycle 与交接单（整盘一份，并行节点可能已顺手提交）：

- **有记录仓库（`.superworker/.git`）**：连同本节点的 `run.md` 与报告集一起提交到记录仓库：
  ```pwsh
  git -C .superworker status
  git -C .superworker add -A
  git -C .superworker commit -m "chore: record node <节点id> close (slip, cycle state)"
  git -C .superworker push        # 有远端才推
  ```
- **没有记录仓库**：跳过此步，记录留在本机磁盘。

`git push` 被拒（非快进）时：**仅当主树无未提交的已追踪改动且无进行中的 git 操作时**先 `git pull --rebase` 再推（冲突交用户）；若主树存在未提交改动，**绝不强跑 `pull --rebase` 或自动 stash**——停手告知用户本地提交 SHA 与已完成 `settle`（无需重收），由用户择机同步推送后执行 `advance --cycle <cycle>` 即可。

### 记录被项目 git 跟踪时

旧工作区可能把 `.superworker/` 提交进了项目仓库；记录不该待在那里，`init` 见到这种状态会拒绝落任何字节。修复由 agent 自己敲这两步：

```pwsh
git rm -r --cached .superworker      # 只出索引：磁盘文件与历史都不动
git commit -m "chore: untrack the superworker ledger"
```

再跑一次 `init` 补上 `info/exclude` 里那一行，`doctor` 的 `record-tracked` 格随之转绿。此后 `.superworker/` 不再被 `git add .` 扫进去。

---

## 二、`worktree_mode` 与 Fork / 合回规程

`worktree_mode`（通过 `config describe --node <id>` 查看生效值；支持 `cycle > project > global > 默认`，修改用 `config set worktree_mode <值> [--cycle <cycle>]`）三档行为：

| 档位 | 行为 |
|---|---|
| `off` | 主树直做，无 fork 与合回。改动路径**互不重叠**的多个 cycle 或 `parallel > 1` 可配合 `SKILL.md` 的定向提交纪律（`git add -N` + `git commit --only`）并行；**改动同一共享文件**时在同 cycle 内靠依赖边串行，跨 cycle 改同一文件请切为 `fork` |
| `fork`（默认） | 每节点独立新 worktree，快进 squash 合回后删除 |
| `reuse` | 工具暂未支持：读到此档停手交用户改档，**严禁手工 `git worktree add` 凑数** |

以下规程适用于 **`fork` 档**（以及中途从 `fork` 改为 `off`、但磁盘仍存在有效注册 worktree 的在跑节点收尾）。

### 1. Fork（准备第 4 步）

允许从存在无关未提交改动的主树 **Fork**（`git worktree add` 只读已提交的 `HEAD`，不碰主树工作区与索引）。建树前仍须完成三道检查（**严禁跳过**）：

```pwsh
# 1. 确认主树无进行中的 git 操作且非 detached HEAD
#    （全部通过 git rev-parse --git-path 解析，兼容 linked worktree；不要仅凭残留 SQUASH_MSG 判定）
foreach ($p in 'MERGE_HEAD','REBASE_HEAD','rebase-merge','rebase-apply','CHERRY_PICK_HEAD','REVERT_HEAD','BISECT_LOG') {
  $resolved = git rev-parse --git-path $p
  if (Test-Path -LiteralPath $resolved) { throw "git op in progress: $p ($resolved)" }
}
git ls-files -u                                         # 必须为空（无未解决冲突索引）
git symbolic-ref -q HEAD                                # 必须成功（非 detached HEAD）
# 2. 检查检出目录与注册表均未占用
Test-Path -LiteralPath .superworker/worktrees/<节点短id>
git worktree list --porcelain
# 3. 检查分支名是否被占
git rev-parse --verify --quiet refs/heads/sw/<节点短id>
# 4. 全部通过后从当前已提交 HEAD 创建
git worktree add .superworker/worktrees/<节点短id> -b sw/<节点短id>
```

- **检查 1 发现进行中的 git 操作、未解决冲突或 detached HEAD**：停手交用户，绝不强行建树、绝不自动 abort/reset。
- **检查 2 或 3 被占用**：什么都不建，停手交用户，按对应情况原样输出：
  > .superworker/worktrees/<节点短id> already exists -- the short id '<节点短id>' is taken (by node <节点id> itself, or the last fork was never cleaned up). Nothing was forked.
  >
  > branch sw/<节点短id> already exists -- the short id '<节点短id>' is taken. Nothing was forked.

在 `run.md` 的「已核事实」中记下：**实际执行方式（`fork`）、worktree 绝对路径、出口分支（`git rev-parse --abbrev-ref HEAD`）与基线 SHA（`git rev-parse HEAD`）**；若准备第 0 步因脏主树只做了 `fetch`，一并记下相对上游的落后情况。

### 2. Worktree 内干活与路径约定

- Execute（以及启用时的 Review / Fix / Doc-sync）的路径一律指向 worktree 绝对路径（`light` 节点同样在 worktree 内操作、核验）。
- **`run.md` 与报告集位置**：一律写在**主树**的 `.superworker/nodes/<uuid>/`（worktree 里没有 `.superworker/`）。
- **`temp/`（探针与原始输出）**：也写**主树**的 `.superworker/nodes/<uuid>/temp/`。
- 管线命令在 worktree 内直接执行即可，工具自动识别主树并写入记录。
- 节点内部的多个并行 subagent 共用同一个 worktree，收尾只合回一次。
- 多线在主树执行 git 写操作遇到 `index.lock` 时，等几秒重试，2~3 次仍失败交用户；**严禁手工删除锁文件**。

### 3. 合回与清理（收尾第 3~6 步）

前提：`run.md`（以及启用 Doc-sync 时的文档同步）已落盘。**以下命令全部在主树根目录执行**，**严禁在脏主树直接做 3-way merge，也严禁全盘扫描被忽略的大体积本地资产**。

1. **在 worktree 内提交并合入主树最新进展**：
   ```pwsh
   git -C .superworker/worktrees/<节点短id> add -A
   git -C .superworker/worktrees/<节点短id> commit -m "feat: <这个节点做了什么>"
   git -C .superworker/worktrees/<节点短id> merge <出口分支>
   ```
   有冲突在 worktree 内解决：若当前启用了 `code = on`，重跑快档验证；否则按 `spec.md` 的完成判定重新核验。
2. **主树只读预检 + 快进 squash 合回与路径限定提交**：
   - 确认主树无进行中的 git 操作（同上 `git rev-parse --git-path` 列表均不存在且 `git ls-files -u` 为空）。
   - 确认主树当前仍在 `<出口分支>`，且 **`git merge-base --is-ancestor HEAD sw/<节点短id>`** 成功（exit 0）。若出口分支已被他线推进，**零字节碰主树**，回到第 1 步在 worktree 内重新 `merge <出口分支>` 并重验。
   - 用 git 原生 `--output` 直接写出二进制 NUL 分隔的交付路径清单（先确保 `.superworker/nodes/<uuid>/temp/` 目录存在；`--no-renames` 天然把重命名拆成旧路径 + 新路径，彻底绕开 PowerShell 对中文/空格/NUL 字节的编码破坏）：
     ```pwsh
     New-Item -ItemType Directory -Force -Path .superworker/nodes/<uuid>/temp | Out-Null
     git diff --no-renames --name-only -z --output=.superworker/nodes/<uuid>/temp/land-paths.nul HEAD..sw/<节点短id>
     ```
     若 `land-paths.nul` 为空（0 字节，即无净差异），跳过下面的 `merge --squash` 与 `commit --only`（无需空提交）。
   - 单条链式命令完成合回与定向提交（**严禁使用裸 `git commit`**）：
     ```pwsh
     git merge --squash --ff-only --no-overwrite-ignore sw/<节点短id> && git --literal-pathspecs commit --only --pathspec-from-file=.superworker/nodes/<uuid>/temp/land-paths.nul --pathspec-file-nul -m "feat: <同上>"
     ```
     - **`--ff-only`**：若 `is-ancestor` 检查之后、合回之前他线恰好推进了 `HEAD`，直接中止拒绝进入 3-way merge，避免把冲突标记写入共享主树。
     - **`--no-overwrite-ignore`**：让 git 在 C 层仅按交付路径 O(k) 精准拒绝覆盖已跟踪脏文件、未跟踪文件、**被 gitignore 排除的本地资产**、文件/目录前缀冲突及 Windows 大小写碰撞（不扫描整个工作区，拒绝时不改动无关文件）。
     - **`--literal-pathspecs` + `commit --only --pathspec-from-file`**：关闭 pathspec 通配符（防止 `shot[1].txt` 误匹配 `shot1.txt`），并保证并发收尾的各线及外部 Agent 已暂存的文件绝不会被带入本次提交。
     - 若因路径重叠、非快进或 ignored 资产冲突被拒，**严禁 stash/reset/checkout 覆盖本地文件**，直接把冲突路径报给用户；若遇到 `index.lock` 竞争，等几秒重试 2~3 次。**若 `merge --squash` 已成功而仅 `commit --only` 失败，重试时只重跑 `git --literal-pathspecs commit --only ...`，不要重跑整条 `&&` 链。**
     - 注意：共享工作树无法完全阻止无关外部进程在合回瞬间同时修改**同一路径**；跨会话同时改同一文件需在外部协调。
   - 事后核对 `git -c core.quotepath=false diff-tree --no-commit-id --no-renames --name-only -r HEAD` 与本次交付路径一致。
3. **主树核验**：
   - 在主树核验本节点的交付物 / 目标模块检查（若启用了 `code = on`，按本节点与项目约定核验；不要把共享脏主树中**无关模块**的未提交改动误判为本节点故障）。报数前确认本节点涉及的路径未被他线新提交覆盖。
4. **`settle` 之后再清理**（收尾第 6 步）：settle 成功、失败或中止都一样，清理之前不要跑 `advance`：
   ```pwsh
   git worktree remove .superworker/worktrees/<节点短id>
   git branch -D sw/<节点短id>
   ```
   > 清理必须排在 `settle` 之后：收尾插件只在节点自己的 worktree 还在时才量它的改动，worktree 先没了它就放手——宁可漏巡，也不拿主树上的别人提交当这个节点的。清理到提交记录（第 7 步）之间不留空隙。

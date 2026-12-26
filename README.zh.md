# dsh-superworker

[![npm version](https://img.shields.io/npm/v/dsh-superworker)](https://www.npmjs.com/package/dsh-superworker)
![DSH](https://img.shields.io/badge/DSH-%3E%3D0.3.0--rc.1%20%3C0.4.0-blueviolet)
[![GitHub Stars](https://img.shields.io/github/stars/infraredsqy/dsh-superworker)](https://github.com/infraredsqy/dsh-superworker/stargazers)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

[English](README.md) | 中文

`dsh-superworker` 是一个 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web UI 插件，用于在 DSH 侧边栏中可视化并管理 `.superworker/` 多步骤 AI 工作流管线。它会实时读取当前工作区的 `.superworker/` 记录，并将面板中的操作直接写回同一份记录。

![Superworker 面板](docs/assets/panel-map.png)

## 核心功能

- **当前（Overview）**：实时展示运行中的管线与步骤进度，支持「完整」与「简洁」两种视图模式。
- **概览（地图 / 成就 / 明细）**：可缩放拖拽与按视角筛选的依赖拓扑图，以「流光」（默认）或「简洁」样式绘制；已交付管线的时间线归档，以及完整任务明细列表。
- **指令、问题池与灵感池**：管理项目级和管线级指令、跟踪待处理问题，并在灵感池中暂存或将其推进为正式任务。
- **设置（Settings）**：在面板内直接配置项目默认策略、单条管线覆盖项，以及按需启用的自动检查插件（`review`、`file-split`、`test-audit`）。
- **内置技能**：随插件提供 `/sw-route` 与 `/sw-conduct`，用于自动初始化 `.superworker/`、拆解目标步骤并推进执行。

## 兼容性与状态

`dsh-superworker` 目前处于早期开发者预览阶段，`.superworker/` 记录格式仍会随着实际工程实践持续演进。

- **DSH 版本要求**：`>=0.3.0-rc.1 <0.4.0`（`engines.dsh`）

版本兼容策略与发布细节请参阅 [docs/publish.md](docs/publish.md)。

## 安装

**前提条件**：已安装 DeepSeek Harness（`dsh`），并拥有可用的 profile。

通过 npm 安装（推荐）：

```sh
dsh plugin --profile <name> add dsh-superworker
```

或从 [GitHub Releases](https://github.com/infraredsqy/dsh-superworker/releases) 下载 `.tgz` 进行离线安装：

```sh
dsh plugin --profile <name> add ./dsh-superworker-<version>.tgz
```

> 本包已预构建，安装时不会执行构建脚本。`pnpm` 输出的 `missing peer` 警告可安全忽略，相关依赖会在运行时由 DSH 提供。从 Git 源码安装的方式请参阅 [docs/publish.md](docs/publish.md)。

验证与卸载：

```sh
dsh --profile <name> --dump-config                  # 检查是否包含 `# == dsh-superworker`
dsh plugin --profile <name> remove dsh-superworker   # 卸载插件
```

## 快速开始

1. 在 DSH 中打开工作区，点击左侧栏的 **超级工坊**（点击顶栏右上角 `?` 可随时重新打开引导）。
2. 运行 `/sw-route <你的目标>`（或点击面板中的 **用 /sw-route 快速开始** / 右下角 `+` 按钮），自动初始化 `.superworker/` 并生成执行计划。
3. 运行 `/sw-conduct`（或从 `+` 菜单发起）推进任务执行与复核，并在面板中实时查看进度与待确认卡点。

### 将节点交给 Codex

从共享服务入口启动一个装有兼容版 Superworker 插件的 Codex 桌面实例，让两端使用同一个工作区。在管线或节点上选择 `codex`，并明确指定 Codex 模型及推理强度。预检只核对在线模型目录，不会创建聊天。

派单后，在 Codex 桌面确认新聊天可见，再请 Codex 用 `--visible` 发送该节点的首轮。节点要等执行者提交结果才能结算，各宿主都可以接着推进共享管线。如果派单回执丢失，DSH 会暂停管线，请先核对已有聊天和交付记录再恢复。

## 开发

```sh
pnpm install --frozen-lockfile
npm test                  # 构建产物并运行两套单元测试
SW_SLOW=1 npm test        # 完整档：同时运行真实 git、真实时钟、整面板挂载与真实打包的用例
node tools/css-check.mjs  # 检查样式作用域与设计 Token 规范
npm pack                  # 打包分发产物
```

- 贡献流程与提交规范：[CONTRIBUTING.md](CONTRIBUTING.md)
- 仓库结构导航：[AGENTS.md](AGENTS.md)
- UI 与样式设计规范：[docs/design-principles.md](docs/design-principles.md)
- 发布与测试床验证指南：[docs/publish.md](docs/publish.md)

## 安全与联系

- **安全漏洞**：请通过 [GitHub Security Advisories](https://github.com/infraredsqy/dsh-superworker/security/advisories/new) 私下提交（详见 [SECURITY.md](SECURITY.md)）。
- **缺陷与功能建议**：请提交 [GitHub Issue](https://github.com/infraredsqy/dsh-superworker/issues)。
- **技术支持与商务合作**：[infraredsaw@gmail.com](mailto:infraredsaw@gmail.com)

## License

[MIT](LICENSE)

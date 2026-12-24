# 跨宿主契约（Cross-Harness Contract）

> 本文件说明 `fixtures/cross-harness/` 的**设计意图与跨宿主边界**；精确字段与枚举由该目录下的 `schemas/*.schema.json`、`words.json` 与 `src/types.ts` 共同钉住。

## 定位与自包含原则

`fixtures/cross-harness/` 是为多宿主（本仓 DSH 插件、`antigravity-superworker`、Python `sw` CLI）提供的**只读、自包含**契约样例。外部仓库可直接整目录 vendor，因此目录内所有文件严禁引用目录外路径，且全仓强制 LF 换行以保证跨平台字节一致。

## `.superworker/` 记录与字节约定

- **记录树范围**：覆盖核心状态与交接记录（`state.json`、`ideas.json`、`issues/issues.json`、`signals/<cycle>/<node>.json`、`meta/sessions/<node>.json`）；`config.json` 与 `nodes/<node>/` 不在此契约内。
- **缺省与键位**：节点 `id` 作 `ideas.json` 表键，cycle `id` 作 `cycles` 数组字段；可选键仅在条件成立时写入。
- **词表与时间**：状态、严重度与来源词见 `words.json` 与对应 schema；时间戳统一 UTC `Z` 结尾（秒级用于线/交接票/会话，微秒级用于节点/问题），空时刻写 `null`。`session-note` 写入各宿主自身 `host` 词，未知旧词按宽容兼容读取。
- **字节落盘**：两空格缩进、UTF-8、LF 换行、无末尾空行；`ideas.json` 与 `issues.json` 深排键序，`state.json` 保留构造序。

## Sidecar 控制面与反向 `/dsh/` 接口

- **安全与生命周期**：Sidecar 仅监听 `127.0.0.1` 随机空闲端口，全部请求校验 Bearer Token（缺失或错误先返回 401）；启动原子写入本机 `sidecar-discovery.json`（发现存活 pid 则拒绝重复启动），退出时清理。
- **校验门禁与响应信封**：创建会话前通过引擎校验项目 `.superworker/` 可读性；所有端点统一返回 `control-plane-response` 信封（HTTP 200 下由 `ok` 与 `error` 表达业务成败，400/401/404/405/413 表达协议错误）。
- **反向派发（`/dsh/…`）**：同一控制面同时承载 Antigravity → DSH 的反向会话管理，复用相同的项目注册与记录树门禁；DSH 侧不可达或拒接时映射为 `dsh_offline` / `dsh_unauthorized` / `dsh_invalid_response` / `dsh_refused` 等结构化错误词，且反向会话注册表与执行器会话彼此隔离。

## 统一宿主门牌（Host Doors）与模型发现

- **门牌目录**：各宿主监听环回端口时在 `<home>/.superworker/doors/`（可通过环境变量覆盖）写入 `<host>-<pid>.json`，退出删除；过渡期读者同时兼容旧版 DSH 门牌与 Sidecar 发现文件。
- **自描述与模型探测**：门牌通过 `GET /health` 声明自身 `host`、`modelFormat`、默认选型（`defaultModel`，可附带宿主默认思考强度）、`capabilities` 与 `requireExplicitModel`；支持动态列表的宿主（声明 `capabilities: ["models"]`）再通过 `GET /models` 返回可用模型与 `complete` 完整度标记，不支持 `/models` 时退回 `/health` 的默认选型提示。
- **思考强度元数据与宽松兼容**：模型清单条目可附带思考强度元数据（该模型可用的强度档与默认档）；消费方只在目录提供元数据时校验已配置强度的合法性，目录未提供时保持宽松、不误报。
- **显式模型门禁与强度透传**：外部 `POST /open` 可随 `model` 携带绑定的思考强度透传给开局选型（孤立强度不成组）；当接收方宿主开启 `requireExplicitModel`（默认开启）时，`POST /open` 若未携带非空 `model` 会被直接拒绝（`model_required`），不回退默认模型；宿主本地派发不受此开关限制。

## 本地校验

```sh
node fixtures/cross-harness/check.mjs
```

所有 `schemas/` 均限制在最小 JSON-Schema 子集内（`type` / `enum` / `const` / `properties` / `required` / `additionalProperties` / `items` / `pattern` / `minimum` / `minLength` / `minItems`），保证零依赖校验器与标准 JSON-Schema 工具链兼容。

# code/ — 代码工程套件插件：三个旋钮声明「这是不是代码活、怎么验、文档跟不跟」，别的插件靠 `requires: ["code"]` 挂在它下面

> 本文件是路牌，上限 15 行：一行一条、一条一个意思——只说这一层有什么、什么时候看；文件清单、函数清单与读数归代码。

- `plugin.json` — 声明：`enable_knob` 是 `code`，旋钮 `code` / `test_tier` / `doc_sync` 各带缺省。唯一权威，先读它
- `impl.mjs` — 空的实现入口：这个插件不占时机，只有声明；装载要求声明旁边有这一份，行为都在子插件与读这些旋钮的技能里
- `pipeline/skills/*/sw-conduct/docs/{code,doc-sync}.md` — `code` 套件的按需规程与角色卡已合并进 `sw-conduct/docs/`，仅在 `code = on` 时读取
- `file-split` / `test-audit` / `issue` — 三个 `requires: ["code"]` 的子插件：前置没装、被禁用或 `code` 旋钮在当前层级是 off，它们就静默不触发

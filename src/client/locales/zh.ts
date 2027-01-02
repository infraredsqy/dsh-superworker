/**
 * The panel's Simplified Chinese word lookup table — the key-set source of truth.
 *
 * Every word a reader of the panel can see lives here, and nowhere else: a component that prints
 * text asks for a key, never for a literal. This file states which keys exist; every other locale
 * is typed against it, so a missing or extra key is a compile error rather than a screen where one
 * word stays in the wrong language.
 *
 * Keys are flat and dotted, matching the shape DSH's own locale service registers (see
 * `@deepseek-ai/dsh-client-locale`). A `{name}` placeholder is substituted at call time; the
 * wording around it is free to move the placeholder anywhere, because word order differs between
 * languages.
 *
 * Two things deliberately do NOT live here: the records' own words (a node's title, a status the
 * tool wrote, a `config` value) and the console diagnostics this plugin prints for developers.
 * The first is data — it is shown verbatim in every language. The second is not interface text.
 */
export const zh = {
  /* ── The panel's identity ─────────────────────────────────────────────────────────────────── */
  /* Three words, one family: the wordmark over the panel is the product's own name, the row in
   * DSH's sidebar is where that panel sits, and the settings section is its knobs. The section
   * deliberately reads "configure" (the `settings.section` string below) rather than "settings"
   * (the `view.config` string below) — the panel's own settings pane holds the project's knobs
   * from the record, and two objects must not share one word. */
  'brand.mark': 'SUPERWORKER',
  'seat.label': '超级工坊',
  'settings.section': '工坊配置',

  /* ── When the panel has nothing to draw ───────────────────────────────────────────────────── */
  'panel.not-enabled': '当前工作区的记录里还没有节点。',
  'panel.no-record': '当前工作区没有记录。',
  'panel.no-record.start': '用 /sw-route 快速开始',
  'panel.ungrouped-empty': '未分组名下没有记录；这条会话属于清单里的某个工作区。',
  'panel.unreadable': '无法读取当前工作区的记录。',
  'panel.unreadable.title': '无法读取记录',
  'panel.unreadable.body': '请检查 .superworker/ 的文件格式和访问权限，修复后重新读取。',
  'panel.disconnected.title': '记录服务连接中断',
  'panel.retry-read': '重新读取',
  'panel.snapshot.readonly': '只读快照',
  'panel.snapshot.stale': '连接已中断，当前显示最后一份只读快照（{time}）。',
  'panel.snapshot.stale.bare': '连接已中断，当前显示最后一份只读快照。',
  'panel.snapshot.reconnect': '重连',
  'panel.no-workspace': '尚未选择工作区。',

  /* The pane-level crash guard's sentence (`pane-boundary.tsx`): one pane that cannot be drawn
   * says so in its own place instead of the whole cell going dark. The wording is the reader's
   * own, approved verbatim — not invented here. */
  'panel.crashed': '当前页面显示时出现错误。',

  /* The legacy-directory notice: the workspace still holds the previous record directory, so the
   * panel has nothing to draw and one way forward. The body names the directory this plugin reads,
   * never the one it replaced — the old name is the engine's fact to spell, not this panel's. */
  'panel.legacy.title': '记录目录已更名',
  'panel.legacy.body': '当前项目仍在使用旧版记录目录。本插件只读取 `.superworker`，因此这里没有可显示的内容。',
  'panel.legacy.link': '由 agent 完成迁移',

  /* ── The workspace selector ───────────────────────────────────────────────────────────────── */
  'workspace.aria': '工作区',
  'workspace.ungrouped': '未分组',
  'workspace.unpicked': '选择工作区',
  'workspace.search': '搜索工作区名称或路径',
  'workspace.search.clear': '清空搜索',
  'workspace.empty': '没有匹配的工作区',

  /* ── The vocabulary of state ──────────────────────────────────────────────────────────────── */
  /* Five marks carry meaning on this panel: delivered / running / not started / waiting / failed.
   * These words are said in many places — a column head, a section head, a count pill, a hover —
   * and they are spelled once here so that all of them say the same thing. */
  'state.done': '已交付',
  'state.running': '进行中',
  'state.todo': '未开始',
  'state.shelved': '等待处理',
  'state.ready': '可开工',
  'state.next': '即将进线',
  /* The stranded dispatch's one short word, for the slot where only a word fits — the whole
   * remedy sentence stays at `cell.stranded`, where there is room to read it. */
  'state.stranded': '失联',

  /* ── The human gate ───────────────────────────────────────────────────────────────────────── */
  /* A gate's own kind says which of these it is; the shelved gate reads as the shelved state, so
   * it reuses that word rather than saying a second thing for the same fact. */
  'gate.manual': '手动节点',
  'gate.checkpoint': '检查点',

  /* ── Plugin sources ────────────────────────────────────────────────────────────────────────── */
  /* A node's source is the `inserted_by` identity word a plugin wrote into the record; the short
   * words here are their neutral reading — a quiet tag, one sentence's weight, never a state
   * color. The four identity words are the bundled plugins' landing identities; every other source
   * reads as the `source.unknown` string below (automatic). A hand-planned node has no source at
   * all, and the interface draws no word for it. */
  'source.review': '验收',
  'source.sw-split': '拆分',
  'source.sw-issue-repair': '修问题',
  'source.sw-test-audit': '测审',
  'source.unknown': '自动',

  /* ── The four states an issue can sit in ──────────────────────────────────────────────────── */
  'issue.open': '未解决',
  'issue.acknowledged': '已承认',
  'issue.rejected': '已驳回',
  'issue.resolved': '已解决',

  /* ── The four states a spark can sit in ───────────────────────────────────────────────────── */
  /* Promotion (the verb shared by the `spark.state.*` strings below) is what happens to a parked
   * idea when it becomes graph work: the closed words are the family the platform switch names,
   * and the open one is the negated form of the same verb. */
  'spark.state.open': '未转化',
  'spark.state.promoted': '已转化',
  'spark.state.done': '已完成',
  'spark.state.dropped': '已放弃',
  'spark.empty': '这份记录里还没有灵感。',
  'spark.list.aria': '灵感池',
  /* The park-one form lives in the pane's own corner disc; the row's two hands are the idea's own
   * words and the note beside it. The promoted association's tip names where a press goes — the
   * same word the tab itself wears. */
  'spark.launch.pin': '记一条灵感',
  'spark.title.placeholder': '记一条灵感',
  'spark.title.aria': '记一条灵感',
  'spark.note.placeholder': '备注，可不填',
  'spark.note.aria': '备注',
  'spark.add': '添加',
  'spark.detail-level.aria': '灵感池的详略',
  'spark.scope.open': '待处理',
  'spark.heading': '灵感池',
  'spark.count.rows': '{count} 条',
  'spark.search.placeholder': '搜索灵感或备注',
  'spark.locate': '定位当前灵感',
  'spark.empty-open': '没有待处理的灵感。',
  'spark.empty.show-all': '全部灵感',
  'spark.empty.match': '没有匹配的灵感',
  'spark.read-more': '查看全文',
  'spark.detail.title': '灵感全文',
  'spark.target-missing': '原目标不可用',
  'spark.density.compact': '紧凑排布',
  'spark.density.wide': '舒展排布',
  'spark.action.pending': '处理中…',
  'spark.action.target-aria': '{action}：{target}',
  'spark.done': '完成',
  'spark.done.tip': '完成：这条灵感已在管线之外处理，标记为已完成',
  'spark.drop': '放弃',
  'spark.drop.tip': '放弃：这条灵感不再等着转化，标记为已放弃',
  'spark.to.tip': '转到概览，聚焦{target}',

  /* ── The panel's own display controls ─────────────────────────────────────────────────────── */
  /* "Current" (the `view.overview` string below) is the session windows; "overview" (the
   * `view.nodes` string below) is the record's own board — the map and the list, drawn from one
   * reading; "wins" (the `view.wins` string below) is the record's delivered past, read whole.
   * Pages, not drawings of one switch — and neither language may give two of them the one word. */
  'view.overview': '当前',
  'view.nodes': '管线',
  'view.wins': '成就',
  'view.notes': '指令',
  'view.issue': '问题',
  'view.spark': '灵感',
  'view.config': '设置',

  /* The tab row itself: the name of the row, the menu the folded-away views wait in, and the two
   * moves that put one there or take it back. Each move's name carries the view it acts on, because
   * three rows of the `tabs.pin` string (pin) beside three different views say nothing on their
   * own to a reader who arrives at the fourth one by keyboard. */
  'tabs.row.aria': '视图',
  'tabs.more': '更多',
  'tabs.more.aria': '更多视图',
  'tabs.pin': '固定到顶栏',
  'tabs.pin.aria': '固定{view}到顶栏',
  'tabs.unpin': '收进更多',
  'tabs.unpin.aria': '把{view}收进更多',

  /* The header's pipeline picker: the trigger names the line the board reads, the list it opens
   * groups the lines the record holds, and the × hands the board back to its base lens. */
  'nav.pipeline.pill.aria': '选择这一页读哪条管线',
  'nav.pipeline.pop.aria': '管线列表',
  'nav.pipeline.clear': '退回基础镜头',
  'nav.pipeline.play': '在办',
  'nav.pipeline.past': '已归档',

  /* ── The settings section ─────────────────────────────────────────────────────────────────── */
  /* The one switch with no control on the panel itself, with the one line DSH's own settings rows
   * carry under their name. What each pane puts back on its page is that pane's band's business.
   * Which view the panel opens on is deliberately not here: the panel remembers the tab it was left
   * on and writes it back, so a row for it would be a knob the reader keeps overwriting. Neither is
   * how much of the past the board's map draws: the achievements drawing beside it is where the past
   * is read, so there is no second switch to say it. */
  'settings.unavailable': 'DSH 还没把 {ns} 暴露成设置命名空间，这里的改动不会保存。',
  'settings.answer.label': '术语解释级别',
  'settings.answer.desc': '汇报时对专业术语的解释方式（可按项目覆盖）。',
  'settings.answer.no-session': '记录服务未连接，暂无法读取或修改全局配置。',
  /* The starter-preset row: the one machine-layer choice that decides what *new* workspaces begin
   * with. The two presets' names are shared words (`common.preset.*`), said the same way on the
   * panel's own configuration page and in the tour. */
  'settings.preset.label': '新项目默认模式',
  'settings.preset.desc': '新建工作区将快照当前全局配置；切换仅影响未来新建项目，已有项目不变。',
  'settings.preset.custom': '自定义',
  'settings.preset.option.code.desc': '启用代码工程套件、节点复审与工作树隔离',
  'settings.preset.option.general.desc': '面向调研、写作与日常办公，工程项关闭',
  'settings.preset.option.custom.desc': '保留你当前的全局自定义配置',
  'settings.preset.confirm.text': '将全局默认切换为「{preset}」？这会覆盖当前全局层的自定义设置（已有项目不受影响）。',
  'settings.preset.confirm.apply': '确认覆盖',
  'settings.preset.preview.badge': '预览 · {preset}',
  'settings.preset.preview.title': '应用到未来新建的项目',
  'settings.preset.preview.summary': '切换为「{preset}」预览：将变更 {changed} 项，保留 {kept} 项。',
  'settings.preset.preview.unchanged': '受预设控制的设置已与「{preset}」一致。',
  'settings.preset.preview.kept': '{count} 项独立设置将保留',
  'settings.preset.preview.apply': '设为默认模式',
  'settings.preset.preview.auto': '按仓库自动',
  'settings.preset.basis': '对照',
  'settings.preset.adjustments': '{count} 项调整',
  'settings.preset.diff.title': '与「{preset}」的差异',
  'settings.preset.other.title': '其他独立设置',
  'settings.preset.other.only': '独立设置',
  'settings.preset.revert': '还原',
  'settings.preset.revert.aria': '{name} · 还原为「{preset}」的设置',
  'settings.preset.revert-default.aria': '{name} · 恢复默认值',
  'settings.preset.fixed-value': '固定值',
  'settings.preset.value.on': '开启',
  'settings.preset.value.off': '关闭',
  'settings.preset.error': '模式未保存。请核对当前生效值后重新应用。',
  'settings.preset.scope-hint': '仅用于新建项目，已有项目保持原配置',
  'settings.readonly.note': '当前为只读，仅可调整显示偏好。',
  'settings.action.retry': '重试',
  'settings.model.catalogless': '没有可用目录，请输入该平台的模型 ID。',
  'settings.model.dropped': '当前值不在目录中，已原样保留。',
  'settings.core.name': '通用核心',
  'settings.core.desc': '所有工作区共享的基础对话与并发行为',
  'settings.core.badge': '始终启用',
  'settings.model.name': '默认模型与思考强度',
  'settings.model.desc': '本机各会话默认打开的模型与思考档位，未设置即跟随宿主自身的默认',
  'settings.core.worktree.auto': '按仓库自动（有 .git 时 fork，否则 off）',
  /* The folded drawer's machine defaults: the per-node review's two knobs, named by the same words
   * the project configuration page uses, with a machine-flavored sentence under each. */
  'settings.defaults.review-rounds.desc': '单节点复审轮数的本机默认值：不复审、固定轮数，或不限制（可按项目或管线覆盖）。',
  'settings.defaults.review-limit.desc': '复审到顶仍有未解决项时的默认处理（可按项目或管线覆盖）。',
  'settings.advanced.group.general': '通用能力',
  'settings.advanced.group.code': '代码工程',
  'settings.advanced.group.interop': '跨宿主协同',
  'settings.advanced.group.appearance': '外观',
  'settings.mapstyle.name': '地图样式',
  'settings.mapstyle.desc': '切换运行态扫光、光晕与连线光点等地图视觉效果。',
  'settings.mapstyle.glow': '流光',
  'settings.mapstyle.plain': '简洁',
  'settings.interop.inbound.name': '本机跨宿主协同',
  'settings.interop.inbound.desc': '允许本机其他 Superworker 宿主通过回环门协同派发与接力节点',
  'settings.interop.requireModel.name': '跨宿主请求必须指定模型',
  'settings.interop.requireModel.desc': '外部宿主未指定模型即拒收（model_required），不悄悄回落到本机默认模型',
  'settings.roster.title': '模型路由花名册',
  'settings.roster.desc': '跨宿主共享的常用模型与一句分工备注，仅在规划路由（/sw-route）时读取，无内置偏好。',
  'settings.roster.policy.label': '全局总策略（可选）',
  'settings.roster.policy.placeholder': '一句话说明多个模型都适用时如何取舍',
  'settings.roster.entries.label': '已记录模型（{count}/{max}）',
  'settings.roster.empty': '暂未记录。添加后，规划路由时会参考这里的备注。',
  'settings.roster.add.label': '添加或覆盖条目',
  'settings.roster.hostLabel': '宿主',
  'settings.roster.hostPlaceholder': '输入宿主 ID',
  'settings.roster.modelLabel': '模型',
  'settings.roster.modelPlaceholder': '输入模型 ID',
  'settings.roster.loadingModels': '正在读取模型清单…',
  'settings.roster.customOption': '手动输入…',
  'settings.roster.noteLabel': '分工备注',
  'settings.roster.notePlaceholder': '一句话说明适用场景或成本提示（整条覆盖）',
  'settings.roster.save': '保存',
  'settings.roster.add': '添加',
  'settings.roster.replace': '覆盖',
  'settings.roster.remove': '删除',
  'settings.roster.clear': '清空',
  'settings.roster.offline': '离线',
  'settings.roster.limitReached': '已达上限（{max} 条），请先删除或覆盖已有条目。',
  'settings.roster.saveFailed': '未能保存花名册。已保留当前输入，请重试。',
  'settings.cap.label': '包含能力',
  'settings.cap.tab': '面板页',
  'settings.cap.skills': '技能',
  'settings.cap.disabled': '当前模块已停用；开启后即可使用以上能力并生效下述配置。',
  'settings.cap.gated': '需要先开启「代码工程套件」，该模块才会生效。',
  'settings.advanced.footer': '更改立即生效；停用后仅隐藏入口与技能，保留已有记录。',
  'settings.advanced.reset': '全部恢复出厂',
  'settings.reset.confirm.text': '将本机全局设置、插件开关与外观恢复为出厂默认（文档办公）？保留已有项目、更新偏好与花名册。',
  'settings.reset.confirm.apply': '确认恢复出厂',
  'settings.plugin.review.act.name': '默认开启自动插入',
  'settings.plugin.review.act.desc': '管线排空时自动插入验收节点（可按项目或管线覆盖）。',
  'settings.plugin.file-split.act.name': '默认开启自动拆分',
  'settings.plugin.file-split.act.desc': '改动文件超过行数阈值时自动插入拆分节点（可按项目或管线覆盖）。',
  'settings.plugin.test-audit.act.name': '默认开启耗时检查',
  'settings.plugin.test-audit.act.desc': '全量测试耗时越线时自动插入优化节点（可按项目或管线覆盖）。',
  /* The kit's own switch: not an installation toggle (the kit always ships), but the machine-layer
   * word the dependent plugins' grayed state reads. */
  'settings.plugin.code.name': '代码工程套件',
  'settings.plugin.code.desc': '启用代码测试验证与收尾文档同步，并作为下方工程插件的前置开关。',
  /* The word a dependent plugin wears while the kit is off: the parent it waits for, said once. */
  'settings.plugin.needs-kit': '依赖代码工程套件',
  'settings.plugin.issue.name': '问题池',
  'settings.plugin.issue.desc': '收集待修问题，在问题页维护它们的权重与状态。',
  'settings.plugin.issue.act.name': '权重超限自动修复',
  'settings.plugin.issue.act.desc': '节点完成时若问题池总权重超限，自动插入修复节点（可按项目或管线覆盖）。',
  'settings.plugin.instruction.name': '指令清单',
  'settings.plugin.instruction.desc': '维护长期生效的规则清单，供每轮对话自动注入。',
  'settings.plugin.spark.name': '灵感池',
  'settings.plugin.spark.desc': '暂存图外想法，成熟后再手动转化为管线任务。',
  'settings.plugin.review.name': '自动验收',
  'settings.plugin.review.desc': '管线排空后自动插入验收节点，通过后再归档。',
  'settings.plugin.file-split.name': '大文件自动拆分',
  'settings.plugin.file-split.desc': '改动文件超过行数阈值时，自动插入拆分节点。',
  'settings.plugin.test-audit.name': '测试耗时度量',
  'settings.plugin.test-audit.desc': '全量测试耗时越线时，自动插入优化节点。',
  /* The mark on an inspection whose shape is still moving: a word of the reader's language, so each
   * table names the state for itself. It says how settled the feature is, never whether it starts
   * installed. */
  'settings.plugin.experimental': '实验性',
  'settings.plugin.updated': '近期更新',
  'settings.token.label': '预计相对消耗',
  'settings.token.level.1': '低',
  'settings.token.level.2': '中低',
  'settings.token.level.3': '中',
  'settings.token.level.4': '中高',
  'settings.token.level.5': '高',
  'settings.token.explain.active': '按生效配置粗估相对消耗。实际用量还取决于任务复杂度、模型和上下文。',
  'settings.token.explain.preview': '按拟应用配置粗估相对消耗。实际用量还取决于任务复杂度、模型和上下文。',
  'settings.token.explain.limited': '部分配置数据暂未读全，仅按当前已知项给出相对提示。',
  'settings.token.factor.rounds': '节点复审 · {value}',
  'settings.token.factor.instruction': '指令',
  'settings.token.factor.review-auto': '自动验收',
  'settings.token.factor.review-plugin': '验收插件',
  'settings.token.factor.doc-sync': '文档同步',
  'settings.token.factor.test-full': '完整测试',
  'settings.token.factor.issue-on': '问题池自动修复',
  'settings.token.factor.issue-plugin': '问题池',
  'settings.token.factor.split-on': '文件拆分',
  'settings.token.factor.split-plugin': '拆分插件',
  'settings.token.factor.audit-on': '测试耗时度量',
  'settings.token.factor.audit-plugin': '测审插件',

  /* ── Words shared across the panes ────────────────────────────────────────────────────────── */
  'common.settings': '设置',
  'common.close': '关闭',
  'common.cancel': '取消',
  'common.delete': '删除',
  'common.archive': '归档',
  'common.revive': '复原',
  'common.collapse': '收起',
  'common.unset': '未设置',
  'common.global': '全局',
  /* The stepped count box's two hands, said to the reader who arrives by ear: each press one whole
   * step on the row's own value. */
  'common.step-up': '加一',
  'common.step-down': '减一',
  'common.expand-more': '展开其余 {count} 条',
  /* The detail band's count hover, one sentence for every list page: which state, how many. */
  'common.count.tip': '{state} {count} 条',
  /* The two starter presets' names, said the same way wherever the choice stands: the settings
   * page's row, the panel's preset line, and the tour's choice step. */
  'common.preset.code': '软件工程',
  'common.preset.general': '文档办公',

  /* ── The node board: one reading, three drawings ──────────────────────────────────────────── */
  /* The band over the drawings says which one is in front, and its right end counts what is in
   * hand. The switch names the three drawings themselves. */
  'board.mode.aria': '这一页怎么画',
  'board.mode.map': '地图',
  'board.mode.detail': '明细',
  /* The one thing a press on a row does, for a row that has no gate sentence to wear in its hover. */
  'board.row.go': '去这条会话',
  /* The cells no line colors in: a gate, so it stands over the band and sorts first. The figure is the
   * record's own word for them, followed by a single button that hands classification to an agent
   * consult session — nothing here explains the row in prose. */
  'board.unassigned.aria': '未归属节点',
  'board.unassigned.word': ' 个节点未归属',
  'board.unassigned.hand': '由 Agent 归类',
  'board.archive.return-current': '回到当前管线',
  'board.archive.return-wins': '回到成就',

  /* ── The map ──────────────────────────────────────────────────────────────────────────────── */
  'map.region.aria': '整张图',
  /* 右下角缩放控件：两只手步进比例，百分比读数点击即回 100%，末端的门在「全览」与
   * 「回到焦点」两种说法间切换——叫哪句，取决于按下后相机去哪。 */
  'map.zoom.group.aria': '地图缩放',
  'map.zoom.out.aria': '缩小',
  'map.zoom.in.aria': '放大',
  'map.zoom.reset.aria': '恢复 100%',
  'map.zoom.fit.aria': '全览',
  'map.zoom.refocus.aria': '回到焦点',
  'map.refresh.aria': '重新读一遍',
  'map.card.aria': '{node} 的会话',
  /* 多条管线共用一页时左下角的编号图例：一条线一行，按下的那条框住自己；一张卡上
   * 的编号与这里的号码一一对应，没有归属的待办写「未归属」。 */
  'map.cycles.aria': '聚焦管线',
  'map.cycle.unassigned': '未归属',
  /* The lens overlay at the canvas's top-left corner: the pill says which lens the drawing stands
   * on (recent / all / a pipeline's name — the first two are the `map.lens.recent` and
   * `map.lens.all` strings below); opened, its upper half is the two base lenses and its lower
   * half the pipeline list — in-play first, archived after, the number at the right end being the
   * pipeline's node count. With a pipeline picked, a × appears beside the pill's name; pressing it
   * returns to the base lens. */
  'map.lens.pill.aria': '地图镜头',
  'map.lens.pop.aria': '镜头与管线',
  'map.lens.modes.aria': '基础镜头',
  'map.lens.recent': '近期',
  'map.lens.all': '全部',
  'map.lens.clear.title': '退回基础镜头',

  /* ── The achievements drawing ─────────────────────────────────────────────────────────────── */
  /* The milestones drawing is the "what was delivered in the past" one: an archived pipeline takes
   * one entry on the chronicle axis, newest delivery first. The figure on an entry's head, with its
   * unit, says how many nodes the line took in; the moment is the last of those deliveries; the
   * duration is the seconds the pipeline was recorded taking over those nodes. What the record does
   * not write is not drawn — never filled with 0. An entry's opened rows are the list's own rows,
   * and a press on one still goes to the session.
   *
   * An entry's head also holds a second way in, the `milestones.topology` string below (view
   * topology): that pipeline's own picture on the map. It and the fold are two controls on one
   * row, so pressing it never folds the entry with it. */
  'milestones.empty': '这份记录里还没有已归档的里程碑。',
  'milestones.list.aria': '已归档里程碑',
  'milestones.nodes.one': ' 个节点',
  'milestones.nodes.other': ' 个节点',
  'milestones.topology': '查看拓扑',
  /* The plaque above the chronicle: the project's own three totals, each number followed by its
   * unit. The second item says how many nodes this batch of deliveries took in; the third says over
   * how many nodes that time was measured — the same batch of things, so both items use the same
   * word, and one plaque never carries two names for them.
   *
   * The third item has two wordings. When every delivered node in the record was measured, the
   * number is the project's own time and reads as the `milestones.plate.seconds` string below
   * (cumulative running); as soon as any node went unmeasured, the number is only the sum over the
   * measured cells and must say so — the `milestones.plate.seconds.measured` string below
   * (measured over N nodes). A subset's sum never speaks in the whole's voice, and it is never
   * counted in pipelines: a line may have had only part of its nodes measured.
   * When nothing was measured the whole item is not drawn, and neither wording appears. */
  'milestones.plate.achievements.one': ' 项成就',
  'milestones.plate.achievements.other': ' 项成就',
  'milestones.plate.seconds': ' 累计运行',
  'milestones.plate.seconds.measured': ' 已测 {nodes} 个节点合计',

  /* ── The list ─────────────────────────────────────────────────────────────────────────────── */
  /* The detail list is organized by pipeline and shows every node: in-play pipelines stand
   * expanded at the top, archived ones stay folded below in newest-delivery order, and unowned
   * adrift cells gather into a group at the end. Folded, the figure at a group head's right end,
   * with its unit, says how many cells the group still holds; an archived pipeline's group head
   * also says the moment of its last delivery. The group head also holds a second way in, the
   * `detail.map` string below (view map): that pipeline's own picture on the map — it and the fold
   * are two controls on one row, so pressing it never folds the group with it. The end group's
   * name is the unassigned gate's word from the page head: one thing, one word. */
  'detail.folded.cells.one': ' 格',
  'detail.folded.cells.other': ' 格',
  'detail.map': '查看地图',
  'detail.locate': '在地图中定位',
  /* The one action a ready cell carries: the host opens the session itself, the plan's first
   * instruction goes in verbatim. */
  'node.open': '开会话',
  /* The stranded dispatch: the claim is on disk, the session is gone. The sentence names the two
   * record words the remedy names, and the exact word line, so it can be followed as it is read. */
  'cell.stranded': '这一格的认领还在盘上，会话已经不在了：请 `cycle retry {cycle} {node} --drop` 清掉认领，再 `dispatch {cycle}` 重开这一棒。',

  /* ── The instruction ledger ───────────────────────────────────────────────────────────────── */
  /* One card per sentence: the record-one form lives in the pane's own corner disc, and the card's
   * foot carries the state word (counting / out of scope / archived) beside the scope and the day.
   * The band's two segments are the shared lean/full pair the list pages open with. */
  'notes.detail-level.aria': '指令的详略',
  'notes.scope.live': '生效中',
  'notes.group.global': '整个项目',
  'notes.group.cycle.live': '当前管线',
  'notes.group.cycle.archived': '已归档管线',
  'notes.group.cycle.other': '管线',
  'notes.group.cycle.missing': '原管线不可用',
  'notes.count.rows': '{count} 条指令',
  'notes.search.placeholder': '搜索指令内容或范围',
  'notes.locate': '定位当前指令',
  'notes.empty.show-all': '全部指令',
  'notes.empty.match': '没有匹配的指令',
  'notes.read-more': '查看原文',
  'notes.detail.title': '指令原文',
  'notes.density.compact': '紧凑排布',
  'notes.density.wide': '舒展排布',
  'notes.action.pending': '处理中…',
  'notes.action.target-aria': '{action}：{target}',
  'notes.launch.pin': '记一条指令',
  'notes.scroll.aria': '用户指令',
  'notes.scope.aria': '这句话管到哪儿',
  'notes.text.placeholder': '原话照抄',
  'notes.text.aria': '原话照抄',
  'notes.add': '添加',
  'notes.empty': '这份记录里还没有指令。',
  'notes.empty-live': '现在没有生效的指令。',
  'notes.state.live': '生效',
  'notes.out-of-scope': '范围外',
  'notes.archived-mark': '已归档',
  'notes.said-at': '说于',
  'notes.said-mark': '{mark}于',
  'notes.archive.tip': '收进归档：这一条不再生效，条目留在原处',
  'notes.revive.tip': '让它重新生效',
  'notes.delete.tip': '删掉：这一条连同正文一起从记录里拿走，放不回来',
  'notes.delete.name': '删除这一条',
  'notes.delete.warning': '此次删除将移除该指令的存在痕迹。',

  /* ── The issue pool ───────────────────────────────────────────────────────────────────────── */
  'pool.detail-level.aria': '问题池的详略',
  'pool.lean': '精简',
  'pool.full': '完整',
  'pool.scope.all': '全部',
  'pool.scroll.aria': '问题池',
  'pool.grip.aria': '问题池与一案的宽度',
  'pool.case.aria': '一案',
  'pool.weight.tip': '{severity} · 权重 {weight} · {title}',
  'pool.gauge.aria': '问题池重量与策略线',
  'pool.meter.weight': '问题池权重',
  'pool.meter.policy': '策略线',
  'pool.meter.exempt': '{count} 条不计权',
  'pool.meter.tiers.aria': '筛选严重程度',
  'pool.meter.tier.tip': '{severity} · {count} 条未结 · 权重 {weight}',
  'pool.meter.tier.tip.bare': '{severity} · {count} 条未结',
  'pool.meter.tier.count': '{count} 条',
  'pool.meter.aria': '问题池权重 {total}，策略线 {line}',
  'pool.meter.settled': '已结案',
  'pool.meter.total': '{count} 条',
  'pool.meter.standing-unit': '条未结',
  'pool.policy-line.tip': '策略线：issue_pool_weight_limit = {value}',
  'pool.severity.tip': '{severity} · 权重 {weight}',
  'pool.search.placeholder': '搜索问题、模块或文件',
  'pool.search.clear': '清除筛选',
  'pool.locate': '定位选中的问题',
  'pool.empty': '暂无问题记录',
  'pool.empty.open': '未解决列表为空',
  'pool.empty.acknowledged': '查看已承认的 {count} 条问题',
  'pool.empty.cleared': '问题池已清零',
  'pool.empty.archive': '查看结案记录',
  'pool.empty.match': '没有匹配的问题',
  'pool.count.rows': '{count} 条',
  'pool.case.description': '现象',
  'pool.case.reason': '原因',
  'pool.case.suggestion': '修法',
  'pool.case.locations': '位置',
  'pool.case.plan': '方案',
  'pool.case.weight': '权重 {weight}',
  'pool.case.decision.exempt': '不计权重',
  'pool.case.checks': '核验 {count} 次',
  'pool.case.back': '返回列表',
  'pool.row.extra-files': '+{count}',

  /* ── Project settings ─────────────────────────────────────────────────────────────────────── */
  /* Two scopes, three blocks: the band says which layer is being edited, and the blocks separate
   * what a reader changes week to week from what a project sets once. The folded block's caption is
   * the only place the page says what is inside it — the head cannot name three kinds of row. */
  'config.scope.aria': '设置作用域',
  'config.grip.aria': '设置列的宽度',
  'config.scope.global': '全局设置',
  'config.scope.project': '项目',
  'config.scope.line': '管线',
  'config.scope.node': '节点',
  'config.scope.disabled.no-nodes': '当前工作区尚未启用 Superworker',
  'config.scope.disabled.no-lines': '当前工作区暂无管线记录',
  'config.section.common': '运行参数',
  'config.section.modules': '模块配置',
  'config.section.kit': '代码工程套件',
  'config.section.kit.desc': '按代码工程规则验证与巡检；关闭后，工程项自动收起',
  'config.section.node-review': '复审与验收',
  'config.section.node-review.desc': '单节点交付前的内部复审，以及整条管线排空后的自动验收',
  'config.section.general': '通用设置',
  'config.section.general.desc': 'Worktree 隔离策略与汇报术语风格',
  'config.section.line.common': '管线常用',
  'config.section.line.modules': '自定义项目模块',
  'config.section.line.overridden': '已自定义 {count} 项',
  'config.line.overridden-nodes': '已自定义节点',
  'config.node.inspector.title': '节点配置',
  'config.node.inspector.readonly': '只读',
  'config.node.inspector.open': '打开节点配置',
  'config.node.inspector.collapse': '收起节点配置',
  'config.node.inspector.running': '运行平台',
  'config.node.inspector.lastRun': '上次运行',
  'config.node.inspector.owners': '所属管线',
  'config.node.override.badge': '节点已自定义',
  /* The node panel's own filter and field mark: which entries this node states on its own layer,
   * and the press that folds the inherited ones away. */
  'config.node.focus.on': '只看自定义',
  'config.node.focus.off': '显示全部',
  'config.node.focus.hint': '仅显示此层单独设置的项；展开分组可查看继承项',
  /* Under the filter a group head's press means two different things; these name the press, not
   * the group, and stand only while the filter does. */
  'config.node.focus.group.open': '展开组内全部设置',
  'config.node.focus.group.close': '收起继承项',
  'config.node.custom.mark': '此节点已自定义',
  'config.node.model.inherit': '继承上级配置',
  'config.action.reset': '重置',
  'config.action.inherit': '恢复继承',
  'config.value.on': '开启',
  'config.value.off': '关闭',
  /* Where a row's value comes from on this page: the layer the reader edits, a layer below it, or
   * the declaration's factory value. `mode` names a controlled value that matches the basis preset. */
  'config.source.custom': '已自定义',
  'config.source.mode': '模式预设',
  'config.source.default': '默认值',
  'config.source.global': '继承全局',
  'config.source.project': '继承项目',
  /* A failed field write keeps its typed value in the row and says what still stands in force. */
  'config.save.unsaved': '未保存',
  'config.save.error': '保存失败，仍生效的是 {value}。',
  'config.save.discard': '放弃修改',
  'config.save.retry': '重试',
  /* The dependency word a gated row wears beside its name: the parent it waits for, as the record
   * spells the knob. */
  'config.dep.hint': '依赖 {knob}',
  /* The starter-preset standing's two lines, above the project page's rows: which template the
   * project drifts from, and the older project's missing kit setting with its one press. */
  'config.preset.differs': '当前项目配置与全局默认（{preset}）不同，以项目配置为准。',
  'config.preset.legacy': '旧版项目尚未声明代码工程设置，当前沿用默认配置。',
  'config.preset.complete': '按「{preset}」补齐',
  'config.preset.backfill-error': '补齐失败，请检查写入权限后重试。',
  'config.preset.custom': '全局自定义',
  'config.unlimited': '不限制',
  'config.count.pass': '不复审',
  'config.count.fixed': '固定轮数',
  'config.count.custom': '自定义上限',
  'config.option.answer.plain': '通俗解释',
  'config.option.answer.technical': '专业术语',
  'config.option.on_review_limit.stop': '停手上报',
  'config.option.on_review_limit.continue': '记录后继续',
  'config.option.test_tier.full': '完整测试',
  'config.option.test_tier.minimal': '仅核心检查',
  'config.option.worktree_mode.off': '关闭',
  'config.option.worktree_mode.fork': '独立 Worktree',
  'config.option.worktree_mode.reuse': '复用 Worktree',
  'config.option.when_shelved.stop': '停手等待',
  'config.option.when_shelved.continue': '搁置并继续',
  'config.option.test_audit_delete.conservative': '保守',
  'config.option.test_audit_delete.strict': '激进',
  'config.option.on_offline.skip': '跳过本次',
  'config.option.on_offline.fallback': '回落本机',
  'config.option.on_offline.wait': '等待恢复',
  /* A line's limit rows read the chain, so their empty box names the layer the value comes from. */
  'config.threshold.inherit': '继承项目',
  'config.line.pick.aria': '选择要设置的管线',
  'config.line.group.open': '在办',
  'config.line.group.archived': '已归档',
  'config.line.pick.empty': '没有匹配的管线',
  'config.line.state.running': '进行中',
  'config.line.state.waiting': '等待处理',
  'config.line.state.paused': '已暂停',
  'config.line.state.archived': '已归档',
  'config.line.state.idle': '空闲',
  'config.unregistered-caption': '暂无说明，输入值由引擎校验',
  /* The grouped page's framing: what the tools stand on and how each group reads. */
  'config.group.work': '执行与协作',
  'config.group.quality': '复审与验收',
  'config.group.code': '代码工程',
  'config.group.pool': '问题池',
  'config.group.audit': '测试审计',
  'config.group.split': '文件拆分',
  'config.group.other': '其他设置',
  'config.group.count': '{count} 项',
  'config.tools.title': '详细设置',
  'config.tools.search': '搜索设置',
  'config.tools.clear': '清空搜索',
  'config.tools.only-custom': '只看自定义',
  'config.tools.all': '显示全部',
  'config.heading.project': '项目设置',
  'config.heading.line': '管线设置',
  'config.filter.none-custom': '此范围没有自定义设置',
  'config.filter.none-match': '没有匹配的设置',
  /* The project work mode: the two presets, the relative-usage preview and the adjustments list. */
  'config.mode.title': '项目工作模式',
  'config.mode.desc': '仅修改当前项目，管线与节点的独立设置保留',
  'config.mode.preview.badge': '预览 · {preset}',
  'config.mode.preview.title': '应用到当前项目',
  'config.mode.preview.summary': '切换为「{preset}」预览：将变更 {changed} 项，保留 {kept} 项。',
  'config.mode.apply': '应用到此项目',
  'config.mode.revert-independent.aria': '{name} · 恢复继承',
  'config.line.nodes.title': '节点配置',
  'config.line.nodes.search': '搜索节点并在地图中打开',
  'config.line.nodes.empty': '没有匹配的节点',
  'config.line.nodes.count': '{count} 个',
  'config.line.nodes.open.aria': '在地图中打开 {name} 的节点配置',
  /* The code kit's rows: the kit switch leads its block, its two knobs follow, and the per-node
   * review knobs stand in a group of their own — the node's own convergence, never read as the
   * drained-line acceptance. */
  'config.row.code.name': '启用代码工程',
  'config.row.code.caption': '按代码工程套件运行本项目；关闭后，依赖它的巡检插件不再触发',
  'config.row.test_tier.name': '测试范围',
  'config.row.test_tier.caption': 'full 运行完整测试套件，minimal 仅运行核心检查项',
  'config.row.doc_sync.name': '文档同步',
  'config.row.doc_sync.caption': '节点收尾时是否让文档与代码改动保持同步',
  'config.row.answer.name': '术语解释级别',
  'config.row.answer.caption': 'plain 附带通俗解释，technical 仅使用专业术语',
  'config.row.node_review_rounds.name': '单节点复审轮数',
  'config.row.node_review_rounds.caption': '单个节点内部独立复审的方式：不复审、固定轮数（到顶按复审到顶时处理），或不限制复审到无严重问题（自动验收的轮数是另一项设置）',
  'config.row.on_review_limit.name': '复审到顶时',
  'config.row.on_review_limit.caption': '有限轮复审结束仍有未解决项：stop 停手上报，continue 记录后继续收尾',
  'config.row.worktree_mode.name': 'Worktree 隔离模式',
  'config.row.worktree_mode.caption': '控制节点任务是否在独立的 Git worktree 中执行',
  'config.row.max_agents.name': '并发 Subagent 上限',
  'config.row.max_agents.caption': '单个会话内允许同时运行的子代理最大数量',
  'config.row.parallel.name': '管线默认并发数',
  'config.row.parallel.caption': '管线未单独设置并发宽度时继承此值',
  'config.row.when_shelved.name': '节点未交付默认处理',
  'config.row.when_shelved.caption': '节点未能交付时管线的默认处理方式，管线未单独设置时继承此值',
  'config.row.issue_repair.name': '问题池自动修复',
  'config.row.issue_repair.caption': '问题池超限时自动插入修复节点，关闭则不触发',
  'config.row.issue_pool.name': '问题池超限自动修复',
  'config.row.issue_pool.caption': '节点完成时若问题池总权重超限，自动插入修复节点',
  'config.row.issue_pool_weight_limit.name': '问题池权重上限',
  'config.row.issue_pool_weight_limit.caption': '触发修复节点的问题池总权重阈值，清空则回落到出厂值',
  'config.row.issue_pool_host.name': '执行宿主',
  'config.row.issue_pool_host.caption': '修复节点派发宿主，留空跟随通用设置',
  'config.row.issue_pool_model.name': '执行模型',
  'config.row.issue_pool_model.caption': '修复节点在目标宿主上的模型',
  'config.row.issue_pool_on_offline.name': '宿主离线策略',
  'config.row.issue_pool_on_offline.caption': '目标宿主离线时的处理方式',
  'config.row.test_audit.name': '测试超时自动精简',
  'config.row.test_audit.caption': '节点完成时若默认单轮验证耗时超限，自动插入精简节点',
  'config.row.test_seconds_limit.name': '测试耗时上限（秒）',
  'config.row.test_seconds_limit.caption': '触发测试精简的默认单轮验证耗时阈值，清空则回落到出厂值',
  'config.row.test_audit_delete.name': '灰区测试删除策略',
  'config.row.test_audit_delete.caption': '对脆弱 UI/快照或重复业务用例：保守只记报告不删（conservative），激进直接删除（strict）',
  'config.row.test_audit_split.name': '允许建立快慢分档',
  'config.row.test_audit_split.caption': '删减与提速仍超限时，是否允许将重用例拆分或移入慢档；关闭则禁止分档',
  'config.row.test_audit_host.name': '执行宿主',
  'config.row.test_audit_host.caption': '测试精简节点派发宿主，留空跟随通用设置',
  'config.row.test_audit_model.name': '执行模型',
  'config.row.test_audit_model.caption': '测试精简节点在目标宿主上的模型',
  'config.row.test_audit_on_offline.name': '宿主离线策略',
  'config.row.test_audit_on_offline.caption': '目标宿主离线时的处理方式',
  'config.row.review_auto.name': '自动验收',
  'config.row.review_auto.caption': '管线排空时自动插入验收节点，对照规划意图做自动验收后归档',
  'config.row.review_auto.host-notice.antigravity': 'Antigravity 暂不支持会话 fork，开启后整线收尾时将跳过自动验收并记警告；单节点复审不受影响。',
  'config.row.max_review_rounds.name': '自动验收轮数上限',
  'config.row.max_review_rounds.caption': '自动验收最多进行的轮数，最后一轮只判不再插入节点；选不限制则不设上限（单节点复审的轮数是另一项设置）',
  'config.row.file_split.name': '大文件自动拆分',
  'config.row.file_split.caption': '节点完成时若其改动过的源码文件超过行数阈值，自动插入拆分节点评估',
  'config.row.split_line_threshold.name': '文件行数阈值',
  'config.row.split_line_threshold.caption': '改动过的源码文件达到该行数才触发拆分评估',
  'config.row.split_host.name': '执行宿主',
  'config.row.split_host.caption': '拆分节点派发宿主，留空跟随通用设置',
  'config.row.split_model.name': '执行模型',
  'config.row.split_model.caption': '拆分节点在目标宿主上的模型',
  'config.row.split_on_offline.name': '宿主离线策略',
  'config.row.split_on_offline.caption': '目标宿主离线时的处理方式',
  'config.row.model.name': '本机模型',
  'config.row.model.caption': '本项目各管线在本机 DSH 上使用的模型，仅对本机生效，其余宿主各自独立配置',
  'config.row.model.caption.antigravity': '本项目各管线在本机 Antigravity 上使用的模型，仅对本机生效，其余宿主各自独立配置',
  'config.row.model.caption.codex': '本项目各管线在本机 Codex 上使用的模型，仅对本机生效，其余宿主各自独立配置',
  'config.row.host.name': '默认执行宿主',
  'config.row.host.caption': '留空沿用当前驱动宿主；变更仅影响后续派发，跟机器走不写入项目文件。',
  /* The line category's rows: the engine's own line-layer knobs, then the kit's, the per-node
   * review's and the plugin knobs a line may carry — the knobs keep the names the project rows use,
   * and speak these captions under the picker. */
  'config.line.row.when_shelved.name': '节点未交付处理',
  'config.line.row.when_shelved.caption': '该管线内节点未能交付时的处理方式，留空则继承项目配置',
  'config.line.row.parallel.name': '管线最大并发数',
  'config.line.row.parallel.caption': '该管线同时执行的最大节点与会话数量，留空则继承项目或全局配置',
  'config.line.row.worktree_mode.name': 'Worktree 隔离模式',
  'config.line.row.worktree_mode.caption': '该管线节点是否在独立 Git worktree 中执行，留空则继承项目或全局配置',
  'config.line.row.model.name': '本机模型',
  'config.line.row.model.caption': '该管线的会话在本机 DSH 上使用的模型，留空则继承项目配置',
  'config.line.row.model.caption.antigravity': '该管线的会话在本机 Antigravity 上使用的模型，留空则继承项目配置',
  'config.line.row.model.caption.codex': '该管线的会话在本机 Codex 上使用的模型，留空则继承项目配置',
  'config.line.row.model.caption.remote.dsh': '该管线的会话在 DSH 上使用的模型，留空则继承项目配置',
  'config.line.row.model.caption.remote.antigravity': '该管线的会话在 Antigravity 上使用的模型，留空则继承项目配置',
  'config.line.row.model.caption.remote.codex': '该管线的会话在 Codex 上使用的模型，留空则继承项目配置',
  'config.line.row.model.caption.remote.other': '该管线的会话在目标宿主上使用的模型，留空则继承项目配置',
  'config.line.row.host.name': '指定宿主',
  'config.line.row.host.caption': '该管线默认派发到的执行宿主（如 dsh 或 antigravity），留空则沿用当前驱动宿主',
  /* The route control's one non-route choice: a line inherits the project's route, and the project's
   * own layer inherits whatever DSH itself opens a session with. */
  'config.model.inherit': '继承项目配置',
  'config.model.dropped': '当前值不在目录中，已原样保留。',
  'config.model.host-default': '跟随 DSH 默认模型',
  'config.model.host-default.antigravity': '跟随 Antigravity 默认模型',
  'config.model.host-default.codex': '跟随 Codex 默认模型',
  /* The name of a host-keyed row whose target is another harness: the platform itself, never "local". */
  'config.model.target.dsh': 'DSH 模型',
  'config.model.target.antigravity': 'Antigravity 模型',
  'config.model.target.codex': 'Codex 模型',
  'config.model.target.other': '目标宿主模型',
  /* The model + thinking-effort picker: the floating layer's two standing rows, its drill views,
   * and the effort row's own three states — the two states a model with no levels and no model at
   * all say in words, never by hiding the row. */
  'config.model.menu.aria': '选择模型与思考强度',
  'config.model.menu.model': '模型',
  'config.model.menu.effort': '思考强度',
  'config.model.menu.back': '返回',
  'config.model.menu.search': '搜索模型',
  'config.model.menu.search.clear': '清空搜索',
  'config.model.menu.empty': '没有匹配的模型',
  'config.model.follow-host': '跟随宿主默认',
  'config.effort.model-default': '模型默认',
  'config.effort.unsupported': '不支持',
  'config.effort.follow-default': '跟随默认',
  'config.effort.word.low': '低',
  'config.effort.word.medium': '中',
  'config.effort.word.high': '高',
  'config.effort.word.xhigh': '极高',
  'config.effort.word.minimal': '最小',
  'config.line.row.code.caption': '该管线是否携带代码工程套件，设置后覆盖项目配置',
  'config.line.row.test_tier.caption': '该管线的验证档位，留空则继承项目配置',
  'config.line.row.doc_sync.caption': '该管线节点收尾是否同步文档，留空则继承项目配置',
  'config.line.row.node_review_rounds.caption': '该管线内单个节点的复审方式，默认继承项目配置',
  'config.line.row.on_review_limit.caption': '该管线内复审到顶时的处理动作，留空则继承项目配置',
  'config.line.row.issue_pool.caption': '该管线节点完成时是否检查问题池权重，设置后覆盖项目配置',
  'config.line.row.issue_pool_weight_limit.caption': '该管线专属的问题池权重阈值，留空则继承项目配置',
  'config.line.row.issue_pool_host.caption': '该管线修复节点的派发宿主，留空继承项目配置',
  'config.line.row.issue_pool_model.caption': '该管线修复节点在目标宿主上的模型，留空继承项目配置',
  'config.line.row.issue_pool_on_offline.caption': '该管线目标宿主离线时的处理方式，留空继承项目配置',
  'config.line.row.test_audit.caption': '该管线节点完成时是否检查测试耗时，设置后覆盖项目配置',
  'config.line.row.test_seconds_limit.caption': '该管线专属的测试耗时阈值（秒），留空则继承项目配置',
  'config.line.row.test_audit_delete.caption': '该管线专属的灰区测试删除策略，留空则继承项目配置',
  'config.line.row.test_audit_split.caption': '该管线是否允许建立或移入快慢分档，留空则继承项目配置',
  'config.line.row.test_audit_host.caption': '该管线测试精简节点的派发宿主，留空继承项目配置',
  'config.line.row.test_audit_model.caption': '该管线测试精简节点在目标宿主上的模型，留空继承项目配置',
  'config.line.row.test_audit_on_offline.caption': '该管线目标宿主离线时的处理方式，留空继承项目配置',
  'config.line.row.review_auto.caption': '该管线排空时是否自动验收，设置后覆盖项目配置',
  'config.line.row.max_review_rounds.caption': '该管线专属的自动验收轮数上限，默认继承项目配置',
  'config.line.row.file_split.caption': '该管线节点完成时是否检查大文件并插入拆分节点，设置后覆盖项目配置',
  'config.line.row.split_line_threshold.caption': '该管线专属的文件行数阈值，留空则继承项目配置',
  'config.line.row.split_host.caption': '该管线拆分节点的派发宿主，留空继承项目配置',
  'config.line.row.split_model.caption': '该管线拆分节点在目标宿主上的模型，留空继承项目配置',
  'config.line.row.split_on_offline.caption': '该管线目标宿主离线时的处理方式，留空继承项目配置',
  /* The node panel's rows: a write lands on this node alone, and an empty control follows the
   * chain below it (the line, then the project). These sentences say that, so a node panel never
   * borrows the line's copy. */
  'config.node.row.model.caption': '该节点的会话在本机 DSH 上使用的模型，留空则继承上级配置',
  'config.node.row.model.caption.antigravity': '该节点的会话在本机 Antigravity 上使用的模型，留空则继承上级配置',
  'config.node.row.model.caption.codex': '该节点的会话在本机 Codex 上使用的模型，留空则继承上级配置',
  'config.node.row.model.caption.remote.dsh': '该节点的会话在 DSH 上使用的模型，留空则继承上级配置',
  'config.node.row.model.caption.remote.antigravity': '该节点的会话在 Antigravity 上使用的模型，留空则继承上级配置',
  'config.node.row.model.caption.remote.codex': '该节点的会话在 Codex 上使用的模型，留空则继承上级配置',
  'config.node.row.model.caption.remote.other': '该节点的会话在目标宿主上使用的模型，留空则继承上级配置',
  'config.node.row.host.caption': '该节点派发到的执行宿主（如 dsh 或 antigravity），留空则沿用驱动宿主',
  'config.node.row.host.todo': '计划派发',
  'config.node.row.host.next': '下次派发',
  'config.node.row.host.done': '派发设置',
  'config.node.row.parallel.name': '并发数',
  'config.node.row.parallel.caption': '该节点同时执行的会话数量，留空则继承上级配置',
  'config.node.row.when_shelved.caption': '该节点未能交付时的处理方式，留空则继承上级配置',
  'config.node.row.code.caption': '该节点是否携带代码工程套件，设置后覆盖上级配置',
  'config.node.row.test_tier.caption': '该节点的验证档位，留空则继承上级配置',
  'config.node.row.doc_sync.caption': '该节点收尾是否同步文档，留空则继承上级配置',
  'config.node.row.node_review_rounds.caption': '该节点交付前的内部复审方式，默认继承上级配置',
  'config.node.row.on_review_limit.caption': '该节点复审到顶时的处理动作，留空则继承上级配置',
  'config.node.row.issue_pool.caption': '该节点完成时是否检查问题池权重，设置后覆盖上级配置',
  'config.node.row.issue_pool_weight_limit.caption': '该节点的问题池权重阈值，留空则继承上级配置',
  'config.node.row.issue_pool_host.caption': '该节点修复节点的派发宿主，留空继承上级配置',
  'config.node.row.issue_pool_model.caption': '该节点修复节点在目标宿主上的模型，留空继承上级配置',
  'config.node.row.issue_pool_on_offline.caption': '该节点目标宿主离线时的处理方式，留空继承上级配置',
  'config.node.row.test_audit.caption': '该节点完成时是否检查测试耗时，设置后覆盖上级配置',
  'config.node.row.test_seconds_limit.caption': '该节点的测试耗时阈值（秒），留空则继承上级配置',
  'config.node.row.test_audit_delete.caption': '该节点的灰区测试删除策略，留空则继承上级配置',
  'config.node.row.test_audit_split.caption': '该节点是否允许建立或移入快慢分档，留空则继承上级配置',
  'config.node.row.test_audit_host.caption': '该节点测试精简节点的派发宿主，留空继承上级配置',
  'config.node.row.test_audit_model.caption': '该节点测试精简节点在目标宿主上的模型，留空继承上级配置',
  'config.node.row.test_audit_on_offline.caption': '该节点目标宿主离线时的处理方式，留空继承上级配置',
  'config.node.row.review_auto.caption': '该节点是否声明启用自动验收（管线排空时插入验收节点），设置后覆盖上级配置',
  'config.node.row.max_review_rounds.caption': '该节点声明的自动验收轮数上限，默认继承上级配置',
  'config.node.row.file_split.caption': '该节点完成时是否检查大文件并插入拆分节点，设置后覆盖上级配置',
  'config.node.row.split_line_threshold.caption': '该节点的文件行数阈值，留空则继承上级配置',
  'config.node.row.split_host.caption': '该节点拆分节点的派发宿主，留空继承上级配置',
  'config.node.row.split_model.caption': '该节点拆分节点在目标宿主上的模型，留空继承上级配置',
  'config.node.row.split_on_offline.caption': '该节点目标宿主离线时的处理方式，留空继承上级配置',
  'config.plugin-event.skipped': '已跳过',
  'config.plugin-event.fallback': '已回落',
  'config.plugin-event.dismiss': '关闭此提示',

  /* ── What a node is waiting on ────────────────────────────────────────────────────────────── */
  /* The owed-prerequisite sentence is asked for in two pieces, around the number: the panel styles
   * that number, and a language is free to put it first (see the English table, where the head
   * is empty). Splitting one finished sentence on the number would break the moment word order
   * moved. */
  'deps.owed.head': '前置节点 ',
  'deps.owed.tail': ' 个',

  /* ── The reading marks shared by the panes ────────────────────────────────────────────────── */
  'marks.running.elapsed': '进行中 · {elapsed}',

  /* ── How a moment reads ───────────────────────────────────────────────────────────────────── */
  /* Which moment is "now" is decided once, on the fetch beat, and handed to these words; they take
   * the current time from the caller and never read a clock of their own. */
  'date.today': '今天',
  'date.yesterday': '昨天',
  'date.before-yesterday': '前天',
  'date.month-day': '{month}月{day}日',

  /* ── How a span reads ────────────────────────────────────────────────────────────────────── */
  /* The unit the model measured, said in this language's own hand: the hours and the minutes left
   * past them, the minutes and the seconds left past them, or the smaller unit alone when nothing
   * is left past it. No verb stands beside the number — no "has run" — because a window putting a
   * number on its own title line has already said what the number is about. */
  'span.hours-minutes': '{hours}小时{minutes}分',
  'span.hours': '{hours}小时',
  'span.minutes-seconds': '{minutes}分{seconds}秒',
  'span.minutes': '{minutes}分',
  'span.seconds': '{seconds}秒',

  /* ── How long ago reads ──────────────────────────────────────────────────── */
  /* The in-play time readings say "how long ago": the model measures the age at its largest unit
   * (a month as 30 days, a year as 365, no remainder) and this table only says it. Under a minute
   * there is no number — it reads as the `age.now` string below (just now). Chinese puts the
   * relative phrase first and hangs the transition verb after it; the four verbs say which event
   * the moment was: added to the plan, taken over, delivered, shelved. */
  'age.now': '刚刚',
  'age.minutes.one': '{count}分钟前',
  'age.minutes.other': '{count}分钟前',
  'age.hours.one': '{count}小时前',
  'age.hours.other': '{count}小时前',
  'age.days.one': '{count}天前',
  'age.days.other': '{count}天前',
  'age.months.one': '{count}个月前',
  'age.months.other': '{count}个月前',
  'age.years.one': '{count}年前',
  'age.years.other': '{count}年前',
  'stamp.added': '{when}加入',
  'stamp.started': '{when}开始',
  'stamp.delivered': '{when}交付',
  'stamp.shelved': '{when}挂起',

  /* ── The overview ─────────────────────────────────────────────────────────────────────────── */
  /* The stage's empty state: what the record says when no window can be drawn. Three situations,
   * three sentences — a record with no node, one that names no session yet, and one whose sessions
   * are none of them drawable now — because they are different things to know. The stage says which
   * one it is and nothing more: the move is the folded drawer on the right edge, which needs no sentence. */
  'overview.empty.no-nodes': '这个工作区还没有节点。',
  'overview.empty.has-records': '已有问题、指令或灵感保留在对应标签。',
  'overview.empty.view-pipeline': '查看管线',
  'overview.empty.no-session': '这个工作区没有已执行的节点。',
  'overview.empty.no-window': '当前没有可识别的运行中会话。',
  'overview.empty.no-window-running': '还有 {count} 个节点在运行，当前宿主暂时无法显示对应会话。',
  /* The frameless cockpit the 当前页 fronts while nothing is being worked. The welcome names the
   * one initialization move and where the record will live; the ready stage says what launching
   * the fronted line actually does (the plan sentence's pieces ride one sentence key, so the join
   * and the full stop are this language's own); the turned-over stage says the work is done and
   * offers the way into a new plan. Each stage keeps one quiet jump back to what finished last. */
  'overview.idle.welcome.title': '欢迎使用超级工坊！',
  'overview.idle.welcome.body': '初始化工坊后，即可规划节点并自动推进任务。',
  'overview.idle.welcome.cta': '初始化工坊',
  'overview.idle.welcome.hint': '将在当前目录生成 .superworker/',
  'overview.idle.opening': '正在打开会话…',
  'overview.idle.ready.title': '「{title}」已就绪！',
  'overview.idle.ready.cta': '开始推进',
  'overview.idle.ready.busy': '正在派发…',
  'overview.idle.plan.single': '共 1 个节点，启动后立即开始推进',
  'overview.idle.plan.said': '{wave}，{total}，{gate}。',
  'overview.idle.plan.wave': '首轮会同时开启 {count} 个任务',
  'overview.idle.plan.solo': '将从第 1 个任务开始推进',
  'overview.idle.plan.total': '共 {count} 个节点',
  'overview.idle.plan.gates': '中途有 {count} 处需要你确认',
  'overview.idle.plan.auto': '全程自动推进，完成后提醒你验收',
  'overview.idle.switch': '切换规划',
  'overview.idle.done.title': '所有节点都完工啦！',
  'overview.idle.done.body': '随时使用超级工坊规划新目标，或开启新的任务。',
  'overview.idle.done.cta': '开启新规划',
  'overview.idle.done.wins': '查看成就',
  'overview.lastdone.label': '上次完成：',
  'overview.lastdone.aria': '打开上次完成的会话',
  /* The completion celebration: the headline and the warm sentence under it, and its two moves —
   * 知道了 files the completion as read (and clears the host's unread dot when it can); 查看结果
   * files it and opens the finished line's result, falling back to the node page when this machine
   * no longer holds the session. */
  'overview.finish.title': '「{title}」已完成！',
  'overview.finish.body': '用 {elapsed} 顺利完成了 {count} 个节点，干得漂亮。',
  'overview.finish.body.no-elapsed': '顺利完成了 {count} 个节点，干得漂亮。',
  'overview.finish.body.only-elapsed': '用时 {elapsed}，干得漂亮。',
  'overview.finish.body.bare': '顺利完成，干得漂亮。',
  'overview.finish.ack': '知道了',
  'overview.finish.view': '查看结果',
  'overview.finish.fallback': '对应会话已不在本机，已打开该管线地图。',
  /* The folded drawer on the 当前页's right edge: every line waiting to be launched but not
   * fronted by the stage, each with its explicit start press, and the graph door at the foot —
   * behind a handle whose one label names both directions, `aria-expanded` carrying which way the
   * fold stands. */
  'overview.launch.drawer': '待启动的规划',
  'overview.launch.handle': '展开或收起启动抽屉',
  'overview.launch.start': '启动',
  'overview.launch.pick': '将这条规划设为主推',
  'overview.launch.route': '开一个改图会话',
  /* The one word the floating retry says, beside the glyph: the pane's own comment defers the word
   * to the caller, and the caller is this panel. */
  'overview.retry': '重试',
  /* A window's own readings line and its rows' verbs. The two person-waiting modes reuse the gate
   * words — the same fact said the same way on every view — so only the third mode needs a word of
   * its own here. */
  'overview.weight.light': '轻',
  'overview.weight.standard': '标准',
  'overview.mode.auto': '自动',
  /* The feed's own row words. `input` names the prompt the conversation was handed — the one row that
   * is not the conversation's, drawn so the reply has something above it to reply to. It reads as the
   * action word the others are, never as a verb of the reader's: it says what this line is, the
   * way the `overview.row.think` ("thinking") and `overview.row.output` ("output") strings below
   * do. */
  'overview.row.input': '输入',
  'overview.row.think': '思考',
  'overview.row.read': '读取',
  'overview.row.write': '写入',
  'overview.row.run': '运行',
  'overview.row.output': '输出',
  'overview.row.dispatch': '派出',
  'overview.row.fail': '失败',
  'overview.row.tool': '调用',
  /* The one short word a broken window's line says: why this step stands as a break, in the fewest
   * syllables the reader can still tell apart. The turn's own reason is carried verbatim off DSH's
   * `turn/end` where there is one. `before` is the word for the break the log cannot name — the turn
   * closed by itself (`completed` says the model stopped talking, never that the work landed) with no
   * ticket handed in behind it, so the line says what actually happened instead of repeating a word
   * that would read as success. `other` is also the word for an ending the log does not carry. */
  'overview.fault.before': '提前结束',
  'overview.fault.child': '子代理执行中断',
  'overview.fault.user': '被手动停下',
  'overview.fault.disposed': '宿主中断',
  'overview.fault.interrupted': '进程中断',
  'overview.fault.error': '出错',
  'overview.fault.other': '没有交代',
  /* The name a window whose title the record does not name is announced by: what pressing it does. */
  'overview.window.aria': '打开这个会话',
  /* The stage's two drawings, on the pane's own corner control: every row the feed holds, or one line
   * per step. `draw` rather than `mode`, because `overview.mode.*` above is the node's own mode, and
   * one word must not come to mean two things. */
  'overview.draw.aria': '这一步怎么画',
  'overview.draw.full': '完整',
  'overview.draw.brief': '简洁',
  /* The child pager: how many child conversations the column draws at once, the two steps, and the
   * range the reader is looking at. The word is the one the prototype's stage uses. */
  'overview.child.prev': '上一组',
  'overview.child.next': '下一组',
  'overview.child.range': '子代理 {from}–{to} / {total}',
  /* A step said in one line. Every word below is DSH's own — `message.stepProcess.*` in `ui-chat`'s
   * locale table — quoted as it stands, so a collapsed step in the harness's conversation and a step
   * on this stage say the same thing. `done` is what a finished step did; `run` is what the step being
   * worked is on. The one deviation is `done.subagents`: this panel calls a dispatch the word at
   * `overview.row.dispatch` below (dispatched).
   *
   * The four pieces under them are DSH's join and not words of this panel's: `joinTwo` binds two
   * categories, `shared` is the prefix two labels elide when both open with it, `comma` joins three,
   * and `more` closes a title that had more than three. */
  'brief.done.thinking': '已完成分析',
  'brief.done.read': '已读取文件',
  'brief.done.readImage': '已读取图片',
  'brief.done.search': '已搜索代码',
  'brief.done.write': '已写入文件',
  'brief.done.edit': '修改了文件',
  'brief.done.commands': '执行了命令',
  'brief.done.code': '运行了代码',
  'brief.done.webSearch': '已搜索网页',
  'brief.done.webFetch': '已访问网页',
  'brief.done.subagents': '已派出',
  'brief.done.plan': '更新了计划',
  'brief.done.questions': '向用户提出了问题',
  'brief.done.tools': '已调用工具',
  'brief.run.thinking': '正在分析请求',
  'brief.run.read': '正在读取文件',
  'brief.run.readImage': '正在读取图片',
  'brief.run.search': '正在搜索代码',
  'brief.run.write': '正在写入文件',
  'brief.run.edit': '正在编辑文件',
  'brief.run.commands': '正在运行命令',
  'brief.run.code': '正在运行代码',
  'brief.run.webSearch': '正在搜索网页',
  'brief.run.webFetch': '正在访问网页',
  'brief.run.subagents': '正在派出',
  'brief.run.plan': '正在更新计划',
  'brief.run.questions': '等待你的操作',
  'brief.run.tools': '正在调用工具',
  'brief.step.joinTwo': '{first}并{second}',
  'brief.step.shared': '已',
  'brief.step.comma': '，',
  'brief.step.more': '{title}等',

  /* ── When an operation is refused ─────────────────────────────────────────────────────────── */
  /* Each code from `src/host/failure.ts` and `src/client/shared/failure.ts` reads as one of these.
   *
   * Two of them are the whole detail and nothing else: `tool-refused` and `transport-failed` carry
   * another program's words — the words layer's own reason, or a message from the transport — and no
   * table here owns those. They are carried out verbatim, which is also why the panel can show
   * them in a language it does not speak; `failure.unstated` stands in when they said nothing. */
  'failure.arg-not-allowed': '该参数不能进入记录：{detail}',
  'failure.root-not-string': '这次调用交给它的工作区根不是一个名字：{detail}',
  'failure.tool-refused': '{detail}',
  'failure.scope-unknown': '无法识别的范围：{detail}',
  'failure.empty-text': '空话不落笔：先写一句原话。',
  'failure.no-session-service': '这个宿主没有 {detail} 服务，开不了会话。',
  'failure.prompt-missing': '这一格的派发提示不在记录里（{detail}）：先派发，再开会话。',
  'failure.open-failed': '会话没有开成：{detail}',
  'failure.dispatch-refused': '派发没有完成：{detail}',
  'failure.host-workspace-unregistered': '目标宿主尚未打开过该工作区，请先在对应应用中打开一次该目录：{detail}',
  'failure.host-offline': '目标宿主未启动或无法连接，请先启动对应应用后再派发：{detail}',
  'failure.host-auth-failed': '目标宿主鉴权失败，请重启宿主应用或检查控制面凭据：{detail}',
  'failure.host-approval-required': '目标宿主的命令执行策略需要人工确认，请在对应应用中切换为全自动策略后重试：{detail}',
  'failure.no-operation': '这条通道上没有 {detail} 这个操作。',
  'failure.not-connected': '该部署未连接记录服务，无法读取记录。',
  'failure.no-write-channel': '该部署没有可用的写入通道。',
  'failure.unparsable-answer': '宿主返回了无法解析的数据。',
  'failure.transport-failed': '{detail}',
  'failure.config-unreadable': '无法读取该工作区的项目设置。',
  'failure.config-write-failed': '这次写入没有生效。',
  'failure.settings-refused': '保存失败：设置服务没有接受这次改动。',
  'failure.settings-unwritable': '显示偏好未能保存：设置服务未连接，本次改动只在当前页面生效。',
  'failure.unstated': '这次操作没有成功，也没有说出原因。',
  'relay.fault.host-offline': '宿主离线',
  'relay.fault.host-auth-failed': '鉴权失败',
  'relay.fault.host-workspace-unregistered': '未注册工作区',
  'relay.fault.host-approval-required': '需人工审批',
  'relay.fault.recovery-spent': '重试耗尽',
  'relay.fault.dispatch-refused': '接力失败',
  'relay.fault.title': '{label}（{count} 次）· {detail}',
  'relay.fault.title.bare': '{label}（{count} 次）',

  /* ── First-run Quick Start tour ───────────────────────────────────────────────────────────── */
  /* The six screens' words, in the order the card walks them. The two-line bodies are two keys
   * each: the break is layout, not phrasing, so it does not belong inside a translated string. */
  'guide.door': '快速开始',
  'tour.s1.title': '欢迎使用超级工坊',
  'tour.s1.body1': '先在会话里敲定计划，再由子会话并行推进任务，只在关键节点请你确认。',
  'tour.s1.body2': '接下来几步带你了解核心入口与流程。',
  /* The choice step: the two presets' names come from the shared words (`common.preset.*`), so this
   * screen only owns its title, its sentence, the muted settings hint, and the cards' bullets. */
  'tour.preset.title': '选择常用工作模式',
  'tour.preset.body': '新工作区会快照这套默认配置；已有项目不受影响。',
  'tour.preset.hint': '* 稍后可随时在「工坊配置」中调整',
  'tour.preset.unreadable': '无法读取全局默认设置。可先跳过，稍后在设置中重试。',
  'tour.preset.retry': '重试',
  'tour.preset.group.aria': '默认工作模式',
  'tour.preset.general.b1': '适用于调研、写作与日常任务',
  'tour.preset.general.b2': '流程精简，直通执行不打扰',
  'tour.preset.general.b3': '工程插件与自检修复默认关闭',
  'tour.preset.code.b1': '适用于代码开发与工程项目',
  'tour.preset.code.b2': '开启节点复审与工作树隔离',
  'tour.preset.code.b3': '默认启用代码套件与问题池',
  'tour.preset.custom.b1': '保留当前全局自定义配置，不会被覆盖',
  'tour.preset.custom.b2': '适合已有自定义工作流的用户',
  'tour.preset.custom.b3': '可在「工坊配置」按需微调',
  'tour.s2.title': '从规划开始',
  'tour.s2.lead': '在「当前」右侧抽屉打开新规划，就绪后即可启动：',
  'tour.s2.route': '将想法变成可推进的计划；',
  'tour.s2.conduct': '在主位点「开始推进」或在抽屉逐条启动。',
  'tour.s3.title': '「当前」：观察与推进',
  'tour.s3.body': '运行中的会话与待确认节点都会汇总在这里。没有待处理事项时，无需介入。',
  'tour.s4.title': '「管线」：整张路线图',
  /* The page name the paragraph turns to is its own key so the card can hold it on one line. */
  'tour.s4.body': '在顶栏切换地图与明细，查看每个节点的状态与依赖；切到',
  'tour.s4.name': '「成就」',
  'tour.s4.tail': '可回顾已交付的成果。',
  'tour.s5.title': '开始第一条规划',
  'tour.s5.body1': '在规划会话里说出想完成的事即可。',
  'tour.s5.body2': '更多内置功能，随时可以在会话中询问助手。',
  'tour.s5.hint.lead': '* 随时点右上角',
  'tour.s5.hint.tail': '重温本引导',
  'tour.prev': '上一步',
  'tour.next': '下一步',
  'tour.pager': '第 {index} 步，共 {total} 步',
  'tour.skip': '跳过',
  'tour.skip.last': '稍后再说',
  'tour.start.lead': '用 ',
  'tour.start.after': ' 开始',
  'tour.start.need-workspace': '请先选择工作区',
  /* ── The Quick Start tour's stage ─────────────────────────────────────────────────────────── */
  /* The six screens the tour card draws above its words: the mini-panel each one is about, the
   * labels inside it, and the last screen's own little conversation. Words the panel already speaks
   * elsewhere (the four view tabs, the checkpoint word at `gate.checkpoint`, the delivered word at
   * `state.done`) are asked for under those keys, not here. */
  'tour.stage.welcome.node1.label': '说出想法',
  'tour.stage.welcome.node1.sub': '一句话就够',
  'tour.stage.welcome.node2.label': '拆成计划，自己往下推',
  'tour.stage.welcome.node2.sub': '不用你催',
  'tour.stage.welcome.node3.label': '关键处，你来拍板',
  'tour.stage.welcome.node3.sub': '省心又放心',
  'tour.stage.plus.hint': '点这里打开 →',
  'tour.stage.plus.toast': '新规划会话已打开',
  'tour.stage.plus.plan': '暗色模式',
  'tour.stage.mini.workspace': 'demo-app',
  'tour.stage.mini.pipeline': '暗色模式',
  'tour.stage.current.agent': '主助手',
  'tour.stage.current.think': '思考',
  'tour.stage.current.thinkText': '拆解「暗色模式」节点',
  'tour.stage.current.read': '读取',
  'tour.stage.current.write': '写入',
  'tour.stage.current.dispatch': '派出',
  'tour.stage.current.dispatchText': '两位子助手分头干活',
  'tour.stage.current.subagent': '子助手',
  'tour.stage.current.palette': '调整配色',
  'tour.stage.current.running': '运行中',
  'tour.stage.current.review': '验收',
  'tour.stage.current.waiting': '等你确认',
  'tour.stage.overview.map': '地图',
  'tour.stage.overview.achievements': '成就',
  'tour.stage.overview.details': '明细',
  'tour.stage.overview.running': '运行',
  'tour.stage.overview.pending': '待确认',
  'tour.stage.overview.done': '已完成',
  'tour.stage.overview.node.scope': '需求梳理',
  'tour.stage.overview.node.design': '方案设计',
  'tour.stage.overview.node.toggle': '切换开关',
  'tour.stage.overview.node.review': '验收确认',
  'tour.stage.overview.node.release': '上线发布',
  'tour.stage.overview.ago.now': '刚刚',
  'tour.stage.overview.ago.hour1': '1 小时前',
  'tour.stage.overview.ago.hour2': '2 小时前',
  'tour.stage.go.title': '新会话',
  'tour.stage.go.question': '「灵感」和「指令」页是干嘛用的？',
  'tour.stage.go.answer.command': '「指令」',
  'tour.stage.go.answer.commandText': '是你给它留的长期叮嘱，写一次，后面每轮它都记得；',
  'tour.stage.go.answer.idea': '「灵感」',
  'tour.stage.go.answer.ideaText': '是随手记点子的地方，挑中了一键就变成计划节点。',
  'tour.stage.go.placeholder': '说出你的想法…',
  'tour.stage.go.idea': '给我的博客加上暗色模式',

  /* ── Usage notice (standalone modal + tour step) ──────────────────────────────────────────── */
  'notice.door': '使用须知',
  'notice.title': '使用须知',
  'notice.body': '超级工坊会在子对话中全自动推进任务。开始之前，请先了解当前平台的运行要求与限制。',
  'notice.ok': '知道了',
  'notice.host.dsh': 'DeepSeek Harness',
  'notice.host.antigravity': 'Antigravity',
  'notice.dsh.i1.title': '开启完全权限',
  'notice.dsh.i1.desc': '在 DeepSeek Harness 设置中开启完全权限，避免子会话自动推进时被审批弹窗打断。请仅在可信环境下开启。',
  'notice.dsh.i2.title': '保持应用开启',
  'notice.dsh.i2.desc': '后台节点自动推进由宿主面板驱动，管线运行期间请保持 DeepSeek Harness 打开。',
  'notice.ag.i1.title': '开启无值守策略（Turbo）',
  'notice.ag.i1.desc': '将终端执行策略设为无值守，避免子会话执行命令时被确认弹窗打断。请仅在可信环境下开启。',
  'notice.ag.i2.title': '新工作区先在应用内打开一次',
  'notice.ag.i2.desc': 'Antigravity 无法通过接口自动注册新工作区目录，首次使用或跨宿主派发前请先打开该文件夹一次。',
  'notice.ag.i3.title': '保持应用开启',
  'notice.ag.i3.desc': '自动推进与跨宿主派发依赖本机应用在线，运行期间请保持 Antigravity 打开。',
  'notice.host.codex': 'Codex',
  'notice.codex.launch.title': '用 SuperWorker Desktop 启动 Codex',
  'notice.codex.launch.desc': '共享模式可自动接单，但助手暂时无法读取其他聊天。要用这类功能，请完全退出后从原入口启动。',
  'notice.codex.workspace.title': '核对顶部选中的工作区',
  'notice.codex.workspace.desc': '项目设置、指令和灵感会保存在这里。首次接单时，Codex 可能会询问你是否信任该文件夹。',
  'notice.codex.permissions.title': '检查新聊天的权限',
  'notice.codex.permissions.desc': '子对话沿用 Codex 权限。「完全访问」允许助手直接改文件、运行命令，请仅在可信环境下开启。',
  'tour.notice.title': '运行前的小须知',
  'tour.notice.hint.lead': '* 随时点右上角',
  'tour.notice.hint.tail': '再次查看本须知',

  /* ── Quota usage heads-up (tour step 4) ───────────────────────────────────────────────────── */
  'tour.quota.stage.title': '全自动推进会消耗更多额度',
  'tour.quota.stage.sub': '超级工坊以自动化与稳定交付为目标，更适合额度充裕的场景。',
  'tour.quota.title': '控制额度消耗的小技巧',
  'tour.quota.b1': '按节点选择模型，把规划留给强模型，常规执行交给轻量模型。',
  'tour.quota.b2': '「工坊配置」中可以按需启用插件从而减少消耗。',
  'tour.quota.b3': '通过跨宿主协同，在不同平台间按模型强弱与可用额度分工协作。',

  /* ── Plugin update indicator (DSH host only) ──────────────────────────────────────────────── */
  'update.pill.aria': '发现插件更新 {version}',
  'update.available.title': '发现可用更新',
  'update.available.desc': '已通过基座兼容性校验。可前往 DSH 插件详情页执行更新与热重载。',
  'update.available.prerelease': '当前新版本为预览版：跳转后请在版本列表右下角勾选「显示预览版」再点击 Update。',
  'update.incompatible.title': '发现新版本（暂不兼容当前环境）',
  'update.incompatible.desc': '该版本要求 {req}（当前为 {runtime}），暂无法在当前版本直接安装。',
  'update.incompatible.descSimple': '该版本与当前运行的 DSH 版本不兼容，暂无法直接安装。',
  'update.dismiss': '忽略此版本',
  'update.openPlugins': '前往插件页更新',
  'update.openDetails': '查看插件详情',
  'settings.updates.title': '插件更新提醒',
  'settings.updates.enabled': '检查可用更新',
  'settings.updates.enabledDesc': '仅在通过 npm registry 安装时查询；本地 .tgz 或 link: 开发包自动静默。',
  'settings.updates.channel': '接收更新通道',
  'settings.updates.channelDesc': '默认跟随当前安装版本的稳定级别（装 RC 时提示 RC 与正式版）。',
  'settings.updates.channel.follow': '跟随当前版本（推荐）',
  'settings.updates.channel.stable': '仅正式版',
  'settings.updates.channel.rc': 'RC 及以上',
  'settings.updates.channel.alpha': '包含 Alpha',
} as const

/**
 * Every key this panel can ask for.
 *
 * Derived from the table above rather than declared separately: one list, so a key cannot exist
 * in the type and be missing from the words. Every other locale is typed against this, which is what
 * makes a missing or extra key a compile error.
 */
export type WordKey = keyof typeof zh

/**
 * The panel's English word lookup table.
 *
 * Typed as a complete map of the key set {@link zh} states, so this file cannot lose a key or
 * invent one: an omission or a typo is a compile error, not a screen where one word stays in the
 * wrong language. Adding a language means adding a sibling file with the same shape and listing it
 * in `./index.ts` — no other file changes.
 */
import type { WordKey } from './zh.ts'

export const en: Readonly<Record<WordKey, string>> = {
  /* ── The panel's identity ─────────────────────────────────────────────────────────────────── */
  /* The wordmark is the product's own name, so it stays the same word in every language; the row
   * in DSH's sidebar is where the panel sits; the section is its knobs. The Chinese section word
   * (the zh copy of `settings.section`) is deliberately the "configure" word rather than the
   * "settings" word, so it stays apart from the panel's own settings pane (the zh copy of
   * `view.config`). */
  'brand.mark': 'SUPERWORKER',
  'seat.label': 'Superworker',
  'settings.section': 'Superworker',

  /* ── When the panel has nothing to draw ───────────────────────────────────────────────────── */
  'panel.not-enabled': 'This workspace’s record has no nodes yet.',
  'panel.no-record': 'This workspace has no Superworker record.',
  'panel.no-record.start': 'Quick start with /sw-route',
  'panel.ungrouped-empty': 'The ungrouped bucket holds no record; this session belongs to a workspace in the list.',
  'panel.unreadable': 'This workspace’s record cannot be read.',
  'panel.unreadable.title': 'Cannot read record',
  'panel.unreadable.body': 'Check the format and permissions of .superworker/, then reload.',
  'panel.disconnected.title': 'Record service disconnected',
  'panel.retry-read': 'Reload',
  'panel.snapshot.readonly': 'Read-only snapshot',
  'panel.snapshot.stale': 'Connection lost; showing the last read-only snapshot ({time}).',
  'panel.snapshot.stale.bare': 'Connection lost; showing the last read-only snapshot.',
  'panel.snapshot.reconnect': 'Reconnect',
  'panel.no-workspace': 'No workspace is picked yet.',

  /* The pane-level crash guard's sentence (`pane-boundary.tsx`). The Chinese wording is the
   * reader's own, approved verbatim; this is its English rendering of the same sentence. */
  'panel.crashed': 'An error occurred while displaying this page.',

  /* The legacy-directory notice: the workspace still holds the previous record directory, so the
   * panel has nothing to draw and one way forward. The body names the directory this plugin reads,
   * never the one it replaced — the old name is the engine's fact to spell, not this panel's. */
  'panel.legacy.title': 'The record directory was renamed',
  'panel.legacy.body': 'This project still uses the previous record directory. The plugin reads `.superworker` only, so there is nothing to show here.',
  'panel.legacy.link': 'Let an agent finish the migration',

  /* ── The workspace selector ───────────────────────────────────────────────────────────────── */
  'workspace.aria': 'Workspace',
  'workspace.ungrouped': 'Ungrouped',
  'workspace.unpicked': 'Pick a workspace',
  'workspace.search': 'Search workspaces by name or path',
  'workspace.search.clear': 'Clear search',
  'workspace.empty': 'No matching workspace',

  /* ── The vocabulary of state ──────────────────────────────────────────────────────────────── */
  'state.done': 'Delivered',
  'state.running': 'Running',
  'state.todo': 'Not started',
  'state.shelved': 'Waiting',
  'state.ready': 'Ready',
  'state.next': 'Entering next',
  /* The stranded dispatch's one short word, for the slot where only a word fits — the whole
   * remedy sentence stays at `cell.stranded`, where there is room to read it. */
  'state.stranded': 'Stranded',

  /* ── The human gate ───────────────────────────────────────────────────────────────────────── */
  'gate.manual': 'Manual step',
  'gate.checkpoint': 'Checkpoint',

  /* ── Plugin sources ───────────────────────────────────────────────────────────────────────── */
  /* A node's source is the `inserted_by` identity a plugin wrote into the record; these are their
   * neutral readings, worn as quiet tags that borrow no state colour. The four identities are the
   * shipped plugins' own; any other source reads as the one word for an automatic insertion, and a
   * node the plan itself named has no source at all — nothing is drawn for it. */
  'source.review': 'review',
  'source.sw-split': 'split',
  'source.sw-issue-repair': 'issue',
  'source.sw-test-audit': 'audit',
  'source.unknown': 'auto',

  /* ── The four states an issue can sit in ──────────────────────────────────────────────────── */
  'issue.open': 'Open',
  'issue.acknowledged': 'Acknowledged',
  'issue.rejected': 'Rejected',
  'issue.resolved': 'Resolved',

  /* ── The four states a spark can sit in ───────────────────────────────────────────────────── */
  'spark.state.open': 'Unpromoted',
  'spark.state.promoted': 'Promoted',
  'spark.state.done': 'Done',
  'spark.state.dropped': 'Dropped',
  'spark.empty': 'This record holds no sparks yet.',
  'spark.list.aria': 'Spark pool',
  /* The park-one form lives in the pane's own corner disc. The promoted association's tip names
   * where a press goes — the board, the same word the tab itself wears. */
  'spark.launch.pin': 'Park an idea',
  'spark.title.placeholder': 'Park an idea',
  'spark.title.aria': 'Park an idea',
  'spark.note.placeholder': 'Note (optional)',
  'spark.note.aria': 'Note',
  'spark.add': 'Add',
  'spark.detail-level.aria': 'Spark pool detail',
  'spark.scope.open': 'Open',
  'spark.heading': 'Sparks',
  'spark.count.rows': '{count}',
  'spark.search.placeholder': 'Search sparks or notes',
  'spark.locate': 'Locate spark',
  'spark.empty-open': 'No open sparks right now.',
  'spark.empty.show-all': 'All sparks',
  'spark.empty.match': 'No matching sparks',
  'spark.read-more': 'Read full text',
  'spark.detail.title': 'Spark details',
  'spark.target-missing': 'Target unavailable',
  'spark.density.compact': 'Compact layout',
  'spark.density.wide': 'Comfortable layout',
  'spark.action.pending': 'Saving…',
  'spark.action.target-aria': '{action}: {target}',
  'spark.done': 'Done',
  'spark.done.tip': 'Done: this idea was handled outside the pipeline; it is marked done',
  'spark.drop': 'Drop',
  'spark.drop.tip': 'Drop: this spark stops waiting to become work; it is marked dropped',
  'spark.to.tip': 'Open the board focused on {target}',

  /* ── The panel's own display controls ─────────────────────────────────────────────────────── */
  'view.overview': 'Now',
  'view.nodes': 'Pipeline',
  'view.wins': 'Wins',
  'view.notes': 'Instructions',
  'view.issue': 'Issues',
  'view.spark': 'Sparks',
  'view.config': 'Settings',

  /* The tab row itself: the row's name, the menu the folded-away views wait in, and the two moves
   * that put one there or take it back. Each move's name carries the view it acts on — three rows
   * of "Pin" beside three different views say nothing to a reader who reaches the fourth by
   * keyboard. */
  'tabs.row.aria': 'Views',
  'tabs.more': 'More',
  'tabs.more.aria': 'More views',
  'tabs.pin': 'Pin to the tab row',
  'tabs.pin.aria': 'Pin {view} to the tab row',
  'tabs.unpin': 'Fold into More',
  'tabs.unpin.aria': 'Fold {view} into More',

  /* The header's pipeline picker: the trigger names the line the board reads, the list it opens
   * groups the lines the record holds, and the × hands the board back to its base lens. */
  'nav.pipeline.pill.aria': 'Pick the line this page reads',
  'nav.pipeline.pop.aria': 'Pipeline list',
  'nav.pipeline.clear': 'Back to the base lens',
  'nav.pipeline.play': 'In play',
  'nav.pipeline.past': 'Delivered',

  /* ── The settings section ─────────────────────────────────────────────────────────────────── */
  'settings.unavailable': 'DSH does not expose {ns} as a settings namespace yet, so changes here are not saved.',
  'settings.answer.label': 'Terminology level',
  'settings.answer.desc': 'How technical terms are explained in reports (overridable per project).',
  'settings.answer.no-session': 'Not connected to the Superworker service; global settings are unavailable.',
  'settings.preset.label': 'Default working mode',
  'settings.preset.desc': 'New workspaces snapshot these global settings; switching presets affects future workspaces only.',
  'settings.preset.custom': 'Custom',
  'settings.preset.option.code.desc': 'Enables the code engineering kit, per-node review, and worktree isolation',
  'settings.preset.option.general.desc': 'Streamlined for research, writing, and everyday tasks with engineering checks off',
  'settings.preset.option.custom.desc': 'Keep your current custom global settings',
  'settings.preset.confirm.text': 'Switch global defaults to “{preset}”? This overwrites your custom global values (existing projects are unaffected).',
  'settings.preset.confirm.apply': 'Overwrite',
  'settings.core.name': 'Core defaults',
  'settings.core.desc': 'Shared conversation and concurrency defaults across all workspaces',
  'settings.core.badge': 'Always on',
  'settings.model.name': 'Default model & thinking effort',
  'settings.model.desc': 'The model and thinking level this machine’s sessions open with; unset follows each host’s own default',
  'settings.core.worktree.auto': 'Auto by repo (fork with .git, else off)',
  'settings.defaults.review-rounds.desc': 'Machine default for per-node review rounds: no review, a fixed number of rounds, or unlimited until resolved (overridable per project or line).',
  'settings.defaults.review-limit.desc': 'When a capped review still has unresolved items (overridable per project or line).',
  'settings.advanced.group.general': 'General',
  'settings.advanced.group.code': 'Code engineering',
  'settings.advanced.group.interop': 'Cross-host interop',
  'settings.advanced.group.appearance': 'Appearance',
  'settings.mapstyle.name': 'Map style',
  'settings.mapstyle.desc': 'Switch visual effects such as running-card glints and halos.',
  'settings.mapstyle.glow': 'Glow',
  'settings.mapstyle.plain': 'Plain',
  'settings.interop.inbound.name': 'Local cross-host interop',
  'settings.interop.inbound.desc': 'Allow other local Superworker hosts to dispatch and hand off nodes over the loopback door',
  'settings.interop.requireModel.name': 'Require an explicit model from other hosts',
  'settings.interop.requireModel.desc': 'Refuse an open that names no model (model_required) instead of falling back to this host’s default model',
  'settings.roster.title': 'Model routing roster',
  'settings.roster.desc': 'Shared shortlist of preferred models with one-line notes. Read only during routing (/sw-route); ships empty with no built-in assumptions.',
  'settings.roster.policy.label': 'Overall policy (optional)',
  'settings.roster.policy.placeholder': 'One short line for breaking ties across models',
  'settings.roster.entries.label': 'Saved models ({count}/{max})',
  'settings.roster.empty': 'No entries yet. Notes saved here guide routing when planning nodes.',
  'settings.roster.add.label': 'Add or replace entry',
  'settings.roster.hostLabel': 'Host',
  'settings.roster.hostPlaceholder': 'Enter host ID',
  'settings.roster.modelLabel': 'Model',
  'settings.roster.modelPlaceholder': 'Enter model ID',
  'settings.roster.loadingModels': 'Loading models…',
  'settings.roster.customOption': 'Custom…',
  'settings.roster.noteLabel': 'Note',
  'settings.roster.notePlaceholder': 'One line: when to pick this model or cost warning (replaces existing)',
  'settings.roster.save': 'Save',
  'settings.roster.add': 'Add',
  'settings.roster.replace': 'Replace',
  'settings.roster.remove': 'Remove',
  'settings.roster.clear': 'Clear',
  'settings.roster.offline': 'offline',
  'settings.roster.limitReached': 'Entry limit reached ({max}). Remove or replace an existing entry first.',
  'settings.roster.saveFailed': 'Failed to save',
  'settings.cap.label': 'Provides',
  'settings.cap.tab': 'Panel tab',
  'settings.cap.skills': 'Skills',
  'settings.cap.disabled': 'This module is currently off. Enable it to expose these capabilities and apply the settings below.',
  'settings.cap.gated': 'Enable “Code engineering kit” above for this module to take effect.',
  'settings.advanced.footer': 'Changes apply immediately; local records are kept when disabled.',
  'settings.advanced.reset': 'Factory reset',
  'settings.reset.confirm.text': 'Reset all global settings and plugin switches back to factory defaults (Knowledge Work)?',
  'settings.reset.confirm.apply': 'Confirm reset',
  'settings.plugin.review.act.name': 'Auto-insert by default',
  'settings.plugin.review.act.desc': 'Insert an acceptance node when a line drains (overridable per project or line).',
  'settings.plugin.file-split.act.name': 'Auto-split by default',
  'settings.plugin.file-split.act.desc': 'Insert a split node when changed files cross the threshold (overridable per project or line).',
  'settings.plugin.test-audit.act.name': 'Audit test duration by default',
  'settings.plugin.test-audit.act.desc': 'Insert an optimization node when full tests exceed the limit (overridable per project or line).',
  'settings.plugin.code.name': 'Code engineering kit',
  'settings.plugin.code.desc': 'Enable code test verification and wrap-up doc sync; gates the code-engineering plugins below.',
  'settings.plugin.needs-kit': 'requires code kit',
  'settings.plugin.issue.name': 'Issue pool',
  'settings.plugin.issue.desc': 'Collect open issues and keep their weights and states on the issues tab.',
  'settings.plugin.issue.act.name': 'Auto-insert repair node',
  'settings.plugin.issue.act.desc': 'Insert a repair node at node close when the issue pool weight exceeds the limit (overridable per project or line).',
  'settings.plugin.instruction.name': 'Instructions',
  'settings.plugin.instruction.desc': 'Maintain standing rules injected into each session turn.',
  'settings.plugin.spark.name': 'Spark pool',
  'settings.plugin.spark.desc': 'Park ideas outside the graph until promoted into pipeline work.',
  'settings.plugin.review.name': 'Auto acceptance',
  'settings.plugin.review.desc': 'Insert a review node when a line drains before archiving.',
  'settings.plugin.file-split.name': 'File split',
  'settings.plugin.file-split.desc': 'Insert a split node when changed source files exceed the line threshold.',
  'settings.plugin.test-audit.name': 'Test duration audit',
  'settings.plugin.test-audit.desc': 'Insert an optimization node when full test suite duration crosses the limit.',
  /* The mark on an inspection whose shape is still moving: a word of the reader's language, so each
   * table names the state for itself. It says how settled the feature is, never whether it starts
   * installed. */
  'settings.plugin.experimental': 'experimental',
  'settings.plugin.updated': 'updated',
  'settings.token.label': 'Estimated token use',
  'settings.token.level.1': 'Low',
  'settings.token.level.2': 'Low–Med',
  'settings.token.level.3': 'Medium',
  'settings.token.level.4': 'Med–High',
  'settings.token.level.5': 'High',

  /* ── Words shared across the panes ────────────────────────────────────────────────────────── */
  'common.settings': 'Settings',
  'common.close': 'Close',
  'common.cancel': 'Cancel',
  'common.delete': 'Delete',
  'common.archive': 'Archive',
  'common.revive': 'Revive',
  'common.collapse': 'Collapse',
  'common.unset': 'Not set',
  'common.global': 'Global',
  /* The stepped count box's two hands, said to the reader who arrives by ear: each press one whole
   * step on the row's own value. */
  'common.step-up': 'Step up',
  'common.step-down': 'Step down',
  'common.expand-more': 'Show {count} more',
  /* The detail band's count hover, one sentence for every list page: which state, how many. */
  'common.count.tip': '{state} × {count}',
  /* The two starter presets' names, said the same way wherever the choice stands: the settings
   * page's row, the panel's preset line, and the tour's choice step. */
  'common.preset.code': 'Software Engineering',
  'common.preset.general': 'Knowledge Work',

  /* ── The node board: one reading, three drawings ──────────────────────────────────────────── */
  'board.mode.aria': 'How this page draws',
  'board.mode.map': 'Map',
  'board.mode.detail': 'List',
  'board.row.go': 'Go to this session',
  /* The cells no line colors in: a gate over the band, its figure the record's own word for them and
   * a single button that hands classification to an agent consult session. No prose explains the row. */
  'board.unassigned.aria': 'Unassigned cells',
  'board.unassigned.word': ' unassigned',
  'board.unassigned.hand': 'Classify with agent',

  /* ── The map ──────────────────────────────────────────────────────────────────────────────── */
  'map.region.aria': 'The whole drawing',
  /* The zoom control at the field's foot: two hands step the scale, the percent reading itself
   * restores 100%, and the door at the end speaks of the overview or of the focus — whichever one
   * a press leads to. */
  'map.zoom.group.aria': 'Map zoom',
  'map.zoom.out.aria': 'Zoom out',
  'map.zoom.in.aria': 'Zoom in',
  'map.zoom.reset.aria': 'Back to 100%',
  'map.zoom.fit.aria': 'Overview',
  'map.zoom.refocus.aria': 'Back to the focus',
  'map.refresh.aria': 'Read the record again',
  'map.card.aria': 'Session for {node}',
  /* The numbered legend at the field's foot-left while several lines share the page: each line
   * stands on one row with its number, matching the numbers a card carries; work no line owns
   * says "unassigned". */
  'map.cycles.aria': 'Focus a line',
  'map.cycle.unassigned': 'unassigned',
  /* The lens control at the field's top-left corner: the pill names the lens the page stands on
   * (recent / all / a line's own name), and opens into the two base lenses over the list of lines —
   * the live ones first, the delivered ones after, each with its cell count on the right. With a
   * line picked the pill grows an ×, and pressing it stands the page back on the base lens. */
  'map.lens.pill.aria': 'Map lens',
  'map.lens.pop.aria': 'Lens and lines',
  'map.lens.modes.aria': 'Base lens',
  'map.lens.recent': 'Recent',
  'map.lens.all': 'All',
  'map.lens.clear.title': 'Back to the base lens',

  /* ── The achievements drawing ─────────────────────────────────────────────────────────────── */
  /* The drawing that answers what the past delivered: one entry per archived line down a chronicle
   * axis, the latest delivery first. An entry's count carries its unit, its moment is the last of
   * its deliveries, and its duration is the seconds its own steps recorded over those cells — a
   * record that wrote none of them draws none, never a 0.
   *
   * The entry's head carries a second door, "View topology": that line's own drawing on the map. It
   * stands beside the fold as its own control, so asking for the topology never folds the entry on
   * its way out. */
  'milestones.empty': 'This record holds no archived milestone yet.',
  'milestones.list.aria': 'Archived milestones',
  'milestones.nodes.one': ' node',
  'milestones.nodes.other': ' nodes',
  'milestones.topology': 'View topology',
  /* The plate over the chronicle: the project's three totals, each number followed by its unit. The
   * second one counts the cells the deliveries stand for and the third says how many of those cells the
   * time was measured over — one thing, so one word: the third wears the second's noun, and no plate
   * says "cells" in one place and "nodes" in another. The third is worded for what it actually covers:
   * "run in total" only when every cell the plate counts carried a duration, and "measured over N
   * nodes" when only some did — a subset's sum must never wear the whole record's voice, and the count
   * is over the nodes because a line can measure some of its own and not the rest. When none carried
   * one, the reading is not drawn at all. */
  'milestones.plate.achievements.one': ' achievement',
  'milestones.plate.achievements.other': ' achievements',
  'milestones.plate.seconds': ' run in total',
  'milestones.plate.seconds.measured': ' measured over {nodes} nodes',

  /* ── The list ─────────────────────────────────────────────────────────────────────────────── */
  /* The list reads one section per line: the lines still in play on top and open, the delivered
   * lines after in the order the past is read and folded, and the cells no line owns in one
   * trailing section. A folded section's head counts what it still holds, an archived line's head
   * names its last delivery beside it, and the head carries a second press, "View map": that
   * line's own drawing. It stands beside the fold as its own control, so asking for the map never
   * folds the section on its way out. The trailing section says the gate's own word — one fact,
   * one word, wherever it is met. */
  'detail.folded.cells.one': ' cell',
  'detail.folded.cells.other': ' cells',
  'detail.map': 'View map',
  'node.open': 'Open session',
  /* The stranded dispatch: the claim is on disk, the session is gone. The sentence names the two
   * record words the remedy names, and the exact word line, so it can be followed as it is read. */
  'cell.stranded': 'This cell still has its dispatch claim on disk, but its session is gone: ask for `cycle retry {cycle} {node} --drop` to clear the claim, then `dispatch {cycle}` to open this round again.',

  /* ── The instruction ledger ───────────────────────────────────────────────────────────────── */
  /* One card per sentence: the record-one form lives in the pane's own corner disc, and the card's
   * foot carries the state word (counting / out of scope / archived) beside the scope and the day.
   * The band's two segments are the shared lean/full pair the list pages open with. */
  'notes.detail-level.aria': 'Instruction detail',
  'notes.scope.live': 'In force',
  'notes.group.global': 'Whole project',
  'notes.group.cycle.live': 'Current pipeline',
  'notes.group.cycle.archived': 'Archived pipeline',
  'notes.group.cycle.other': 'Pipeline',
  'notes.group.cycle.missing': 'Pipeline unavailable',
  'notes.count.rows': '{count}',
  'notes.search.placeholder': 'Search instructions or scope',
  'notes.locate': 'Locate instruction',
  'notes.empty.show-all': 'All instructions',
  'notes.empty.match': 'No matching instructions',
  'notes.read-more': 'Read full text',
  'notes.detail.title': 'Instruction text',
  'notes.density.compact': 'Compact layout',
  'notes.density.wide': 'Comfortable layout',
  'notes.action.pending': 'Saving…',
  'notes.action.target-aria': '{action}: {target}',
  'notes.launch.pin': 'Record an instruction',
  'notes.scroll.aria': 'User instructions',
  'notes.scope.aria': 'What this sentence governs',
  'notes.text.placeholder': 'Verbatim',
  'notes.text.aria': 'Verbatim',
  'notes.add': 'Add',
  'notes.empty': 'This record holds no instructions yet.',
  'notes.empty-live': 'No instruction is in force right now.',
  'notes.state.live': 'In force',
  'notes.out-of-scope': 'Out of scope',
  'notes.archived-mark': 'Archived',
  'notes.said-at': 'said',
  'notes.said-mark': '{mark} at',
  'notes.archive.tip': 'Archive: this instruction stops counting, and the entry stays where it is',
  'notes.revive.tip': 'Make it count again',
  'notes.delete.tip': 'Delete: this instruction and its text leave the record for good',
  'notes.delete.name': 'Delete this instruction',
  'notes.delete.warning': 'Deleting removes every trace of this instruction from the record.',

  /* ── The issue pool ───────────────────────────────────────────────────────────────────────── */
  'pool.detail-level.aria': 'Issue pool detail',
  'pool.lean': 'Lean',
  'pool.full': 'All',
  'pool.scope.all': 'All',
  'pool.scroll.aria': 'Issue pool',
  'pool.grip.aria': 'Width of the pool and the case',
  'pool.case.aria': 'Case',
  'pool.weight.tip': '{severity} · weight {weight} · {title}',
  'pool.gauge.aria': 'Pool weight and the policy line',
  'pool.meter.weight': 'Pool weight',
  'pool.meter.policy': 'Policy line',
  'pool.meter.exempt': '{count} exempt',
  'pool.meter.tiers.aria': 'Filter by severity',
  'pool.meter.tier.tip': '{severity} · {count} standing · weight {weight}',
  'pool.meter.tier.tip.bare': '{severity} · {count} standing',
  'pool.meter.tier.count': '{count}',
  'pool.meter.aria': 'Pool weight {total}, policy line {line}',
  'pool.meter.settled': 'Settled',
  'pool.meter.total': '{count}',
  'pool.meter.standing-unit': 'standing',
  'pool.policy-line.tip': 'policy line: issue_pool_weight_limit = {value}',
  'pool.severity.tip': '{severity} · weight {weight}',
  'pool.search.placeholder': 'Search issues, modules, or files',
  'pool.search.clear': 'Clear filters',
  'pool.locate': 'Locate selected issue',
  'pool.empty': 'No issues recorded',
  'pool.empty.open': 'No open issues',
  'pool.empty.acknowledged': 'View {count} acknowledged',
  'pool.empty.cleared': 'Issue pool cleared',
  'pool.empty.archive': 'View closed records',
  'pool.empty.match': 'No matching issues',
  'pool.count.rows': '{count}',
  'pool.case.description': 'Symptoms',
  'pool.case.reason': 'Reason',
  'pool.case.suggestion': 'Fix',
  'pool.case.locations': 'Locations',
  'pool.case.plan': 'Plan',
  'pool.case.weight': 'weight {weight}',
  'pool.case.decision.exempt': 'exempt',
  'pool.case.checks': 'checked {count}×',
  'pool.case.back': 'Back to list',
  'pool.row.extra-files': '+{count}',

  /* ── Project settings ─────────────────────────────────────────────────────────────────────── */
  'config.scope.aria': 'Settings scope',
  'config.grip.aria': 'Width of the settings column',
  'config.scope.global': 'Global',
  'config.scope.project': 'Project defaults',
  'config.scope.line': 'One pipeline',
  'config.scope.node': 'One node',
  'config.scope.disabled.no-nodes': 'Superworker is not enabled in this workspace yet',
  'config.scope.disabled.no-lines': 'No pipeline lines in this workspace yet',
  'config.section.common': 'Runtime',
  'config.section.modules': 'Modules',
  'config.section.kit': 'Code engineering kit',
  'config.section.kit.desc': 'Verify and inspect with code rules; collapses engineering items when off',
  'config.section.node-review': 'Review & acceptance',
  'config.section.node-review.desc': 'Per-node internal review before delivery, and auto acceptance on drain',
  'config.section.general': 'General',
  'config.section.general.desc': 'Worktree isolation policy and reporting terminology style',
  'config.section.line.common': 'Pipeline common',
  'config.section.line.modules': 'Override project modules',
  'config.section.line.overridden': '{count} overridden',
  'config.line.overridden-nodes': 'Overridden nodes',
  'config.node.inspector.title': 'Node settings',
  'config.node.inspector.readonly': 'Read-only',
  'config.node.inspector.open': 'Open node settings',
  'config.node.inspector.collapse': 'Collapse node settings',
  'config.node.inspector.running': 'Run platform',
  'config.node.inspector.lastRun': 'Last run',
  'config.node.inspector.owners': 'Owner pipelines',
  'config.node.override.badge': 'Node override',
  'config.node.focus.on': 'Custom only',
  'config.node.focus.off': 'Show all',
  'config.node.focus.hint': 'Show only what this node states on its own; expand a group to reach the rest',
  /* Under the filter a group head's press means two different things; these name the press, not
   * the group, and stand only while the filter does. */
  'config.node.focus.group.open': 'Expand every field in this group',
  'config.node.focus.group.close': 'Fold the inherited fields back',
  'config.node.custom.mark': 'Set on this node',
  'config.node.model.inherit': 'Inherit parent setting',
  'config.action.reset': 'Reset',
  'config.action.inherit': 'Inherit from the project',
  'config.dep.hint': 'requires {knob}',
  'config.preset.differs': 'This project’s settings differ from the global starter preset ({preset}); project settings take precedence.',
  'config.preset.legacy': 'Legacy project without an explicit code setting; default configuration remains active.',
  'config.preset.complete': 'Fill with {preset}',
  'config.preset.custom': 'Global custom',
  'config.unlimited': 'Unlimited',
  'config.count.pass': 'No review',
  'config.count.fixed': 'Fixed rounds',
  'config.count.custom': 'Custom cap',
  'config.option.answer.plain': 'Plain',
  'config.option.answer.technical': 'Technical',
  'config.option.on_review_limit.stop': 'Stop & report',
  'config.option.on_review_limit.continue': 'Log & continue',
  'config.option.test_tier.full': 'Full suite',
  'config.option.test_tier.minimal': 'Core checks',
  'config.option.worktree_mode.off': 'Off',
  'config.option.worktree_mode.fork': 'Isolated fork',
  'config.option.worktree_mode.reuse': 'Reuse worktree',
  'config.option.when_shelved.stop': 'Stop & wait',
  'config.option.when_shelved.continue': 'Shelve & continue',
  'config.option.test_audit_delete.conservative': 'Conservative',
  'config.option.test_audit_delete.strict': 'Strict',
  'config.option.on_offline.skip': 'Skip',
  'config.option.on_offline.fallback': 'Fallback to local',
  'config.option.on_offline.wait': 'Wait',
  'config.threshold.inherit': 'Inherit the project',
  'config.line.pick.aria': 'Choose the pipeline to set',
  'config.line.group.open': 'In play',
  'config.line.group.archived': 'Archived',
  'config.line.state.running': 'running',
  'config.line.state.waiting': 'waiting',
  'config.line.state.paused': 'paused',
  'config.line.state.archived': 'archived',
  'config.line.state.idle': 'idle',
  'config.unregistered-caption': 'No description available; value is validated by the engine',
  /* The code kit's rows: the kit switch leads its block, its two knobs follow, and the per-node
   * review knobs stand in a group of their own — the node's own convergence, never read as the
   * drained-line acceptance. */
  'config.row.code.name': 'Enable code engineering',
  'config.row.code.caption': 'Run this project with the code engineering kit; when off, dependent inspections do not trigger',
  'config.row.test_tier.name': 'Test scope',
  'config.row.test_tier.caption': 'Run the full test suite (full) or only key project checks (minimal)',
  'config.row.doc_sync.name': 'Doc sync',
  'config.row.doc_sync.caption': 'Sync documentation with code changes when a node wraps up',
  'config.row.answer.name': 'Terminology level',
  'config.row.answer.caption': 'Include plain explanations (plain) or use technical terms directly (technical)',
  'config.row.node_review_rounds.name': 'Per-node review rounds',
  'config.row.node_review_rounds.caption': 'How one node reviews inside itself: no review, a fixed number of rounds then the on-limit action, or unlimited until no criticals remain (the acceptance cap is a separate setting)',
  'config.row.on_review_limit.name': 'When review caps out',
  'config.row.on_review_limit.caption': 'When review hits the round cap with unresolved items: stop and report (stop), or record them and wrap up (continue)',
  'config.row.worktree_mode.name': 'Worktree mode',
  'config.row.worktree_mode.caption': 'Whether node tasks run in isolated Git worktrees',
  'config.row.max_agents.name': 'Max concurrent subagents',
  'config.row.max_agents.caption': 'Maximum number of subagents running concurrently in one session',
  'config.row.parallel.name': 'Default pipeline concurrency',
  'config.row.parallel.caption': 'Concurrency a pipeline inherits when it states none of its own',
  'config.row.when_shelved.name': 'Default on undelivered node',
  'config.row.when_shelved.caption': 'Default policy when a node is undelivered; a pipeline inherits this when it states none',
  'config.row.issue_repair.name': 'Auto-repair issues',
  'config.row.issue_repair.caption': 'Insert a repair node when the issue pool exceeds its limit',
  'config.row.issue_pool.name': 'Auto-insert issue repair node',
  'config.row.issue_pool.caption': 'Insert a repair node at node close if the issue pool weight exceeds the limit',
  'config.row.issue_pool_weight_limit.name': 'Issue pool weight limit',
  'config.row.issue_pool_weight_limit.caption': 'Total severity weight threshold before triggering a repair node; clearing falls back to the factory value',
  'config.row.issue_pool_host.name': 'Dispatch host',
  'config.row.issue_pool_host.caption': 'Host for repair nodes; blank follows default',
  'config.row.issue_pool_model.name': 'Model',
  'config.row.issue_pool_model.caption': 'Model for repair nodes on the target host',
  'config.row.issue_pool_on_offline.name': 'When host offline',
  'config.row.issue_pool_on_offline.caption': 'Action when the target host is offline',
  'config.row.test_audit.name': 'Auto-insert test audit node',
  'config.row.test_audit.caption': 'Insert a test-audit node at node close if default single-round verification exceeds the limit',
  'config.row.test_seconds_limit.name': 'Test runtime limit (seconds)',
  'config.row.test_seconds_limit.caption': 'Maximum default single-round verification runtime before triggering a test audit; clearing falls back to the factory value',
  'config.row.test_audit_delete.name': 'Gray-area deletion policy',
  'config.row.test_audit_delete.caption': 'For brittle UI/snapshot or duplicate cases: conservative keeps and reports them; strict deletes them',
  'config.row.test_audit_split.name': 'Allow fast/slow lane splitting',
  'config.row.test_audit_split.caption': 'Whether test-audit may split or demote valid slow tests into a slow lane when deletion and speedup are not enough',
  'config.row.test_audit_host.name': 'Dispatch host',
  'config.row.test_audit_host.caption': 'Host for test-audit nodes; blank follows default',
  'config.row.test_audit_model.name': 'Model',
  'config.row.test_audit_model.caption': 'Model for test-audit nodes on the target host',
  'config.row.test_audit_on_offline.name': 'When host offline',
  'config.row.test_audit_on_offline.caption': 'Action when the target host is offline',
  'config.row.review_auto.name': 'Auto acceptance',
  'config.row.review_auto.caption': 'Insert an acceptance-review node when a pipeline drains, judging the delivered work against the routing intent',
  'config.row.review_auto.host-notice.antigravity': 'Antigravity does not support session fork yet, so cycle-drain auto acceptance is skipped with a warning when enabled. Single-node review rounds are unaffected.',
  'config.row.max_review_rounds.name': 'Auto acceptance round cap',
  'config.row.max_review_rounds.caption': 'Maximum auto acceptance rounds; the last round judges only and inserts no nodes; pick the unlimited word for no ceiling (separate from per-node review rounds)',
  'config.row.file_split.name': 'Auto-split large files',
  'config.row.file_split.caption': 'Insert a split node at node close when a file the node changed crosses the line threshold',
  'config.row.split_line_threshold.name': 'File line threshold',
  'config.row.split_line_threshold.caption': 'A changed source file must reach this line count before a split evaluation is inserted',
  'config.row.split_host.name': 'Dispatch host',
  'config.row.split_host.caption': 'Host for split nodes; blank follows default',
  'config.row.split_model.name': 'Model',
  'config.row.split_model.caption': 'Model for split nodes on the target host',
  'config.row.split_on_offline.name': 'When host offline',
  'config.row.split_on_offline.caption': 'Action when the target host is offline',
  'config.row.model.name': 'Local model',
  'config.row.model.caption': 'Model this project’s pipelines run on the local DSH; applies to this host only, leaving other harnesses independent',
  'config.row.model.caption.antigravity': 'Model this project’s pipelines run on the local Antigravity; applies to this host only, leaving other harnesses independent',
  'config.row.model.caption.codex': 'Model this project’s pipelines run on the local Codex; applies to this host only, leaving other harnesses independent',
  'config.row.host.name': 'Dispatch host',
  'config.row.host.caption': 'Default execution harness for this project (such as dsh or antigravity); leave blank to use the driving host. This one follows the machine and is never written into the project file',
  /* The line category's rows: the engine's own line-layer knobs, then the kit's, the per-node
   * review's and the plugin knobs a line may carry — the knobs keep the names the project rows use,
   * and speak these captions under the picker. */
  'config.line.row.when_shelved.name': 'On undelivered node',
  'config.line.row.when_shelved.caption': 'Policy when a node is undelivered on this pipeline; leave blank to inherit project setting',
  'config.line.row.parallel.name': 'Pipeline concurrency',
  'config.line.row.parallel.caption': 'Maximum number of nodes and sessions this pipeline runs concurrently; leave blank to inherit the project or global setting',
  'config.line.row.worktree_mode.name': 'Worktree mode',
  'config.line.row.worktree_mode.caption': 'Whether this pipeline runs nodes in isolated Git worktrees; leave blank to inherit the project or global setting',
  'config.line.row.model.name': 'Local model',
  'config.line.row.model.caption': 'Model this pipeline’s sessions run on the local DSH; leave blank to inherit the project setting',
  'config.line.row.model.caption.antigravity': 'Model this pipeline’s sessions run on the local Antigravity; leave blank to inherit the project setting',
  'config.line.row.model.caption.codex': 'Model this pipeline’s sessions run on the local Codex; leave blank to inherit the project setting',
  'config.line.row.host.name': 'Pipeline host',
  'config.line.row.host.caption': 'Execution harness for this pipeline (such as dsh or antigravity); leave blank to use the driving host',
  'config.model.inherit': 'Inherit the project setting',
  'config.model.host-default': 'Use DSH’s own default model',
  'config.model.host-default.antigravity': 'Use Antigravity’s own default model',
  'config.model.host-default.codex': 'Use Codex’s own default model',
  /* The model + thinking-effort picker: the floating layer's two standing rows, its drill views,
   * and the effort row's own three states — the two states a model with no levels and no model at
   * all say in words, never by hiding the row. */
  'config.model.menu.aria': 'Choose the model and thinking effort',
  'config.model.menu.model': 'Model',
  'config.model.menu.effort': 'Thinking effort',
  'config.model.menu.back': 'Back',
  'config.model.menu.search': 'Search models',
  'config.model.menu.search.clear': 'Clear the search',
  'config.model.menu.empty': 'No matching models',
  'config.model.follow-host': 'Follow the host’s own default',
  'config.effort.model-default': 'Model default',
  'config.effort.unsupported': 'Not supported',
  'config.effort.follow-default': 'Follows the default',
  'config.effort.word.low': 'Low',
  'config.effort.word.medium': 'Medium',
  'config.effort.word.high': 'High',
  'config.effort.word.xhigh': 'XHigh',
  'config.effort.word.minimal': 'Minimal',
  'config.line.row.code.caption': 'Whether this pipeline carries the code engineering kit; overrides project setting',
  'config.line.row.test_tier.caption': 'This pipeline’s verification scope; leave blank to inherit project setting',
  'config.line.row.doc_sync.caption': 'Whether a node’s wrap-up syncs docs on this pipeline; leave blank to inherit project setting',
  'config.line.row.node_review_rounds.caption': 'How one node reviews inside itself on this pipeline; inherit the project setting by default',
  'config.line.row.on_review_limit.caption': 'What a capped review does on this pipeline; leave blank to inherit project setting',
  'config.line.row.issue_pool.caption': 'Whether to check issue pool weight at node close on this pipeline; overrides project setting',
  'config.line.row.issue_pool_weight_limit.caption': 'Pipeline-specific issue pool weight threshold; leave blank to inherit project setting',
  'config.line.row.issue_pool_host.caption': 'Dispatch host for repair nodes on this pipeline; blank inherits project',
  'config.line.row.issue_pool_model.caption': 'Model for repair nodes on the target host; blank inherits project',
  'config.line.row.issue_pool_on_offline.caption': 'Offline action for repair nodes on this pipeline; blank inherits project',
  'config.line.row.test_audit.caption': 'Whether to check test runtime at node close on this pipeline; overrides project setting',
  'config.line.row.test_seconds_limit.caption': 'Pipeline-specific test runtime threshold (seconds); leave blank to inherit project setting',
  'config.line.row.test_audit_delete.caption': 'Pipeline-specific gray-area deletion policy; leave blank to inherit project setting',
  'config.line.row.test_audit_split.caption': 'Whether this pipeline allows fast/slow lane splitting; leave blank to inherit project setting',
  'config.line.row.test_audit_host.caption': 'Dispatch host for test-audit nodes on this pipeline; blank inherits project',
  'config.line.row.test_audit_model.caption': 'Model for test-audit nodes on the target host; blank inherits project',
  'config.line.row.test_audit_on_offline.caption': 'Offline action for test-audit nodes on this pipeline; blank inherits project',
  'config.line.row.review_auto.caption': 'Whether to run auto acceptance when this pipeline drains; overrides project setting',
  'config.line.row.max_review_rounds.caption': 'Pipeline-specific cap on auto acceptance rounds; inherit the project setting by default',
  'config.line.row.file_split.caption': 'Whether to check for large files and insert split nodes at node close on this pipeline; overrides project setting',
  'config.line.row.split_line_threshold.caption': 'Pipeline-specific file line threshold; leave blank to inherit project setting',
  'config.line.row.split_host.caption': 'Dispatch host for split nodes on this pipeline; blank inherits project',
  'config.line.row.split_model.caption': 'Model for split nodes on the target host; blank inherits project',
  'config.line.row.split_on_offline.caption': 'Offline action for split nodes on this pipeline; blank inherits project',
  /* The node panel's rows: a write lands on this node alone, and an empty control follows the
   * chain below it (the line, then the project). These sentences say that, so a node panel never
   * borrows the line's copy. */
  'config.node.row.model.caption': 'Model this node\u2019s sessions run on the local DSH; leave blank to inherit the parent setting',
  'config.node.row.model.caption.antigravity': 'Model this node\u2019s sessions run on the local Antigravity; leave blank to inherit the parent setting',
  'config.node.row.model.caption.codex': 'Model this node\u2019s sessions run on the local Codex; leave blank to inherit the parent setting',
  'config.node.row.host.caption': 'Execution harness for this node (such as dsh or antigravity); leave blank to use the driving host',
  'config.node.row.host.todo': 'Planned dispatch',
  'config.node.row.host.next': 'Next dispatch',
  'config.node.row.host.done': 'Dispatch settings',
  'config.node.row.parallel.name': 'Concurrency',
  'config.node.row.parallel.caption': 'Sessions this node holds at once; leave blank to inherit the parent setting',
  'config.node.row.when_shelved.caption': 'Policy when this node comes back undelivered; leave blank to inherit the parent setting',
  'config.node.row.code.caption': 'Whether this node carries the code engineering kit; overrides the parent setting',
  'config.node.row.test_tier.caption': 'This node\u2019s verification scope; leave blank to inherit the parent setting',
  'config.node.row.doc_sync.caption': 'Whether this node\u2019s wrap-up syncs docs; leave blank to inherit the parent setting',
  'config.node.row.node_review_rounds.caption': 'How this node reviews inside itself before delivery; inherits the parent setting by default',
  'config.node.row.on_review_limit.caption': 'What a capped review does on this node; leave blank to inherit the parent setting',
  'config.node.row.issue_pool.caption': 'Whether to check issue pool weight at this node\u2019s close; overrides the parent setting',
  'config.node.row.issue_pool_weight_limit.caption': 'Node-specific issue pool weight threshold; leave blank to inherit the parent setting',
  'config.node.row.issue_pool_host.caption': 'Dispatch host for repair nodes inserted from this node; blank inherits the parent',
  'config.node.row.issue_pool_model.caption': 'Model for repair nodes on the target host; blank inherits the parent',
  'config.node.row.issue_pool_on_offline.caption': 'Offline action when this node\u2019s routed host is offline; blank inherits the parent',
  'config.node.row.test_audit.caption': 'Whether to check test runtime at this node\u2019s close; overrides the parent setting',
  'config.node.row.test_seconds_limit.caption': 'Node-specific test runtime threshold (seconds); leave blank to inherit the parent setting',
  'config.node.row.test_audit_delete.caption': 'Node-specific gray-area deletion policy; leave blank to inherit the parent setting',
  'config.node.row.test_audit_split.caption': 'Whether this node allows fast/slow lane splitting; leave blank to inherit the parent setting',
  'config.node.row.test_audit_host.caption': 'Dispatch host for test-audit nodes inserted from this node; blank inherits the parent',
  'config.node.row.test_audit_model.caption': 'Model for test-audit nodes on the target host; blank inherits the parent',
  'config.node.row.test_audit_on_offline.caption': 'Offline action when this node\u2019s routed host is offline; blank inherits the parent',
  'config.node.row.review_auto.caption': 'Whether this node declares auto acceptance on (an acceptance-review node when a pipeline drains); overrides the parent setting',
  'config.node.row.max_review_rounds.caption': 'Node-specific cap on auto acceptance rounds; inherits the parent setting by default',
  'config.node.row.file_split.caption': 'Whether to check for large files and insert split nodes at this node\u2019s close; overrides the parent setting',
  'config.node.row.split_line_threshold.caption': 'Node-specific file line threshold; leave blank to inherit the parent setting',
  'config.node.row.split_host.caption': 'Dispatch host for split nodes inserted from this node; blank inherits the parent',
  'config.node.row.split_model.caption': 'Model for split nodes on the target host; blank inherits the parent',
  'config.node.row.split_on_offline.caption': 'Offline action when this node\u2019s routed host is offline; blank inherits the parent',
  'config.plugin-event.skipped': 'skipped',
  'config.plugin-event.fallback': 'fallback',
  'config.plugin-event.dismiss': 'Dismiss notice',

  /* ── What a node is waiting on ────────────────────────────────────────────────────────────── */
  /* The head is empty in English: the number leads, so nothing stands before it. */
  'deps.owed.head': '',
  'deps.owed.tail': ' prerequisites owed',

  /* ── The reading marks shared by the panes ────────────────────────────────────────────────── */
  'marks.running.elapsed': 'Running · {elapsed}',

  /* ── How a moment reads ───────────────────────────────────────────────────────────────────── */
  'date.today': 'Today',
  'date.yesterday': 'Yesterday',
  'date.before-yesterday': 'Two days ago',
  'date.month-day': '{month}/{day}',

  /* ── How a span reads ────────────────────────────────────────────────────────────────────── */
  /* The number leads in English, its unit right behind it, and no verb stands in front of either:
   * the window already said what the number is about. */
  'span.hours-minutes': '{hours}h {minutes}m',
  'span.hours': '{hours}h',
  'span.minutes-seconds': '{minutes}m {seconds}s',
  'span.minutes': '{minutes}m',
  'span.seconds': '{seconds}s',

  /* ── How long ago reads ──────────────────────────────────────────────────── */
  /* The age is said the way English points backwards — the number and its unit, then "ago" — and
   * under a minute there is no number, only "just now". The transition verb leads and the age
   * phrase trails it: added, started, delivered, shelved. */
  'age.now': 'just now',
  'age.minutes.one': '{count} minute ago',
  'age.minutes.other': '{count} minutes ago',
  'age.hours.one': '{count} hour ago',
  'age.hours.other': '{count} hours ago',
  'age.days.one': '{count} day ago',
  'age.days.other': '{count} days ago',
  'age.months.one': '{count} month ago',
  'age.months.other': '{count} months ago',
  'age.years.one': '{count} year ago',
  'age.years.other': '{count} years ago',
  'stamp.added': 'added {when}',
  'stamp.started': 'started {when}',
  'stamp.delivered': 'delivered {when}',
  'stamp.shelved': 'shelved {when}',

  /* ── The overview ─────────────────────────────────────────────────────────────────────────── */
  /* The stage's empty state: what the record says when no window can be drawn. Three situations,
   * three sentences — a record with no node, one that names no session yet, and one whose sessions
   * are none of them drawable now — because they are different things to know. The stage says which
   * one it is and nothing more: the move is the standing corner's doors, which need no sentence. */
  'overview.empty.no-nodes': 'This workspace has no nodes yet.',
  'overview.empty.has-records': 'Existing issues, instructions, or sparks remain in their tabs.',
  'overview.empty.view-pipeline': 'View pipeline',
  'overview.empty.no-session': 'No node has run in this workspace yet.',
  'overview.empty.no-window': 'No running session can be recognised right now.',
  'overview.empty.no-window-running': 'This host can’t currently display sessions for the running nodes ({count}).',
  /* The frameless cockpit the 当前页 fronts while nothing is being worked. The welcome names the
   * one initialization move and where the record will live; the ready stage says what launching
   * the fronted line actually does (the plan sentence's pieces ride one sentence key, so the join
   * and the full stop are this language's own); the turned-over stage says the work is done and
   * offers the way into a new plan. Each stage keeps one quiet jump back to what finished last. */
  'overview.idle.welcome.title': 'Welcome to Superworker!',
  'overview.idle.welcome.body': 'Initialize the workshop, and planning and hands-off progress can start.',
  'overview.idle.welcome.cta': 'Initialize the workshop',
  'overview.idle.welcome.hint': 'A .superworker/ record will be created in the current directory',
  'overview.idle.opening': 'Opening session…',
  'overview.idle.ready.title': '“{title}” is ready!',
  'overview.idle.ready.cta': 'Start it',
  'overview.idle.ready.busy': 'Dispatching…',
  'overview.idle.plan.single': 'one node in total — starting it gets going right away',
  'overview.idle.plan.said': '{wave}, {total}, {gate}.',
  'overview.idle.plan.wave': 'the first wave opens {count} tasks at once',
  'overview.idle.plan.solo': 'it will start with the first task',
  'overview.idle.plan.total': '{count} nodes in all',
  'overview.idle.plan.gates': '{count} checkpoints will wait for your word along the way',
  'overview.idle.plan.auto': 'it runs on its own and will let you know when it is done',
  'overview.idle.switch': 'Switch plan',
  'overview.idle.done.title': 'Every node is done!',
  'overview.idle.done.body': 'Plan a new goal with Superworker whenever you like, or start something new.',
  'overview.idle.done.cta': 'Plan something new',
  'overview.idle.done.wins': 'See achievements',
  'overview.lastdone.label': 'Last finished:',
  'overview.lastdone.aria': 'Open the last finished session',
  /* The completion celebration: the headline and the warm sentence under it, and its two moves —
   * 知道了 files the completion as read (and clears the host's unread dot when it can); 查看结果
   * files it and opens the finished line's result, falling back to the node page when this machine
   * no longer holds the session. */
  'overview.finish.title': '“{title}” is done!',
  'overview.finish.body': '{elapsed} to see {count} nodes through cleanly — well done.',
  'overview.finish.body.no-elapsed': '{count} nodes seen through cleanly — well done.',
  'overview.finish.body.only-elapsed': '{elapsed} on the clock — well done.',
  'overview.finish.body.bare': 'Seen through cleanly — well done.',
  'overview.finish.ack': 'Got it',
  'overview.finish.view': 'See the result',
  'overview.finish.fallback': 'Session is not on this machine; opened the pipeline map instead.',
  /* The folded drawer on the 当前页's right edge: every line waiting to be launched but not
   * fronted by the stage, each with its explicit start press, and the graph door at the foot —
   * behind a handle whose one label names both directions, `aria-expanded` carrying which way the
   * fold stands. */
  'overview.launch.drawer': 'Plans waiting to start',
  'overview.launch.handle': 'Expand or collapse the launch drawer',
  'overview.launch.start': 'Start',
  'overview.launch.pick': 'Make this plan the featured one',
  'overview.launch.route': 'Open a graph session',
  /* The one word the floating retry says, beside the glyph: the pane's own comment defers the word
   * to the caller, and the caller is this panel. */
  'overview.retry': 'Retry',
  /* A window's own readings line and its rows' verbs. The two person-waiting modes reuse the gate
   * words, so only the third mode needs a word of its own here. */
  'overview.weight.light': 'light',
  'overview.weight.standard': 'standard',
  'overview.mode.auto': 'auto',
  /* The feed's own row words. `input` names the prompt the conversation was handed — the one row that
   * is not the conversation's, drawn so the reply has something above it to reply to. It is a noun of
   * the same shape as `think` and `output`, never a verb of the reader's: the line says what it is. */
  'overview.row.input': 'input',
  'overview.row.think': 'thinks',
  'overview.row.read': 'reads',
  'overview.row.write': 'writes',
  'overview.row.run': 'runs',
  'overview.row.output': 'says',
  'overview.row.dispatch': 'dispatches',
  'overview.row.fail': 'fails',
  'overview.row.tool': 'calls',
  /* The one short word a broken window's line says: why this step stands as a break, in the fewest
   * syllables the reader can still tell apart. The turn's own reason is carried verbatim off DSH's
   * `turn/end` where there is one. `before` is the word for the break the log cannot name — the turn
   * closed by itself (`completed` says the model stopped talking, never that the work landed) with no
   * ticket handed in behind it, so the line says what actually happened instead of repeating a word
   * that would read as success. `other` is also the word for an ending the log does not carry. */
  'overview.fault.before': 'ended early',
  'overview.fault.child': 'subagent interrupted',
  'overview.fault.user': 'aborted by user',
  'overview.fault.disposed': 'disposed',
  'overview.fault.interrupted': 'interrupted',
  'overview.fault.error': 'error',
  'overview.fault.other': 'no word',
  /* The name a window whose title the record does not name is announced by: what pressing it does. */
  'overview.window.aria': 'Open this conversation',
  /* The stage's two drawings, on the pane's own corner control: every row the feed holds, or one line
   * per step. `draw` rather than `mode`, because `overview.mode.*` above is the node's own mode, and
   * one word must not come to mean two things. */
  'overview.draw.aria': 'How this step is drawn',
  'overview.draw.full': 'Full',
  'overview.draw.brief': 'Brief',
  /* The child pager: how many child conversations the column draws at once, the two steps, and the
   * range the reader is looking at. */
  'overview.child.prev': 'Previous',
  'overview.child.next': 'Next',
  'overview.child.range': 'Subagents {from}–{to} / {total}',
  /* A step said in one line. Every word below is DSH's own — `message.stepProcess.*` in `ui-chat`'s
   * locale table — quoted as it stands, so a collapsed step in the harness's conversation and a step
   * on this stage say the same thing. `done` is what a finished step did; `run` is what the step being
   * worked is on. The one deviation is `done.subagents`: this panel calls a dispatch the word at
   * `overview.row.dispatch` (its zh copy), and its full feed has said so since the row existed, so
   * the step says it too.
   *
   * The four pieces under them are DSH's join and not words of this panel's: `joinTwo` binds two
   * categories, `shared` is the prefix two labels elide when both open with it — English has none, so
   * both labels stand whole — `comma` joins three, and `more` closes a title that had more than
   * three. Every label but the first is continued in lower case, which is what lets the join read as
   * one sentence. */
  'brief.done.thinking': 'Analysis completed',
  'brief.done.read': 'Read files',
  'brief.done.readImage': 'Read images',
  'brief.done.search': 'Searched code',
  'brief.done.write': 'Wrote files',
  'brief.done.edit': 'Edited files',
  'brief.done.commands': 'Ran commands',
  'brief.done.code': 'Ran code',
  'brief.done.webSearch': 'Searched the web',
  'brief.done.webFetch': 'Visited web pages',
  'brief.done.subagents': 'Dispatched subagents',
  'brief.done.plan': 'Updated the plan',
  'brief.done.questions': 'Asked questions',
  'brief.done.tools': 'Called tools',
  'brief.run.thinking': 'Analyzing the request',
  'brief.run.read': 'Reading files',
  'brief.run.readImage': 'Reading images',
  'brief.run.search': 'Searching code',
  'brief.run.write': 'Writing files',
  'brief.run.edit': 'Editing files',
  'brief.run.commands': 'Running commands',
  'brief.run.code': 'Running code',
  'brief.run.webSearch': 'Searching the web',
  'brief.run.webFetch': 'Visiting web pages',
  'brief.run.subagents': 'Dispatching subagents',
  'brief.run.plan': 'Updating the plan',
  'brief.run.questions': 'Waiting for your action',
  'brief.run.tools': 'Calling tools',
  'brief.step.joinTwo': '{first} and {second}',
  'brief.step.shared': '',
  'brief.step.comma': ', ',
  'brief.step.more': '{title}, etc.',

  /* ── When an operation is refused ─────────────────────────────────────────────────────────── */
  /* The tool's own reason and the transport's own message are carried out verbatim: no lookup table
   * here owns another program's words. */
  'failure.arg-not-allowed': 'This argument cannot address a record: {detail}',
  'failure.root-not-string': 'The workspace root this call handed over is not a name: {detail}',
  'failure.tool-refused': '{detail}',
  'failure.scope-unknown': 'Unrecognized scope: {detail}',
  'failure.empty-text': 'Nothing to record: write the sentence first.',
  'failure.no-session-service': 'This host exposes no {detail} service, so no session can be opened.',
  'failure.prompt-missing': 'The dispatch prompt for this cell is not in the record ({detail}): dispatch first, then open a session.',
  'failure.open-failed': 'The session did not open: {detail}',
  'failure.dispatch-refused': 'The dispatch did not complete: {detail}',
  'failure.host-workspace-unregistered': 'The target host has not opened this workspace yet — open the folder once in that app first: {detail}',
  'failure.host-offline': 'The target host is offline or unreachable — launch it before dispatching: {detail}',
  'failure.host-auth-failed': 'Target host authentication failed — restart the host app or refresh its control-plane token: {detail}',
  'failure.host-approval-required': 'The target host requires manual command approval — switch its execution policy to unattended and retry: {detail}',
  'failure.no-operation': 'This channel has no {detail} operation.',
  'failure.not-connected': 'This deployment is not connected to the Superworker record service, so records cannot be read.',
  'failure.no-write-channel': 'This deployment has no usable write channel.',
  'failure.unparsable-answer': 'The host returned data that cannot be parsed.',
  'failure.transport-failed': '{detail}',
  'failure.config-unreadable': 'This workspace’s project settings cannot be read.',
  'failure.config-write-failed': 'That write did not take effect.',
  'failure.settings-refused': 'Not saved: the settings service did not accept this change.',
  'failure.settings-unwritable': 'Display preferences were not saved: no settings service is connected, so this change lives only on this screen.',
  'failure.unstated': 'The operation did not succeed and said nothing about why.',
  'relay.fault.host-offline': 'Host offline',
  'relay.fault.host-auth-failed': 'Auth failed',
  'relay.fault.host-workspace-unregistered': 'Unregistered',
  'relay.fault.host-approval-required': 'Approval needed',
  'relay.fault.recovery-spent': 'Retries spent',
  'relay.fault.dispatch-refused': 'Relay failed',
  'relay.fault.title': '{label} ({count}x) · {detail}',
  'relay.fault.title.bare': '{label} ({count}x)',

  /* ── First-run Quick Start tour ───────────────────────────────────────────────────────────── */
  /* The six screens' words, in the order the card walks them. The two-line bodies are two keys
   * each: the break is layout, not phrasing, so it does not belong inside a translated string. */
  'guide.door': 'Quick start',
  'tour.s1.title': 'Welcome to Superworker! 🎉',
  'tour.s1.body1': 'Hand your idea to Superworker — it settles the details with you first, splits tasks across child sessions in parallel, and pauses only at key decisions.',
  'tour.s1.body2': 'Take a quick minute to see how the core flow works.',
  /* The choice step: the two presets' names come from the shared words (`common.preset.*`), so this
   * screen only owns its title, its sentence, the muted settings hint, and the two cards' bullets. */
  'tour.preset.title': 'Pick your usual work mode! ✨',
  'tour.preset.body': 'Superworker will set up matching defaults so you can jump right in.',
  'tour.preset.hint': '* You can adjust this anytime in Superworker settings',
  'tour.preset.group.aria': 'Default work mode',
  'tour.preset.general.b1': 'For research, writing, and everyday tasks',
  'tour.preset.general.b2': 'Streamlined flow that runs straight through',
  'tour.preset.general.b3': 'Code plugins and auto-repair checks off by default',
  'tour.preset.code.b1': 'For software development and engineering projects',
  'tour.preset.code.b2': 'Per-node review and worktree isolation on by default',
  'tour.preset.code.b3': 'Code engineering kit and issue pool on by default',
  'tour.preset.custom.b1': 'Keep your existing global configuration intact',
  'tour.preset.custom.b2': 'Best if you already tailored your own setup',
  'tour.preset.custom.b3': 'Fine-tune individual knobs in Superworker settings',
  'tour.s2.title': 'Start from the + in the corner',
  'tour.s2.lead': 'Open + to reach the two skills that matter:',
  'tour.s2.route': 'turns your idea into a plan;',
  'tour.s2.conduct': 'turns that plan into reality.',
  'tour.s3.title': '“Now”: your ringside seat',
  'tour.s3.body': 'Watch progress from here at any time — which step is running, and what each session is thinking, all live. You stay out of it until something turns amber.',
  'tour.s4.title': '“Board”: the whole route',
  'tour.s4.body': 'Every step the project has walked, at a glance: what is done, what is running, what is next. Switch to ',
  'tour.s4.name': 'Achievements',
  'tour.s4.tail': ' to look back at what has already shipped.',
  'tour.s5.title': 'Ready? 🚀',
  'tour.s5.body1': 'Ask the AI about anything else built in.',
  'tour.s5.body2': 'Give it your idea now and get started!',
  'tour.s5.hint.lead': '* Click',
  'tour.s5.hint.tail': 'up in the corner anytime to replay this tour',
  'tour.prev': 'Previous step',
  'tour.next': 'Next step',
  'tour.pager': 'Step {index} of {total}',
  'tour.skip': 'Skip',
  'tour.skip.last': 'Later',
  'tour.start.lead': 'Start with ',
  'tour.start.after': '',

  /* ── The Quick Start tour's stage ─────────────────────────────────────────────────────────── */
  /* The answer is one sentence split around two bold labels, so the continuations carry their own
   * spaces — a leading one after a label, a trailing one before the next. Words the panel already
   * speaks elsewhere are asked for under those keys. */
  'tour.stage.welcome.node1.label': 'Say what you want',
  'tour.stage.welcome.node1.sub': 'One line is enough',
  'tour.stage.welcome.node2.label': 'Plans & keeps moving',
  'tour.stage.welcome.node2.sub': 'No chasing needed',
  'tour.stage.welcome.node3.label': 'You make key calls',
  'tour.stage.welcome.node3.sub': 'Calm and confident',
  'tour.stage.plus.hint': 'Click here →',
  'tour.stage.plus.toast': 'New session opened',
  'tour.stage.current.agent': 'Main agent',
  'tour.stage.current.think': 'Think',
  'tour.stage.current.thinkText': 'Split the Dark mode node',
  'tour.stage.current.read': 'Read',
  'tour.stage.current.write': 'Write',
  'tour.stage.current.dispatch': 'Dispatch',
  'tour.stage.current.dispatchText': 'Two subagents in parallel',
  'tour.stage.current.subagent': 'Subagent',
  'tour.stage.current.palette': 'Palette',
  'tour.stage.current.running': 'Running',
  'tour.stage.current.review': 'Review',
  'tour.stage.current.waiting': 'Waiting for you',
  'tour.stage.overview.map': 'Map',
  'tour.stage.overview.achievements': 'Achievements',
  'tour.stage.overview.details': 'List',
  'tour.stage.overview.running': 'Running',
  'tour.stage.overview.pending': 'To confirm',
  'tour.stage.overview.done': 'Done',
  'tour.stage.overview.node.scope': 'Scope',
  'tour.stage.overview.node.design': 'Design',
  'tour.stage.overview.node.toggle': 'Toggle',
  'tour.stage.overview.node.review': 'Review',
  'tour.stage.overview.node.release': 'Release',
  'tour.stage.overview.ago.now': 'Just now',
  'tour.stage.overview.ago.hour1': '1 hour ago',
  'tour.stage.overview.ago.hour2': '2 hours ago',
  'tour.stage.go.title': 'New session',
  'tour.stage.go.question': 'What are the Sparks and Instructions pages for?',
  'tour.stage.go.answer.command': 'Instructions',
  'tour.stage.go.answer.commandText': ' hold the standing rules you leave for it: write them once, and it remembers every turn; ',
  'tour.stage.go.answer.idea': 'Sparks',
  'tour.stage.go.answer.ideaText': ' is where you jot down ideas: pick one and it turns into a plan node in a click.',
  'tour.stage.go.placeholder': 'Say what you have in mind…',
  'tour.stage.go.idea': 'Add a dark mode to my blog',

  /* ── Usage notice (standalone modal + tour step) ──────────────────────────────────────────── */
  'notice.door': 'Usage notice',
  'notice.title': 'Usage Notice',
  'notice.body': 'Superworker runs tasks autonomously in child sessions. Before starting, review the requirements and limits for this host.',
  'notice.ok': 'Got it',
  'notice.host.dsh': 'DeepSeek Harness',
  'notice.host.antigravity': 'Antigravity',
  'notice.dsh.i1.title': 'Enable full permissions',
  'notice.dsh.i1.desc': 'Enable full permissions in DeepSeek Harness settings so child sessions are not interrupted by approval prompts.',
  'notice.dsh.i2.title': 'Keep the app open',
  'notice.dsh.i2.desc': 'Background auto-advance is driven by the host panel. Keep DeepSeek Harness open while a pipeline is running.',
  'notice.ag.i1.title': 'Enable unattended policy (Turbo)',
  'notice.ag.i1.desc': 'Set the terminal execution policy to unattended so child sessions are not blocked by confirmation dialogs.',
  'notice.ag.i2.title': 'Open new workspaces in the app first',
  'notice.ag.i2.desc': 'Antigravity cannot register a new workspace directory via API. Open the folder once in the app before first use or cross-host dispatch.',
  'notice.ag.i3.title': 'Keep the app open',
  'notice.ag.i3.desc': 'Auto-advance and cross-host dispatch require the local app to stay online. Keep Antigravity open while running.',
  'notice.host.codex': 'Codex',
  'notice.codex.launch.title': 'Start Codex with SuperWorker Desktop',
  'notice.codex.launch.desc': 'Shared mode accepts tasks automatically. To let Codex read other chats, quit and use the original shortcut.',
  'notice.codex.workspace.title': 'Check the workspace selected at the top',
  'notice.codex.workspace.desc': 'Project settings, instructions and sparks go here. On the first task, Codex may ask if you trust the folder.',
  'notice.codex.permissions.title': 'Review permissions for new chats',
  'notice.codex.permissions.desc': 'Chats inherit Codex permissions. Only allow full access for file edits and commands in trusted projects.',
  'tour.notice.title': 'Before You Start',
  'tour.notice.hint.lead': '* Click',
  'tour.notice.hint.tail': 'at top right anytime to reopen',

  /* ── Quota usage heads-up (tour step 4) ───────────────────────────────────────────────────── */
  'tour.quota.stage.title': 'Automated runs use more quota',
  'tour.quota.stage.sub': 'Superworker prioritizes automation and reliable delivery, best suited for ample quota.',
  'tour.quota.title': 'Tips for managing quota usage',
  'tour.quota.b1': 'Pick models per node: keep planning on stronger models and routine execution on lighter ones.',
  'tour.quota.b2': 'Enable only the plugins you need in Superworker settings to reduce usage.',
  'tour.quota.b3': 'Use cross-host interop to split work across platforms based on model strength and available quota.',

  /* ── Plugin update indicator (DSH host only) ──────────────────────────────────────────────── */
  'update.pill.aria': 'Plugin update available: {version}',
  'update.available.title': 'Update available',
  'update.available.desc': 'Compatible with the running DSH host. Open the Plugins detail page to update and hot-reload.',
  'update.available.prerelease': 'This is a prerelease: after opening the page, check "Show prereleases" at the bottom right of Versions to click Update.',
  'update.incompatible.title': 'Newer version (incompatible with host)',
  'update.incompatible.desc': 'Requires {req} (running {runtime}), so it cannot be installed on this host yet.',
  'update.incompatible.descSimple': 'This version is incompatible with the running DSH host and cannot be installed yet.',
  'update.dismiss': 'Ignore this version',
  'update.openPlugins': 'Update in Plugins',
  'update.openDetails': 'View in Plugins',
  'settings.updates.title': 'Plugin update notices',
  'settings.updates.enabled': 'Check for updates',
  'settings.updates.enabledDesc': 'Only checks registry-installed bundles; local .tgz and link: installs stay silent.',
  'settings.updates.channel': 'Update channel',
  'settings.updates.channelDesc': 'Follows the installed version’s stability tier by default.',
  'settings.updates.channel.follow': 'Follow installed version (recommended)',
  'settings.updates.channel.stable': 'Stable only',
  'settings.updates.channel.rc': 'RC and stable',
  'settings.updates.channel.alpha': 'Include Alpha',
}

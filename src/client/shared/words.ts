/**
 * The panel's vocabulary: the one place where a fact read out of the records becomes a word a
 * reader sees.
 *
 * The split this file exists to hold: the model layer says *what* a reading is (a node is `shelved`,
 * a gate's kind is `checkpoint`, three prerequisites are owed, a moment was two days ago), and this
 * layer says *how it reads*. Nothing here computes a reading, and nothing in the model spells a
 * sentence — which is what lets a second language be added without touching the model at all.
 *
 * Every function takes its translator as its first argument rather than reaching for one. That is
 * deliberate: a caller can be handed a translator from anywhere, the unit tests can pass a
 * lookup table directly, and there is no module-level language for a component to accidentally read
 * on a stale frame.
 */
import type { Translate } from '../seams/locale.ts'
import type { Failure, FailureCode } from './failure.ts'
import type { WordKey } from '../locales/index.ts'
import { SCOPE_WORDS, type ConfigScope, type StarterPresetName } from './config-rows.ts'
import { ageParts, clock, dayParts, elapsedParts, everySourceIs } from '../../model/index.ts'
import type {
  AgeParts,
  CycleState,
  DayParts,
  DepsReading,
  ElapsedParts,
  LastDoneReading,
  GateReading,
  IssueState,
  NodeBucket,
  OverviewEnding,
  OverviewWindow,
  NodeReading,
  NodeState,
  PoolReading,
  RelayFaultReading,
  SparkCensus,
  SparkState,
  ReadyCycleReading,
  StageEmpty,
  StampKind,
  SuperworkerReading,
} from '../../model/index.ts'

/**
 * Pick the singular spelling at exactly one, the other spelling everywhere else.
 *
 * Chinese has one form and English has two, so a table ships both and both are the same word in
 * a language that does not inflect. A language with more forms than two would need this widened;
 * none does today, and inventing the machinery before a language needs it would cost every call
 * site.
 */
export function unit(t: Translate, one: WordKey, other: WordKey, n: number): string {
  return t(n === 1 ? one : other)
}

/** What each of a node's three states reads as; the sections that head a node state take their word
 * from this table rather than spelling the key a second time. */
export const NODE_WORDS: Readonly<Record<NodeState, WordKey>> = {
  todo: 'state.todo',
  shelved: 'state.shelved',
  completed: 'state.done',
}

/** What each of the three gate kinds reads as; the shelved gate says the state's own word. */
const GATE_WORDS: Readonly<Record<GateReading['kind'], WordKey>> = {
  shelved: 'state.shelved',
  manual: 'gate.manual',
  checkpoint: 'gate.checkpoint',
}

/**
 * What a node's plugin source reads as: the identities the shipped plugins lay their nodes down
 * under, each with its one quiet word. The table is a partial map on purpose — a source outside it
 * is still a source, and reads as the one word for an automatic insertion rather than wearing a
 * lookup name or the raw identity itself.
 */
const SOURCE_WORDS: Readonly<Record<string, WordKey>> = {
  review: 'source.review',
  'sw-split': 'source.sw-split',
  'sw-issue-repair': 'source.sw-issue-repair',
  'sw-test-audit': 'source.sw-test-audit',
}

export function sourceWord(t: Translate, insertedBy: string): string {
  return t(SOURCE_WORDS[insertedBy] ?? 'source.unknown')
}

/** What each of the four issue states reads as. */
const ISSUE_WORDS: Readonly<Record<IssueState, WordKey>> = {
  open: 'issue.open',
  acknowledged: 'issue.acknowledged',
  rejected: 'issue.rejected',
  resolved: 'issue.resolved',
}

/** Which kind of person-wait this is, in words. */
export function gateWord(t: Translate, gate: GateReading): string {
  return t(GATE_WORDS[gate.kind])
}

export function gateTitle(t: Translate, node: NodeReading, at: Date): string {
  if (node.gate === null) return ''
  const word = gateWord(t, node.gate)
  return node.gate.since === null ? word : `${word} · ${timeOf(t, node.gate.since, at)}`
}

/**
 * The exact time one cell speaks of, as a hover says it: the model's own moment (`stampAt`, with the
 * transition beside it) in the panel's one spelling of an absolute time — the day it fell on and the
 * clock. A gated cell's moment is the gate's, a delivered one's is the delivery's, one in hand speaks
 * of its pick-up and one not started yet of its creation; a record that names no moment says nothing.
 *
 * The board's faces print *relative* ages and their transition — that is what a glance needs — so the
 * precise hour is what a hover is for, and every cell has it: a cell with no gate stands on the same
 * road as one waiting on a person.
 */
export function momentTitle(t: Translate, node: NodeReading, at: Date): string {
  return node.stampAt === null ? '' : timeOf(t, node.stampAt, at)
}

/**
 * The whole hover title one board row carries: the time its cell speaks of (`gateTitle` for a cell
 * waiting on a person, which already names that moment, else `momentTitle`), and — while the row is a
 * way into its conversation — the press's own word.
 *
 * The title is a reading, not a control: the two are assembled here once, so a row this machine cannot
 * open still says the exact hour, and a gated row keeps the gate's word beside it. Every face that
 * stands a row up reads this one string; a list that spelled its own would drift from the others.
 * @param admitted - Whether the row is a press this machine can answer; only then does the press's
 *   word join the reading.
 */
export function rowTitle(t: Translate, node: NodeReading, at: Date, admitted: boolean): string {
  const gate = gateTitle(t, node, at)
  /* A gate that names its moment is the whole time reading — that moment *is* the cell's `stampAt`,
   * so joining both would say the same clock twice. A gate with no moment (a manual cell nobody
   * started, a shelved one with no verdict) still owes the hour: it falls to the cell's own
   * `stampAt`, the same clock the card's face reads. */
  const moment = node.gate !== null && node.gate.since !== null
    ? gate
    : [gate, momentTitle(t, node, at)].filter((one) => one.length > 0).join(' · ')
  return [moment, admitted ? t('board.row.go') : ''].filter((one) => one.length > 0).join(' · ')
}

export function issueWord(t: Translate, state: IssueState): string {
  return t(ISSUE_WORDS[state])
}

/** The record's three not-owed states, one phrase each: the "full" button and the combined pill say the same thing. */
export function otherStatesWord(t: Translate, pool: PoolReading): string {
  return (['acknowledged', 'rejected', 'resolved'] as const)
    .map((key) => `${issueWord(t, key)} ${String(pool.census[key])}`)
    .join(' · ')
}

/** The spark pool's words: the one a row wears, and the combined phrase the hidden closed pairs are counted by. */
const SPARK_WORDS: Readonly<Record<SparkState, WordKey>> = {
  open: 'spark.state.open',
  promoted: 'spark.state.promoted',
  done: 'spark.state.done',
  dropped: 'spark.state.dropped',
}

export function sparkWord(t: Translate, state: SparkState): string {
  return t(SPARK_WORDS[state])
}

/** The closed spark states, counted in one phrase: what the pool holds back while the filter is off. */
export function closedSparksWord(t: Translate, census: SparkCensus): string {
  return (['promoted', 'done', 'dropped'] as const)
    .map((key) => `${sparkWord(t, key)} ${String(census[key])}`)
    .join(' · ')
}

/**
 * The stranded dispatch's sentence: the claim is on disk, the session is gone.
 * The words carry the record's own two names and the exact command, so the
 * remedy can be followed as it is read — this side spells it because the
 * reader's language is the panel's, and the model only said which line the
 * cell is stranded on.
 */
export function strandedTitle(t: Translate, cycleId: string, nodeId: string): string {
  return t('cell.stranded', { cycle: cycleId, node: nodeId })
}

/**
 * The heading of one group on the instruction ledger.
 *
 * Spelled from the group's own key rather than carried in the reading: a group bound to a cycle is
 * headed by that cycle's name — resolved the record's way by the caller, the same word every other
 * road names the line by — or by its id when no reading carries it, both record words that read the
 * same in every language, while the globals and the unnamed bucket have words of their own.
 */
export function instructionScopeWord(
  t: Translate,
  entry: { readonly scope?: string; readonly cycleId: string | null },
  nameOf?: (cycleId: string) => string,
): string {
  if (entry.scope === 'cycle') {
    /* A cycle-bound entry whose cycle the records do not name: the same bucket as a session that
     * belongs to no workspace, and it says so rather than printing a word for nothing. */
    if (entry.cycleId === null || entry.cycleId.length === 0) return t('workspace.ungrouped')
    return nameOf === undefined ? entry.cycleId : nameOf(entry.cycleId)
  }
  return t('common.global')
}

/** The dependency sentence in pieces: the number stays separate so the panel can style it. */
export interface DepsSentence {
  /** The whole sentence, for a tooltip or any place that prints it flat. */
  readonly said: string
  /** What stands before the number; empty in a language that leads with the number. */
  readonly head: string
  /** How many prerequisites are owed; `null` for the ready sentence, which carries no number. */
  readonly count: number | null
  /** What stands after the number. */
  readonly tail: string
}

/**
 * What a node says on the dependency field: ready to start, or how many prerequisites are owed.
 *
 * Which of the two it is comes from the reading itself — the three conditions behind "ready" are
 * judged once, in the model. This side only says it.
 */
export function depsSentence(t: Translate, deps: DepsReading): DepsSentence {
  if (deps.ready) return { said: t('state.ready'), head: '', count: null, tail: '' }
  const count = deps.count ?? 0
  const head = t('deps.owed.head')
  const tail = t('deps.owed.tail')
  return { said: `${head}${String(count)}${tail}`, head, count, tail }
}

/**
 * The day a moment fell on: today / yesterday / the day before, or a month and a day.
 *
 * Which of those it is is measured by the model against the caller's "now"; the words are here.
 */
export function dayLabel(t: Translate, parts: DayParts | null): string {
  if (parts === null) return ''
  if (parts.unit === 'today') return t('date.today')
  if (parts.unit === 'yesterday') return t('date.yesterday')
  if (parts.unit === 'before-yesterday') return t('date.before-yesterday')
  return t('date.month-day', { month: parts.month, day: parts.day })
}

export function timeOf(t: Translate, moment: Date | null, at: Date): string {
  return moment === null ? '--' : `${dayLabel(t, dayParts(moment, at))} ${clock(moment)}`
}

/* How long something took is measured once, by the model (`elapsedParts`: which unit, how many of it,
 * how much of the smaller one is left) and said once, here — the only spelling of a span the panel
 * has. The number carries no verb ("has been running", "running for"): a window is saying how long
 * it has been open, and the reader already knows what they are looking at. */
export function elapsedOf(t: Translate, seconds: number | null): string {
  const parts: ElapsedParts | null = elapsedParts(seconds)
  if (parts === null) return '--'
  if (parts.unit === 'seconds') return t('span.seconds', { seconds: parts.value })
  if (parts.unit === 'minutes') {
    return parts.rest === 0
      ? t('span.minutes', { minutes: parts.value })
      : t('span.minutes-seconds', { minutes: parts.value, seconds: parts.rest })
  }
  return parts.rest === 0
    ? t('span.hours', { hours: parts.value })
    : t('span.hours-minutes', { hours: parts.value, minutes: parts.rest })
}

/** What each transition reads as: the verb the age phrase hangs on. */
const STAMP_WORDS: Readonly<Record<StampKind, WordKey>> = {
  added: 'stamp.added',
  started: 'stamp.started',
  delivered: 'stamp.delivered',
  shelved: 'stamp.shelved',
}

/** The age tiers that carry a number, each with its one and its other spelling; the under-a-minute tier has a word of its own and no number. */
const AGE_WORDS: Readonly<Record<Exclude<AgeParts['unit'], 'now'>, { readonly one: WordKey; readonly other: WordKey }>> = {
  minutes: { one: 'age.minutes.one', other: 'age.minutes.other' },
  hours: { one: 'age.hours.one', other: 'age.hours.other' },
  days: { one: 'age.days.one', other: 'age.days.other' },
  months: { one: 'age.months.one', other: 'age.months.other' },
  years: { one: 'age.years.one', other: 'age.years.other' },
}

/**
 * How long ago the moment this card speaks of happened, and which transition that moment was —
 * the board's two drawings' one shared time reading.
 *
 * Both the age and its transition are the model's (`ageParts`, `stampKind`, judged by the same
 * chain that picked the moment); this side only says them, and says them in one piece per
 * language, so a card's foot and the row beside it can never disagree about the same cell.
 */
export function stampOf(t: Translate, node: NodeReading, at: Date): string {
  const age = ageParts(node.stampAt, at)
  if (age === null) return ''
  if (age.unit === 'now') return t(STAMP_WORDS[node.stampKind], { when: t('age.now') })
  const tier = AGE_WORDS[age.unit]
  const when = t(age.value === 1 ? tier.one : tier.other, { count: age.value })
  return t(STAMP_WORDS[node.stampKind], { when })
}

/** The legacy-directory notice in the three pieces the panel renders it with. */
export interface LegacyNoticeWords {
  /** What happened, as the card's heading. */
  readonly title: string
  /** Why there is nothing to draw, as the card's one sentence. */
  readonly body: string
  /** The one way forward, as the action's word. */
  readonly link: string
}

/**
 * The legacy-directory notice, when the reading is one.
 *
 * A workspace that still holds only the previous record directory hands this half a reading with
 * nothing in it — every source said `legacy` — and every pane would draw an empty board over it,
 * so the panel shows one card instead and this layer says its three pieces. The judgment is the
 * model's (`everySourceIs`), and the words are the lookup tables'; the body names the directory
 * this plugin reads and never the one it replaced, because the old name is the engine's fact to
 * spell and a reader who needs it can ask the agent this card hands the work to.
 */
export function legacyNoticeWords(t: Translate, reading: SuperworkerReading): LegacyNoticeWords | null {
  if (!everySourceIs(reading, 'legacy')) return null
  return { title: t('panel.legacy.title'), body: t('panel.legacy.body'), link: t('panel.legacy.link') }
}

/** The two starter presets' names, as the reader's word for the record's value. */
const PRESET_WORDS: Readonly<Record<StarterPresetName, WordKey>> = {
  code: 'common.preset.code',
  general: 'common.preset.general',
}

export function starterPresetWord(t: Translate, name: StarterPresetName): string {
  return t(PRESET_WORDS[name])
}

/** What a project's standing against the machine's starter preset says, in the pieces the view draws. */
export interface PresetStandingWords {
  /** The one line the view puts above the rows: why the project differs, or why the kit is silent. */
  readonly said: string
  /** The one press's word, when the standing offers a completion; `null` where the line only annotates. */
  readonly complete: string | null
}

/**
 * The project's starter-preset standing, in words.
 *
 * Two facts, two lines. A project whose explicit preset fields differ from the machine's current
 * starter preset says which template it is drifting from — one quiet sentence, because the
 * project's own settings govern and the reader only needs to know that — and a project that states
 * no explicit `code` setting says that instead, with the one press that fills the fields in, since
 * the plugins that hang under the kit stay silent until it lands. The preset's name is the record's
 * value, said in the reader's language; a standing that says neither thing draws no line at all.
 */
export function presetStandingWords(
  t: Translate,
  preset: {
    readonly globalPreset: StarterPresetName | null
    readonly differsFromGlobal: boolean
    readonly missingCode: boolean
    readonly configUnreadable?: boolean
  },
): PresetStandingWords | null {
  if (preset.configUnreadable) return null
  const label = preset.globalPreset === null ? t('config.preset.custom') : starterPresetWord(t, preset.globalPreset)
  if (preset.missingCode) {
    return {
      said: t('config.preset.legacy'),
      complete: t('config.preset.complete', { preset: label }),
    }
  }
  if (preset.differsFromGlobal) {
    return { said: t('config.preset.differs', { preset: label }), complete: null }
  }
  return null
}

/**
 * Which of the overview's empty stages this is: the fact is the model's (`readStage` in
 * `src/model/stage.ts` judges which of the three a workspace is in); what stands here is only the
 * vocabulary. The three are told apart because they are three different things to know about a
 * workspace, and one sentence standing for all of them would hide which one the reader is in. The
 * move that changes any of them is not on the stage — it is the corner's standing doors, which
 * are there in every state — so a stage says only what it is.
 */

/* One word per stage, so a fourth stage fails to compile until it speaks. */
const EMPTY_WORDS: Readonly<Record<StageEmpty, WordKey>> = {
  'no-nodes': 'overview.empty.no-nodes',
  'no-session': 'overview.empty.no-session',
  'no-window': 'overview.empty.no-window',
}

/**
 * The overview's empty stage's one sentence: which situation the record says it is, in the reader's
 * language. Nothing here is measured — the panel hands over the stage it has judged from the record,
 * and the words are the lookup tables'.
 *
 * @param running - How many cells the record calls in hand while none of the sessions it names is
 *   this machine's. The stage is empty because the conversations are not here, which says nothing
 *   about the work: with the record holding steps the line is alive, and the one sentence has to
 *   say so rather than leave the reader reading "nothing is running".
 */
export function overviewEmptySaid(t: Translate, kind: StageEmpty, running = 0): string {
  if (kind === 'no-window' && running > 0) return t('overview.empty.no-window-running', { count: running })
  return t(EMPTY_WORDS[kind])
}

/* ---- The 当前页's own stages ------------------------------------------------- */

/**
 * The ready stage's one sentence: what launching this line actually does, in the reader's own
 * words — the first wave's width, the line's whole size, and whether a person will be asked at a
 * gate. The numbers are the record's own readings (`ReadyCycleReading`); this side only says them,
 * and a single-node line says its one short sentence instead of a plan with nothing to plan.
 */
export function readyPlanSaid(t: Translate, plan: Pick<ReadyCycleReading, 'firstWave' | 'totalNodes' | 'checkpoints'>): string {
  if (plan.totalNodes <= 1) return t('overview.idle.plan.single')
  const wave = plan.firstWave > 1
    ? t('overview.idle.plan.wave', { count: plan.firstWave })
    : t('overview.idle.plan.solo')
  const gate = plan.checkpoints > 0
    ? t('overview.idle.plan.gates', { count: plan.checkpoints })
    : t('overview.idle.plan.auto')
  /* The clauses ride one sentence key, so the join and the full stop are the language's own — the
   * composition never carries a punctuation mark of its own. */
  return t('overview.idle.plan.said', {
    wave,
    total: t('overview.idle.plan.total', { count: plan.totalNodes }),
    gate,
  })
}

/**
 * The name a stage or a celebration says for the finished line: the cell it last walked, then the
 * line's own title, then the record's id for it — the record's words, in the record's order, and
 * nothing invented when the record named none.
 */
export function lastDoneName(lastDone: LastDoneReading): string {
  return lastDone.lastNodeTitle ?? lastDone.title ?? lastDone.cycleId
}

/** What the celebration reads, in the two pieces the band draws. */
export interface FinishWords {
  /** The headline: which line is done. */
  readonly title: string
  /** The one sentence under it: what the line measured, said like a person would. */
  readonly detail: string
}

/**
 * The "just finished" celebration's words: the line's own name in the headline, and the one warm
 * sentence under it — how long the line took, how many of its cells came to rest. A reading the
 * record did not write is not said: with no measured span the sentence drops it, with no countable
 * cells it says the completion alone.
 */
export function finishWords(t: Translate, lastDone: LastDoneReading, finishedNodes: number | null): FinishWords {
  const title = t('overview.finish.title', { title: lastDone.title ?? lastDone.cycleId })
  const elapsed = elapsedOf(t, lastDone.elapsedSeconds)
  if (finishedNodes === null) {
    return { title, detail: elapsed === '--' ? t('overview.finish.body.bare') : t('overview.finish.body.only-elapsed', { elapsed }) }
  }
  return {
    title,
    detail: elapsed === '--'
      ? t('overview.finish.body.no-elapsed', { count: finishedNodes })
      : t('overview.finish.body', { elapsed, count: finishedNodes }),
  }
}

/**
 * The digit runs of one sentence, laid out as pieces so a drawing can lift the numbers: the reading
 * is the sentence's own, and only the emphasis is the caller's. Digit-only — no guess about which
 * words matter in which language; a string piece is verbatim, a `{ n }` piece is a number run.
 */
export function emphasizeNumbers(said: string): readonly (string | { readonly n: string })[] {
  const out: (string | { readonly n: string })[] = []
  for (const [index, piece] of said.split(/(\d+)/u).entries()) {
    if (piece.length === 0) continue
    out.push(index % 2 === 1 ? { n: piece } : piece)
  }
  return out
}

/** What each refusal code reads as. One entry per code, so a new code fails to compile until it speaks. */
const FAILURE_WORDS: Readonly<Record<FailureCode, WordKey>> = {
  'arg-not-allowed': 'failure.arg-not-allowed',
  'root-not-string': 'failure.root-not-string',
  'tool-refused': 'failure.tool-refused',
  'scope-unknown': 'failure.scope-unknown',
  'empty-text': 'failure.empty-text',
  'no-session-service': 'failure.no-session-service',
  'prompt-missing': 'failure.prompt-missing',
  'open-failed': 'failure.open-failed',
  'dispatch-refused': 'failure.dispatch-refused',
  'host-workspace-unregistered': 'failure.host-workspace-unregistered',
  'host-offline': 'failure.host-offline',
  'host-auth-failed': 'failure.host-auth-failed',
  'host-approval-required': 'failure.host-approval-required',
  'no-operation': 'failure.no-operation',
  'not-connected': 'failure.not-connected',
  'no-write-channel': 'failure.no-write-channel',
  'unparsable-answer': 'failure.unparsable-answer',
  'transport-failed': 'failure.transport-failed',
  'config-unreadable': 'failure.config-unreadable',
  'config-write-failed': 'failure.config-write-failed',
  'settings-refused': 'failure.settings-refused',
  'settings-unwritable': 'failure.settings-unwritable',
  'unstated': 'failure.unstated',
}

/**
 * Why an operation was refused, in words.
 *
 * The detail is handed to the wording as a placeholder, so a language decides where it lands; when
 * the wording is the detail and nothing else — the tool's own reason, a transport's message — an
 * empty detail would leave nothing to read, and the sentence for that stands in.
 */
export function failureWord(t: Translate, failure: Failure): string {
  const said = t(FAILURE_WORDS[failure.code], { detail: failure.detail ?? '' }).trim()
  return said.length > 0 ? said : t('failure.unstated')
}

const RELAY_FAULT_WORDS: Readonly<Record<string, WordKey>> = {
  'host-offline': 'relay.fault.host-offline',
  'dsh-offline': 'relay.fault.host-offline',
  'host-auth-failed': 'relay.fault.host-auth-failed',
  'sidecar-unauthorized': 'relay.fault.host-auth-failed',
  'host-workspace-unregistered': 'relay.fault.host-workspace-unregistered',
  'host-approval-required': 'relay.fault.host-approval-required',
  'recovery-spent': 'relay.fault.recovery-spent',
  'dispatch-refused': 'relay.fault.dispatch-refused',
}

export function relayFaultLabel(t: Translate, fault: RelayFaultReading): string {
  return t(RELAY_FAULT_WORDS[fault.code] ?? 'relay.fault.dispatch-refused')
}

export function relayFaultTitle(t: Translate, fault: RelayFaultReading, at: Date): string {
  const label = relayFaultLabel(t, fault)
  const parts: string[] = []
  if (fault.host !== undefined && fault.host.length > 0) parts.push(fault.host)
  if (fault.detail !== undefined && fault.detail.length > 0) parts.push(fault.detail)
  if (fault.at !== null) parts.push(timeOf(t, fault.at, at))
  const detail = parts.join(' · ')
  return detail.length > 0
    ? t('relay.fault.title', { label, count: fault.count, detail })
    : t('relay.fault.title.bare', { label, count: fault.count })
}

/* ---- the map card's one status word --------------------------------------- */

/**
 * The word a map card's foot says about what the cell is waiting on, and which kind of reading it
 * is — the view draws the kinds differently (the gate chip, the fault chips, a plain word), so the
 * kind rides along with the word.
 *
 * One slot, one word, picked by the rank the facts themselves impose: a person's gate is the thing
 * a reader must act on, a relay fault is the machine's break, a stranded claim is the session that
 * vanished, a checkpoint the line has not reached yet is a promise rather than a wait, and an
 * unstarted cell says which of the two kinds of "not yet" it is — ready for a line, or still owed
 * its prerequisites. A cell in hand or delivered asks nobody to read its foot: the frame and the
 * mark already say it, so the word is not drawn at all.
 *
 * Every word is a real reading's: the gate's kind, the fault's label, the stranded claim, the
 * checkpoint, the readiness — judged by the model, spelled here once.
 */
export type CardStatusWord =
  | { readonly kind: 'gate'; readonly word: string }
  | { readonly kind: 'checkpoint'; readonly word: string }
  | { readonly kind: 'stranded'; readonly word: string }
  | { readonly kind: 'readiness'; readonly word: string }
  | { readonly kind: 'fault' }

export function cardStatusWord(
  t: Translate,
  node: NodeReading,
  fault: RelayFaultReading | undefined,
  dead: string | null,
): CardStatusWord | null {
  if (node.gate !== null) return { kind: 'gate', word: gateWord(t, node.gate) }
  if (fault !== undefined) return { kind: 'fault' }
  if (dead !== null && dead.length > 0) return { kind: 'stranded', word: t('state.stranded') }
  if (node.checkpointAhead) return { kind: 'checkpoint', word: t('gate.checkpoint') }
  if (node.state === 'todo' && !node.running) {
    return { kind: 'readiness', word: t(node.ready ? 'state.ready' : 'state.next') }
  }
  return null
}

/**
 * The word the node inspector's head says beside the cell's mark: the state vocabulary's own word
 * for the bucket the model already judged — the gate's kind when there is one, and for an unstarted
 * cell the same readiness pair the card's foot says, so a cell never reads one way on the map and
 * another in the panel that serves it.
 */
export function inspectorStatusWord(t: Translate, node: NodeReading, bucket: NodeBucket): string {
  if (bucket === 'done') return t('state.done')
  if (bucket === 'run') return t('state.running')
  if (bucket === 'gate') return node.gate !== null ? gateWord(t, node.gate) : t('state.shelved')
  if (bucket === 'shelved') return t('state.shelved')
  return t(node.ready ? 'state.ready' : 'state.next')
}

/* ---- The config page's own vocabulary ------------------------------------- */

/**
 * The three scopes the settings page can be read in — the machine-wide page joined onto the two
 * project/line scopes — one word each. The two project/line words are the row table's own
 * (`SCOPE_WORDS` in `config-rows.ts`); this side adds the machine-wide page's word, so a scope
 * band draws its buttons from one table wherever the page stands.
 */
export const ALL_SCOPE_WORDS: Readonly<Record<'global' | ConfigScope, WordKey>> = {
  global: 'config.scope.global',
  ...SCOPE_WORDS,
}

/**
 * What the line picker's head says about the picked line: the record's own five line states, one
 * key per word. Which word a line wears is the model's one derivation (`CycleReading.state`); this
 * table only says it in the reader's language.
 */
export const LINE_STATE_WORDS: Readonly<Record<CycleState, WordKey>> = {
  running: 'config.line.state.running',
  waiting: 'config.line.state.waiting',
  paused: 'config.line.state.paused',
  archived: 'config.line.state.archived',
  idle: 'config.line.state.idle',
}

/* ---- The overview's window words ------------------------------------------ */

/** The two person-waiting modes' gate words, said the same way on every view. */
export function modeWordOf(mode: string): WordKey {
  if (mode === 'checkpoint') return 'gate.checkpoint'
  if (mode === 'manual') return 'gate.manual'
  return 'overview.mode.auto'
}

/** What a window's caption names its weight by: the two loads a line can carry. */
const WEIGHT_WORDS: Readonly<Record<'light' | 'standard', WordKey>> = {
  light: 'overview.weight.light',
  standard: 'overview.weight.standard',
}

/**
 * One window's caption line, when the window has one: the weight it carries, then where the cell
 * came from — a plugin's source word, or the mode's word for a cell the plan itself named — and,
 * on a cell put out to wait, the state's own word, because a shelved `auto` cell's mode does not
 * say so. A window with neither a weight nor a mode says nothing.
 */
export function readingsOf(t: Translate, window: OverviewWindow): string | null {
  if (window.weight === null || window.mode === null) return null
  /* The slot's one suffix says where the cell came from when the record says so: a plugin-laid cell
   * wears its source word in the mode word's place — the same slot, no second line, no badge. A cell
   * the plan itself named keeps the mode word, and a cell with neither is not drawn at all. */
  const said = window.insertedBy !== undefined ? sourceWord(t, window.insertedBy) : t(modeWordOf(window.mode))
  const line = `${t(WEIGHT_WORDS[window.weight])} · ${said}`
  /* A cell put out to wait is a person being owed, and its mode does not say so — a shelved `auto` cell
      still reads `auto`. The gate's word rides this caption line, which is where the other two gates
      already say themselves through their mode; there is one word for it, and it is the state's own. */
  const gated = window.waiting === true && window.mode !== 'manual' && window.mode !== 'checkpoint'
  return gated ? `${line} · ${t('state.shelved')}` : line
}

/**
 * The one short word a broken window's fault line says: why this step stands as a break, in the
 * fewest syllables the reader can still tell apart.
 *
 * Two different questions arrive here and they are answered differently. When the conversation's own
 * turn carries a reason, that reason is the word — DSH states it verbatim (`OverviewEnding`), so this
 * is a reading of exact words and never a guess. When the turn closed **by itself** and the cell still
 * handed nothing in, the log has no word to offer: `completed` there means the model stopped talking,
 * not that the work was delivered, and this is precisely the break the log cannot name. So it says
 * what the reader needs — the step stopped before it was done — rather than repeating a word that
 * would read as success. A turn the conversation closed itself never reaches this table as a break
 * unless that is the fact, and a log carrying no ending at all reads as the one word for an end
 * without account.
 */
export function faultWordOf(ending: OverviewEnding | undefined): WordKey {
  if (ending === undefined || ending.kind === 'completed') return 'overview.fault.before'
  if (ending.kind === 'aborted') {
    if (ending.cause === 'user') return 'overview.fault.user'
    if (ending.cause === 'disposed') return 'overview.fault.disposed'
    return 'overview.fault.other'
  }
  if (ending.kind === 'interrupted') return 'overview.fault.interrupted'
  if (ending.kind === 'error') return 'overview.fault.error'
  return 'overview.fault.other'
}

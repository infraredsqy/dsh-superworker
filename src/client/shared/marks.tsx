/**
 * Reading widgets shared by the list's rows, the instruction book, and the map's cards: a state
 * mark, a dependency line, and the cell's meta chips (source, owners, gate, relay fault) that the
 * list's row, the map's card and the delivered row all wear. Each cell passes its own cell and
 * moment, so the marks are drawn once and wear the same face everywhere; the words themselves (a
 * gate's hint, a moment's day, how long a step has run) are spelled in `words.ts`.
 */
import * as React from 'react'
import type { NodeBucket, NodeReading, RelayFaultReading } from '../../model/index.ts'
import { bucketOf, readDeps } from '../../model/index.ts'
import type { Translate } from '../seams/locale.ts'
import { useT } from '../seams/locale.ts'
import { depsSentence, elapsedOf, gateTitle, relayFaultLabel, relayFaultTitle, sourceWord, strandedTitle } from './words.ts'

/** One sentence for the running ring, which the list's rows and the map's card both stand up. */
export function runningTitle(t: Translate, node: NodeReading): string {
  return node.elapsedSeconds === null ? t('state.running') : t('marks.running.elapsed', { elapsed: elapsedOf(t, node.elapsedSeconds) })
}

/**
 * The check for work handed in, drawn once and shared: one module is what keeps the list's small,
 * heavy mark ({@link StateMark}) and the overview's large, light seal from drifting apart. The
 * stroke and the size are the caller's.
 */
export function CheckGlyph(props: { readonly stroke: number; readonly size?: number | undefined }): React.ReactElement {
  return (
    <svg viewBox="0 0 12 12" width={props.size} height={props.size} aria-hidden="true">
      <path d="M2.5 6.5l2.4 2.4 4.6-5.4" fill="none" stroke="currentColor" strokeWidth={props.stroke} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** The pause: two bars, not a circle — the turning ring already means "still moving", so the two are told apart by shape alone, at a glance. */
export function PauseGlyph(props: { readonly stroke: number; readonly size?: number | undefined }): React.ReactElement {
  return (
    <svg viewBox="0 0 12 12" width={props.size} height={props.size} aria-hidden="true">
      <path d="M4.6 2.6v6.8M7.4 2.6v6.8" fill="none" stroke="currentColor" strokeWidth={props.stroke} strokeLinecap="round" />
    </svg>
  )
}

/** The failed circle: the same drawing on a failed row and a broken window's fault line, so it keeps one meaning on every surface. */
export function FaultGlyph(props: { readonly stroke: number; readonly size?: number | undefined }): React.ReactElement {
  return (
    <svg viewBox="0 0 12 12" width={props.size} height={props.size} aria-hidden="true">
      <circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" strokeWidth={props.stroke} />
      <path d="M6 3.8v2.8" fill="none" stroke="currentColor" strokeWidth={props.stroke} strokeLinecap="round" />
      <circle cx="6" cy="8.2" r="0.9" fill="currentColor" />
    </svg>
  )
}

/** The class each bucket's mark wears: five buckets draw four faces — the shelved verdict is its own wait and wears the gate's pause. */
const BUCKET_CLASSES: Readonly<Record<NodeBucket, string>> = {
  gate: 'is-gate',
  shelved: 'is-gate',
  run: 'is-run',
  todo: 'is-next',
  done: 'is-done',
}

/**
 * One bucket's mark: pause for what a person has to move, spinning ring for what a line is on,
 * dashed circle for what has not started, check for what was delivered. Asked for by bucket so a
 * caller holding a count instead of a cell — the board's band — wears the same drawing a row and
 * a card wear. `title` is the mark's own sentence; a caller whose words stand beside it passes none.
 */
export function BucketMark(props: { readonly bucket: NodeBucket; readonly title?: string | undefined }): React.ReactElement {
  return (
    <span className={`superworker-state ${BUCKET_CLASSES[props.bucket]}`} title={props.title}>
      {props.bucket === 'gate' || props.bucket === 'shelved' ? <PauseGlyph stroke={1.7} size={12} /> : null}
      {props.bucket === 'done' ? <CheckGlyph stroke={1.6} size={12} /> : null}
    </span>
  )
}

/**
 * State mark: the model's one bucket, drawn — nothing here judges the record again. A stranded
 * dispatch outranks the bucket: the round is out and nothing is moving it, a wait no other
 * reading can say.
 */
export function StateMark(props: { readonly node: NodeReading; readonly at: Date; readonly dead?: string | null }): React.ReactElement {
  /* The hover text is the mark's only words, so the translator is taken here, where the words are
   * printed; the drawing itself is the bucket's. */
  const t = useT()
  const { node } = props
  if (props.dead !== undefined && props.dead !== null && props.dead.length > 0) {
    return <StrandedMark cycleId={props.dead} nodeId={node.id} />
  }
  const bucket = bucketOf(node)
  if (bucket === 'gate' || bucket === 'shelved') return <BucketMark bucket={bucket} title={gateTitle(t, node, props.at)} />
  if (bucket === 'run') return <BucketMark bucket={bucket} title={runningTitle(t, node)} />
  if (bucket === 'todo') return <BucketMark bucket={bucket} title={t('state.next')} />
  return <BucketMark bucket={bucket} title={t('state.done')} />
}

/**
 * The stranded dispatch's own mark: the failed ring in the amber this panel reserves for "a person
 * has to move". The same drawing stands on the map's card and on the detail row.
 */
export function StrandedMark(props: { readonly cycleId: string; readonly nodeId: string }): React.ReactElement {
  const t = useT()
  return <span className="superworker-state is-dead" title={strandedTitle(t, props.cycleId, props.nodeId)} />
}

/**
 * The dependency line, wearing the same face in every view. Whether a cell owes an answer at all
 * is the reading's decision (`readDeps`); the wording is this panel's (`depsSentence`). The
 * sentence arrives already split around its number, so the number gets its own mark styling
 * without cutting a finished sentence in two — a language is free to put the number first, and
 * one of them does.
 */
export function DepsChip(props: { readonly node: NodeReading }): React.ReactElement | null {
  const t = useT()
  const deps = readDeps(props.node)
  if (deps === null) return null
  const said = depsSentence(t, deps)
  return (
    <span className={`superworker-deps${deps.ready ? ' is-ready' : ''}`}>
      {said.head}
      {said.count === null ? null : <b className="superworker-num">{String(said.count)}</b>}
      {said.tail}
    </span>
  )
}

/**
 * The cell's source chip: the quiet word for the plugin that laid the cell down — one face on the
 * list's row, the map's card and the delivered row alike. A cell the plan itself named draws none:
 * nothing is drawn for what the record does not have.
 */
export function SourceChip(props: { readonly node: NodeReading }): React.ReactElement | null {
  const t = useT()
  if (props.node.insertedBy === undefined) return null
  return <span className="superworker-mtag superworker-msource">{sourceWord(t, props.node.insertedBy)}</span>
}

/**
 * The relay fault chip: the fault's word with its moment on hover, in the one face every view
 * wears; nothing while the cell's reading carries no fault.
 */
export function FaultChip(props: {
  readonly fault: RelayFaultReading | undefined
  /** The moment the reading was taken: the hover's "how long ago" reads against it. */
  readonly at: Date
}): React.ReactElement | null {
  const t = useT()
  if (props.fault === undefined) return null
  return (
    <span className="superworker-mtag is-fault" title={relayFaultTitle(t, props.fault, props.at)}>
      {relayFaultLabel(t, props.fault)}
    </span>
  )
}

/**
 * The owners tag: the lines the cell belongs to, joined the one way every view spells it; a cell
 * no line owns draws none. The map's card hands the spotlight hands in — resting on the tag holds
 * its first line in the spotlight, a press on it picks that line instead of opening the cell —
 * everywhere else the tag is a plain reading.
 */
export function OwnerTag(props: {
  readonly owners: readonly string[]
  /** The map card's pointer hand: hold the spotlight on the first owner's line. */
  readonly onSpot?: ((cycle: string | null) => void) | undefined
  /** The map card's press guard: a press on the tag picks the line, not the cell. */
  readonly onPick?: ((cycle: string | null) => void) | undefined
}): React.ReactElement | null {
  if (props.owners.length === 0) return null
  return (
    <span
      /* The `mowner` face is the map card's own hand: its foot lets the ids yield before the
       * status and the moment, and no other view reads the class. */
      className="superworker-mtag superworker-mowner"
      onMouseEnter={props.onSpot === undefined ? undefined : () => props.onSpot?.(props.owners[0] ?? null)}
      onMouseLeave={props.onSpot === undefined ? undefined : () => props.onSpot?.(null)}
      onClick={props.onPick === undefined
        ? undefined
        : (event) => {
          /* The press is taken whole — the tag picks the line, and the card's own press does not
           * fire under it. */
          event.stopPropagation()
          props.onPick?.(props.owners[0] ?? null)
        }}
    >
      {props.owners.join('·')}
    </span>
  )
}

/**
 * The gate chip: one word in the gate's slot, quiet when the caller says so. When a gate goes
 * silent is the view's own rule — the list's shelved mark and its not-started rows hush what the
 * map's card says loud — so the rule stays with the caller and the chip only wears the answer.
 */
export function GateChip(props: { readonly word: string; readonly quiet?: boolean | undefined }): React.ReactElement {
  return <span className={`superworker-gate${props.quiet === true ? ' is-quiet' : ''}`}>{props.word}</span>
}

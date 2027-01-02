/** The card: one cell drawn whole on the map, with its hold ring and its quick config entry. */
import * as React from 'react'
import type { NodeReading, RelayFaultReading } from '../../../model/index.ts'
import { bucketOf, isAdrift, ownersOf } from '../../../model/index.ts'
import type { Translate } from '../../seams/locale.ts'
import { FaultChip, GateChip, SourceChip, StateMark } from '../../shared/marks.tsx'
import { nodeHover, nodeName } from '../../shared/nodes.ts'
import { HostGlyph } from '../../shared/hosts.tsx'
import { cardStatusWord, stampOf } from '../../shared/words.ts'
import { CARD_H, CARD_RADIUS, CARD_W, HOLD_RING } from '../map-layout.ts'
import type { PlatformMark } from '../map-platform.ts'
import { HOLD_MS, INSPECTOR_PANEL_ID, keyboardFocused } from './map-shared.ts'

/**
 * One card, as the three tiers read it: the near card carries the state column, a title of up to
 * two lines and the metadata row; the mid card keeps one title line and the platform mark at the
 * right; the far card is its state-tinted outline and (when the platform is not the viewer's own)
 * the platform mark centred in it.
 *
 * The state column is the only place a card draws a config entry: the small adjust control sits
 * below it, answers a selected card, a resting desk pointer, the keyboard's focus, and any card
 * that carries a real local override. The right-hand inspector remains the one place it opens.
 */
export function Card(props: {
  readonly node: NodeReading
  readonly point: { readonly x: number; readonly y: number }
  /** The flowing layer's phase for this card: a stable negative delay read off the card's rank. */
  readonly phase: string
  readonly lit: boolean
  /** A card in the picked line's future: one step below lit, and never framed. */
  readonly ahead: boolean
  /** The record's past rather than its day: drawn, and not the page's subject. */
  readonly behind: boolean
  /** The record's newest delivery, when the record whole is delivered: the one final anchor. */
  readonly latest: boolean
  /** Several prerequisites flow into this cell; said as a class only in the delivered end state, so the ordinary map reads no extra layer. */
  readonly join: boolean
  readonly focused: boolean
  /** The press resting on this card: its ring runs for {@link HOLD_MS} and the session answers it. */
  readonly held: boolean
  /** The hold just closed on this card: a brief completion pulse rides out as the session opens. */
  readonly launched: boolean
  /** True only when `.superworker/nodes/<id>/config.json` holds a real non-empty override. */
  /** A non-host local policy is stated on this cell; the quick entry carries the configured state. */
  readonly configured: boolean
  /** The moment the reading was taken: every stamp on this page is read against it. */
  readonly at: Date
  readonly t: Translate
  /** The 1-based line numbers this card prints, in the legend's order; empty unless several lines share the page. */
  readonly cycleRefs: readonly number[]
  /** A not-started card no line owns while several lines share the page. */
  readonly unowned: boolean
  /** The platform this card speaks for, or `null` when it names none or names the viewer's own. */
  readonly platform: PlatformMark | null
  /** Point the spotlight at a line — the keyboard's hand on the focused card; `null` takes it off. */
  readonly onSpotCycle: (cycleId: string | null) => void
  /** Whether the field's last gesture was a pointer press: the fallback mark where the engine
   * cannot say `:focus-visible`, and the press's own claim when it takes the pointing back. */
  readonly pointerDown: React.MutableRefObject<boolean>
  /** The line this card's stranded claim belongs to, when the round is out with nothing moving it. */
  readonly dead: string | null
  readonly childInterrupted: boolean
  readonly fault?: RelayFaultReading | undefined
  /** The pointer's press: the lone press that selects. */
  readonly onPress: () => void
  /** The keyboard's press: no hold is given it, so the card already in hand answers with its
   * session. */
  readonly onPressByKey: () => void
  /** Whether this seat can open a node's configuration at all: no inspector slot, no quick entry. */
  readonly canInspect: boolean
  /** The quick entry's press: select this card and open its configuration. */
  readonly onInspect: (opener: HTMLButtonElement) => void
}): React.ReactElement {
  const { node, t } = props
  /* The accessible name carries the cell whole even where the card's two lines shorten it; no
   * hover plate repeats the title over the drawing. */
  const name = nodeHover(node)
  const moment = node.stampAt
  const dead = props.childInterrupted || (props.dead !== null && props.dead.length > 0)
  const edge = props.childInterrupted ? 'is-dead' : edgeOf(node) + (dead ? ' is-dead' : '')
  const childFault = props.childInterrupted ? t('overview.fault.child') : null
  /* The lines this cell belongs to, in the model's own order: every line whose subgraph colors it in
   * first, then any line holding it now. Whether the cell is adrift is the model's one judgment
   * (`isAdrift`) — the same reading the board's own gate counts, said here by the frame's line. */
  const owners = ownersOf(node)
  const unassigned = isAdrift(node)
  const hand = owners.length > 0
  /* The record's past, said one step down — but never for a stranded claim: a round that is out with
   * nothing moving it is the one thing on this page that wants a person more than the day does. */
  const behind = props.behind && !dead
  /* The foot's one status word, picked once from the readings by the rank the page states: a
   * person's gate, then a relay fault, then the stranded claim, then a checkpoint the line has not
   * reached yet, and only then what an unstarted cell is to the lines around it. The mark's column
   * carries the shapes beside it, so the word the foot says never has to say everything. */
  const status = cardStatusWord(t, node, props.fault, props.dead)
  /* The quick entry's showing: a desk pointer resting on the card, the card selected, the keyboard
   * standing on it, or a real local override asking to be seen. A touch reaches it by selecting the
   * card first; the entry itself never appears for a finger that is only passing over. */
  const [tuneShown, setTuneShown] = React.useState(false)
  const tuneVisible = tuneShown || props.focused || props.configured
  /* The entry itself, so the card's blur can tell "into the entry" from "away from the card":
   * pressing the entry hands focus over mid-press, and that hand-over must not put the entry
   * down between the press's own halves. */
  const quickRef = React.useRef<HTMLButtonElement | null>(null)
  return (
    <>
      <button
        type="button"
        className={`superworker-mnode ${edge}${props.lit ? ' is-lit' : ''}${!props.lit && props.ahead ? ' is-ahead' : ''}${behind ? ' is-behind' : ''}${unassigned ? ' is-unassigned' : ''}${props.latest ? ' is-latest' : ''}${props.join ? ' is-join' : ''}${props.focused ? ' is-focused' : ''}${props.held ? ' is-held' : ''}${props.launched ? ' is-launched' : ''}${props.platform?.away === true ? ' is-away' : ''}`}
        data-id={node.id}
        style={{
          left: `${String(props.point.x)}px`,
          top: `${String(props.point.y)}px`,
          ['--map-phase' as string]: props.phase,
          ['--map-hold' as string]: `${String(HOLD_MS)}ms`,
        }}
        aria-label={t('map.card.aria', { node: name })}
        onPointerEnter={(event) => {
          if (event.pointerType !== 'touch') setTuneShown(true)
        }}
        onPointerLeave={() => setTuneShown(false)}
        onClick={(event) => {
          /* A press answers with the focus reading, never with a pointing hand left out: the
           * pointer's press takes the spotlight off. The keyboard's own press keeps it — the card's
           * line is the ink the reader is traveling by. */
          if (!keyboardFocused(event.currentTarget) && props.pointerDown.current) {
            props.onSpotCycle(null)
            props.pointerDown.current = false
          }
          /* A click with no pointer behind it is the keyboard's activation: `detail` counts the
           * presses a pointer made, and an Enter or a space on a button is the engine's own click with
           * none. The two hands answer different questions — the pointer's hold is a gesture the
           * keyboard has nothing like — so they are told apart here rather than at the field. */
          if (event.detail === 0) props.onPressByKey()
          else props.onPress()
        }}
        onMouseDown={() => { props.pointerDown.current = true }}
        onFocus={(event) => {
          /* The engine's own mark decides where it can speak; where it cannot (`:focus-visible`
           * unknown, or an engine that never says yes), the field's last-gesture mark answers. The
           * same reading stands the quick entry up: the keyboard resting on the card is the reader
           * asking what the card can do. */
          const byKey = keyboardFocused(event.currentTarget) || !props.pointerDown.current
          if (byKey) setTuneShown(true)
          if (hand && byKey) props.onSpotCycle(owners[0] ?? null)
        }}
        onBlur={(event) => {
          /* Focus stepping into the sibling quick entry — the press on it does exactly this — is
           * not leaving the card: the entry stays up to receive the press it is already taking.
           * The entry's own focus state re-pins the showing, so on that front this guard only
           * covers the window between the two halves — but the line spotlight has no second pin:
           * without this guard, stepping into the entry drops it. */
          if (event.relatedTarget !== quickRef.current) {
            setTuneShown(false)
            if (hand) props.onSpotCycle(null)
          }
        }}
      >
        {/* The state's own column: the real drawing for whatever this cell is — the ring in hand,
            the stranded claim's failed ring, the pause at a gate, the dashed circle not started, the
            delivered check — the same shared mark every view wears. */}
        <span className="superworker-mmark">
          {childFault === null
            ? <StateMark node={node} at={props.at} dead={props.dead} />
            : <span className="superworker-state is-dead" title={childFault} />}
          {props.platform === null ? null : (
            <span className="superworker-mglyph"><HostGlyph host={props.platform.host} size={16} /></span>
          )}
        </span>
        <span className="superworker-mtitle">{nodeName(node)}</span>
        <span className="superworker-mmeta">
          {/* The lines this card belongs to take their legend numbers first; a card no line owns
            * says so in the same slot. The platform comes next, then the one status word, the
            * source and the moment against the right edge — the shared chips (`marks.tsx`) are the
            * same quiet words the list's rows wear. */}
          {props.cycleRefs.length > 0 ? (
            <span className="superworker-mcyc" aria-hidden="true">
              {props.cycleRefs.map((number) => <b key={number}>{String(number)}</b>)}
            </span>
          ) : props.unowned ? (
            <span className="superworker-munowned">{t('map.cycle.unassigned')}</span>
          ) : null}
          {props.platform === null ? null : (
            <span className="superworker-mplatform">
              <span className="superworker-mglyph"><HostGlyph host={props.platform.host} size={16} /></span>
              <span className="superworker-mplatform-name">{props.platform.label}</span>
            </span>
          )}
          {childFault !== null ? <span className="superworker-mtag is-fault">{childFault}</span>
            : status === null ? null
            : status.kind === 'gate' ? <GateChip word={status.word} />
              : status.kind === 'checkpoint' ? <GateChip word={status.word} quiet />
                : status.kind === 'stranded' ? <span className="superworker-mtag is-fault">{status.word}</span>
                  : status.kind === 'readiness' ? <span className="superworker-mstateword">{status.word}</span>
                    : props.fault !== undefined ? <FaultChip fault={props.fault} at={props.at} /> : null}
          <SourceChip node={node} />
          <span className="superworker-mtime superworker-num">{moment === null ? '' : stampOf(t, node, props.at)}</span>
        </span>
        {props.held ? (
          <svg
            className="superworker-mhold"
            viewBox={HOLD_RING.viewBox}
            style={{
              left: HOLD_RING.left,
              top: HOLD_RING.top,
              width: HOLD_RING.width,
              height: HOLD_RING.height,
            }}
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="superworker-map-hold-wash-ink" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" className="superworker-mhold-wash-top" />
                <stop offset="1" stopColor="transparent" />
              </linearGradient>
              <radialGradient id="superworker-map-hold-head-ink">
                <stop offset="0" className="superworker-mhold-head-core" />
                <stop offset="0.45" className="superworker-mhold-head-mid" />
                <stop offset="1" stopColor="transparent" />
              </radialGradient>
            </defs>
            <rect
              className="superworker-mhold-wash"
              x="0.5"
              y="0.5"
              width={CARD_W - 1}
              height={CARD_H - 1}
              rx={CARD_RADIUS - 0.5}
              fill="url(#superworker-map-hold-wash-ink)"
            />
            <path className="superworker-mhold-track" d={HOLD_RING.track} />
            <path className="superworker-mhold-glow" d={HOLD_RING.track} pathLength={200} />
            <path className="superworker-mhold-beam" d={HOLD_RING.track} pathLength={200} />
            <circle
              className="superworker-mhold-head"
              r={6.5}
              fill="url(#superworker-map-hold-head-ink)"
              style={{ offsetPath: `path('${HOLD_RING.right}')` }}
            />
            <circle
              className="superworker-mhold-head"
              r={6.5}
              fill="url(#superworker-map-hold-head-ink)"
              style={{ offsetPath: `path('${HOLD_RING.leftPath}')` }}
            />
          </svg>
        ) : null}
        {props.launched ? <span className="superworker-mlaunch" aria-hidden="true" /> : null}
      </button>
      {props.canInspect ? (
        /* The quick config entry: a light adjust control below the state column, standing while the
         * desk's pointer rests on the card, the card is selected, the keyboard stands on it, or a
         * local override asks to be seen; it answers with the selection and the panel in one press.
         * It is the card's sibling, never a control nested inside the card's own press, and its
         * press is its own — the field never reads it as a pan, a hold or a ground press. */
        <button
          type="button"
          ref={quickRef}
          className={`superworker-mquick${tuneVisible ? ' is-shown' : ''}${props.configured ? ' is-configured' : ''}`}
          data-id={node.id}
          style={{
            left: `${String(props.point.x)}px`,
            top: `${String(props.point.y)}px`,
          }}
          aria-label={`${t('config.node.inspector.open')} · ${name}`}
          title={t('config.node.inspector.open')}
          aria-controls={INSPECTOR_PANEL_ID}
          onPointerDown={(event) => event.stopPropagation()}
          onPointerEnter={(event) => { if (event.pointerType !== 'touch') setTuneShown(true) }}
          onPointerLeave={() => setTuneShown(false)}
          onFocus={() => setTuneShown(true)}
          onBlur={() => setTuneShown(false)}
          onClick={(event) => {
            event.stopPropagation()
            props.onInspect(event.currentTarget)
          }}
        >
          <svg viewBox="0 0 15 15" aria-hidden="true">
            <path d="M2 4.7h11M2 10.3h11" />
            <circle cx="5.9" cy="4.7" r="1.9" />
            <circle cx="9.6" cy="10.3" r="1.9" />
          </svg>
        </button>
      ) : null}
    </>
  )
}

/**
 * What the frame says: the model's one bucket, worn as a class. The gate outranks everything, and
 * the model says so once; a shelved card keeps the gate frame too, because its verdict is a wait
 * for a person and amber is that wait's colour.
 */
export function edgeOf(node: NodeReading): string {
  const bucket = bucketOf(node)
  return bucket === 'run' ? 'is-run'
    : bucket === 'done' ? 'is-done'
      : bucket === 'todo' ? 'is-todo'
        : 'is-gate'
}

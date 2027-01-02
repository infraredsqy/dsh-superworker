/**
 * The 当前页's own three idle states, drawn frameless and centred: a workspace with no record yet
 * (uninit), one holding a line ready to be launched (ready), and one whose work is all delivered
 * and turned over (done). This is the cockpit stage — the page answers "what is the one thing to do
 * now" instead of holding the last conversation's window, which is the overview pane's other
 * drawing (`overview.tsx`), fronted while a line is being worked or stands at a person's gate.
 *
 * Which of the three states holds is judged once by {@link cockpitKindOf} from the frame's facts;
 * what each state *says* is spelled by `words.ts` in the reader's language, and this component only
 * draws it: the title, one human sentence, the one primary move, and a quiet foot. The look rides
 * the panel's map-style preference like every other surface here — the flow skin draws the tile
 * mark with its circuit wings, the plain skin draws a bare line glyph instead — on the same tokens,
 * so a switch re-dresses the stage in place.
 */
import * as React from 'react'
import type { MapStyle } from '../seams/prefs.ts'
import { emphasizeNumbers } from '../shared/words.ts'
import type { CockpitKind } from './panel-frame.ts'

/** One emphasised sentence, drawn. */
function Said(props: { readonly said: string }): React.ReactElement {
  return (
    <>{emphasizeNumbers(props.said).map((piece, at) => (
      typeof piece === 'string'
        ? <React.Fragment key={at}>{piece}</React.Fragment>
        : <b key={at}>{piece.n}</b>
    ))}</>
  )
}

/** The stamp each state's tile carries: the move the stage offers, as a glyph. */
function IdleStamp(props: { readonly kind: CockpitKind }): React.ReactElement {
  return (
    <g className="superworker-oidle-stamp" strokeLinecap="round" strokeLinejoin="round">
      {props.kind === 'ready'
        ? <path d="M-4.4 -7 8.1 0 -4.4 7Z" strokeWidth="2" />
        : props.kind === 'done'
          ? <path d="M-8 0.5 -2.6 6.4 8.4 -5.8" strokeWidth="2.6" />
          : <path d="M-7.5 0H7.5M0 -7.5V7.5" strokeWidth="2.4" />}
    </g>
  )
}

/** The flow skin's mark: the stacked tiles and their circuit wings, one drawing per state. */
function IdleArt(props: { readonly kind: CockpitKind }): React.ReactElement {
  const dashed = props.kind === 'uninit'
  return (
    <svg className="superworker-oidle-art" viewBox="0 0 336 104" fill="none" aria-hidden="true">
      <g className="superworker-oidle-wing">
        <path d="M6 62h58l12-12h34l10-10h22" strokeDasharray={dashed ? '3 5' : undefined} />
        <path d="M16 84h44l12 12h28" strokeDasharray={dashed ? '3 5' : undefined} />
        <rect x="60" y="44" width="7" height="7" />
        <rect x="26" y="80" width="7" height="7" />
        <path d="M96 50h7m-3.5-3.5v7" />
      </g>
      <g className="superworker-oidle-wing" transform="translate(336 0) scale(-1 1)">
        <path d="M6 62h58l12-12h34l10-10h22" strokeDasharray={dashed ? '3 5' : undefined} />
        <path d="M16 84h44l12 12h28" strokeDasharray={dashed ? '3 5' : undefined} />
        <rect x="60" y="44" width="7" height="7" />
        <rect x="26" y="80" width="7" height="7" />
        {props.kind === 'ready'
          ? <g className="superworker-oidle-gate"><path d="M122 38l8 8-8 8-8-8Z" /><circle cx="122" cy="46" r="1.8" /></g>
          : <g><rect x="118" y="42" width="8" height="8" rx="2" /><path d="M120 46h4" /></g>}
      </g>
      <g transform="translate(168 46)">
        <path className="superworker-oidle-tile is-under" transform="translate(0 26)" d="M-40 -3 -6 -20Q0 -23 6 -20L40 -3Q46 0 40 3L6 20Q0 23 -6 20L-40 3Q-46 0 -40 -3Z" />
        <path className="superworker-oidle-tile is-mid" transform="translate(0 17)" d="M-40 -3 -6 -20Q0 -23 6 -20L40 -3Q46 0 40 3L6 20Q0 23 -6 20L-40 3Q-46 0 -40 -3Z" />
        <path className="superworker-oidle-tile is-top" transform="translate(0 8)" d="M-40 -3 -6 -20Q0 -23 6 -20L40 -3Q46 0 40 3L6 20Q0 23 -6 20L-40 3Q-46 0 -40 -3Z" />
        <g transform="translate(0 8) scale(1.15 0.9)">
          <IdleStamp kind={props.kind} />
        </g>
      </g>
    </svg>
  )
}

/** The plain skin's mark: the same three states as bare line glyphs, nothing drawn for motion. */
function IdleMark(props: { readonly kind: CockpitKind }): React.ReactElement {
  return (
    <svg className="superworker-oidle-mark" viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {props.kind === 'ready'
        ? <React.Fragment><rect x="3" y="3" width="18" height="18" rx="5" /><path d="m10 8 6 4-6 4Z" /></React.Fragment>
        : props.kind === 'done'
          ? <React.Fragment><circle cx="12" cy="12" r="9" /><path d="m8 12 2.8 2.8 5.4-5.6" /></React.Fragment>
          : <React.Fragment><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" /><path d="M12 11v6M9 14h6" /></React.Fragment>}
    </svg>
  )
}

/**
 * One idle stage, frameless: the mark, the title, the human sentence, the one primary move with its
 * optional companion, and the quiet foot. Everything but the shape arrives already said — the words
 * are the caller's (`words.ts` built them), the press is the caller's hand.
 */
export function OverviewIdleStage(props: {
  readonly kind: CockpitKind
  /** Which look the stage wears: the panel's own map-style preference. */
  readonly skin: MapStyle
  readonly title: string
  readonly detail?: string | undefined
  /** The one primary move. Absent draws no action — a state with nothing to offer says so by offering nothing. */
  readonly primary?: {
    readonly label: string
    readonly glyph: 'init' | 'start' | 'route'
    readonly busy?: boolean | undefined
    readonly onPress: () => void
  } | undefined
  /** The companion control beside the primary move (the ready stage's line switch). */
  readonly aside?: React.ReactNode
  /** The quiet foot: the last-delivered jump, or the initialization hint. */
  readonly foot?: React.ReactNode
}): React.ReactElement {
  const plain = props.skin === 'plain'
  const primary = props.primary
  return (
    <div className={`superworker-oidle is-${props.kind}${plain ? ' is-plain' : ' is-glow'}`}>
      {plain ? <IdleMark kind={props.kind} /> : <IdleArt kind={props.kind} />}
      <h2 className="superworker-oidle-title">{props.title}</h2>
      {props.detail === undefined ? null : (
        <p className="superworker-oidle-desc"><Said said={props.detail} /></p>
      )}
      {primary === undefined ? null : (
        <div className="superworker-oidle-actions">
          <button type="button" className="superworker-btn is-primary superworker-oidle-cta" disabled={primary.busy === true} onClick={primary.onPress}>
            {primary.glyph === 'start' ? (
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="M4.6 2.8 12.6 8 4.6 13.2Z" fill="currentColor" stroke="none" />
              </svg>
            ) : primary.glyph === 'init' ? (
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            ) : (
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="M6 3.6 3.4 8.7M6 3.6l2.6 5.1" fill="none" stroke="currentColor" strokeWidth="1.1" />
                <circle cx="6" cy="2.7" r="1.3" fill="currentColor" />
                <circle cx="2.9" cy="9.2" r="1.3" fill="currentColor" />
                <circle cx="9.1" cy="9.2" r="1.3" fill="currentColor" />
              </svg>
            )}
            <span>{primary.label}</span>
          </button>
          {props.aside}
        </div>
      )}
      {props.foot === undefined || props.foot === null ? null : (
        <div className="superworker-oidle-foot">{props.foot}</div>
      )}
    </div>
  )
}

/**
 * The standing corner's replacement: the quiet `上次完成` jump the ready and turned-over stages
 * keep at their foot. It carries no time word — a stage does not say how long ago — and it is
 * drawn only when the caller has somewhere to go; a record with no delivered line draws no foot at
 * all rather than a link that leads nowhere.
 */
export function LastDoneLink(props: {
  readonly label: string
  readonly name: string
  readonly aria: string
  readonly onPress: () => void
}): React.ReactElement {
  return (
    <button type="button" className="superworker-oidle-back" aria-label={props.aria} onClick={props.onPress}>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.2" />
        <path d="m5.2 8.2 2 2 4-4.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="superworker-oidle-back-label">{props.label}</span>
      <strong>{props.name}</strong>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <path d="M2.5 8h11M9.5 3.5 14 8l-4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  )
}

/**
 * The corners the cockpit does not claim: the older one-sentence empty stage — a record with no
 * node, one whose named sessions this machine cannot draw — still needs somewhere quiet to say
 * what it is, and this is it, unchanged in shape from the stage it always was.
 */
export function OverviewEmptyStage(props: {
  /** The one sentence, spelled by `words.ts` in the reader's language. */
  readonly said: string
  /** Optional quiet context line (for example when non-node records remain in other tabs). */
  readonly note?: string | undefined
  /** Panel skin preference so the surface follows flow vs plain. */
  readonly skin?: MapStyle | undefined
  /** Optional next move for this empty state. */
  readonly action?: {
    readonly label: string
    readonly primary?: boolean | undefined
    readonly busy?: boolean | undefined
    readonly onPress: () => void
  } | undefined
}): React.ReactElement {
  const glow = props.skin !== 'plain'
  return (
    <div className={`superworker-oempty${glow ? ' is-glow' : ''}`}>
      <svg className="superworker-oempty-mark" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="6" cy="6" r="2.5" />
        <circle cx="18" cy="6" r="2.5" />
        <circle cx="12" cy="18" r="2.5" />
        <path d="M8 7.8 10.6 15.8M16 7.8 13.4 15.8" />
      </svg>
      <p className="superworker-oempty-title">{props.said}</p>
      {props.note === undefined ? null : (
        <p className="superworker-oempty-note">{props.note}</p>
      )}
      {props.action === undefined ? null : (
        <button
          type="button"
          className={`superworker-btn superworker-oempty-act${props.action.primary === true ? ' is-primary' : ''}`}
          disabled={props.action.busy === true}
          onClick={props.action.onPress}
        >
          {props.action.label}
        </button>
      )}
    </div>
  )
}

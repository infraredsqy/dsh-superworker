/**
 * The panel's legacy-directory notice: the card that replaces the whole content area when the
 * workspace still holds only the previous record directory. Nothing was read in that state, and
 * the law "draw nothing that is not there" forbids a row of empty tabs over five empty panes — so
 * this card is the content area: what happened, why nothing is here, and the one way forward. The
 * words arrive already said (`words.ts` spells them from the reading); this component only draws
 * them and carries the one move. The action stands disabled while the call is in flight and comes
 * back after, either way — a landed call opens a session in DSH, a refused one lands on the
 * panel's note line.
 */
import * as React from 'react'
import type { MapStyle } from '../seams/prefs.ts'
import type { LegacyNoticeWords } from '../shared/words.ts'

export function LegacyNotice(props: {
  /** The three words, spelled by `words.ts` in the reader's language. */
  readonly notice: LegacyNoticeWords
  /** Whether the consult call is in flight: the action stands down until it settles. */
  readonly busy: boolean
  /** Temporary button wording while the migration session is opening. */
  readonly busyLabel?: string | undefined
  /** The seat reads only: migration opens a session, so the one move is drawn out, not armed. */
  readonly readonly?: boolean | undefined
  /** Panel skin preference so the surface follows flow vs plain. */
  readonly skin?: MapStyle | undefined
  readonly onConsult: () => void
}): React.ReactElement {
  const glow = props.skin !== 'plain'
  return (
    <div className={`superworker-legacy${glow ? ' is-glow' : ''}`}>
      <div className="superworker-legacy-card">
        <svg className="superworker-legacy-mark" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
          <path d="M3 3v5h5" />
          <path d="M12 7v5l3 2" />
        </svg>
        <h2 className="superworker-legacy-title">{props.notice.title}</h2>
        <p className="superworker-legacy-body">{props.notice.body}</p>
        {props.readonly === true ? null : (
          /* The panel's own secondary action (`superworker-btn`), not a new object: a second spelling
              of one button is where copies start drifting apart. */
          <button type="button" className="superworker-btn" disabled={props.busy} onClick={props.onConsult}>
            {props.busyLabel ?? props.notice.link}
          </button>
        )}
      </div>
    </div>
  )
}

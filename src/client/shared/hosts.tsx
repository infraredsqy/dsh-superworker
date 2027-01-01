/**
 * A host word's mark: the one monochrome glyph a platform draws as, in the
 * panel's own 16-box line vocabulary, plus the unknown word's own first letter.
 *
 * One drawing per platform, consumed wherever a host word needs its identity
 * beside it — the notice stage today, the reading surfaces as they take the
 * host readings up. The marks distinguish one another first (a terminal, an
 * arch, a knot never read as each other), tint by the text's own ink
 * (`currentColor`), so light and dark need no second drawing, and size is the
 * caller's: the same glyph answers at 14 beside a word and smaller inside a row.
 */
import * as React from 'react'
import { hostMarkKind } from './hosts.ts'

/** The three platforms' own glyphs, one `path` set each, drawn in a 16 box. */
const GLYPHS: Readonly<Record<Exclude<ReturnType<typeof hostMarkKind>, 'other'>, React.ReactNode>> = {
  /* The harness: a terminal — the session window this panel's work opens in. */
  dsh: (
    <>
      <rect x="2.2" y="2.8" width="11.6" height="10.4" rx="2" />
      <path d="M5 6.4l2 1.6-2 1.6M8.3 9.6h2.7" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  /* The desktop host: its arch, the mark its own window carries. */
  antigravity: <path d="M8 2.2 13.2 13H9.9L8 9l-1.9 4H2.8L8 2.2Z" strokeLinejoin="round" />,
  /* The second external host: its knot — six petals wound to one ring. */
  codex: (
    <path
      d="M8 2.5Q8.36 7.38 12.76 5.25 8.72 8 12.76 10.75 8.36 8.62 8 13.5 7.64 8.62 3.24 10.75 7.28 8 3.24 5.25 7.64 7.38 8 2.5Z"
      strokeLinejoin="round"
    />
  ),
}

/** The unknown word's own mark: a quiet tile carrying the word's first letter — the record's word, not an invented brand. */
function LetterTile(props: { readonly host: string; readonly size: number }): React.ReactElement {
  const letter = [...props.host.trim()][0] ?? ''
  return (
    <svg viewBox="0 0 16 16" width={props.size} height={props.size} aria-hidden="true" fill="none">
      <rect x="2.2" y="2.8" width="11.6" height="10.4" rx="2" stroke="currentColor" strokeWidth="1.35" />
      {letter === '' ? null : (
        <text x="8" y="11.2" textAnchor="middle" fontSize="8" fontFamily="inherit" fill="currentColor" stroke="none">
          {letter}
        </text>
      )}
    </svg>
  )
}

/** One platform's mark, or an unknown host word's own letter — `aria-hidden`, the caller owns the accessible name. */
export function HostGlyph(props: { readonly host: string | undefined; readonly size?: number | undefined }): React.ReactElement {
  const size = props.size ?? 14
  const kind = hostMarkKind(props.host)
  if (kind === 'other') return <LetterTile host={props.host ?? ''} size={size} />
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
    >
      {GLYPHS[kind]}
    </svg>
  )
}

/**
 * The Quick Start's door: a standing `?` button in the panel header that reopens the tour
 * (`tour.tsx`) whenever the reader wants it back, first run or not.
 *
 * Whether the reader has been shown the tour is not remembered here: it is a panel preference like
 * any other, held in the settings document (`guideSeen`), so the panel keeps one memory that a
 * second store beside it could not match. The legacy hand-over ({@link readLegacyGuideSeen} /
 * {@link clearLegacyGuideSeen}) reads the key an earlier build left behind, writes it into the
 * document, and removes the key only once the document says "seen" — a refused write must not lose
 * the memory on both sides at once.
 *
 * A seat given no preferences source, or a host whose settings service never attached a form, has
 * no memory to consult: it reads as a first run, the tour opens by itself, and an answer given
 * there lives on that screen alone. That is the accepted degradation, and why this file keeps no
 * second memory of its own to paper over it.
 */
import * as React from 'react'
import { useT } from './locale.ts'
import { safeStorage } from './storage.ts'

/** The key an older version kept the quick start's "seen" flag under, before the settings document held it. */
const LEGACY_SEEN_KEY = 'dsh-superworker.guide.seen'

/**
 * What the old key says, **without touching it**: `true` when that build had recorded the guide as
 * seen. The key stays where it is until the settings document states the answer
 * ({@link clearLegacyGuideSeen}) — the answer is read once, written into the document, and the key
 * leaves only then, so a refused write never leaves both sides empty. Storage that cannot be read
 * (a restricted page, no store at all) simply reports "not seen" — the document still answers.
 */
export function readLegacyGuideSeen(): boolean {
  try {
    const storage = safeStorage('localStorage')
    if (storage === null) return false
    return storage.getItem(LEGACY_SEEN_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * Drop the old key: the settings document holds the answer now, and no second channel stands beside
 * it afterwards. Called only once that document says `guideSeen` — so a failed hand-over leaves the
 * old memory where the next mount can still read it.
 */
export function clearLegacyGuideSeen(): void {
  try {
    const storage = safeStorage('localStorage')
    if (storage === null) return
    storage.removeItem(LEGACY_SEEN_KEY)
  } catch {
    /* A store that cannot be written is no memory either: the document is the one that answers. */
  }
}

export function GuideDoor(props: {
  readonly active: boolean
  readonly onPress: () => void
}): React.ReactElement {
  const t = useT()
  const word = t('guide.door')
  return (
    <button
      type="button"
      className="superworker-gear"
      id="superworker-guide-door"
      aria-label={word}
      title={word}
      aria-pressed={props.active}
      onClick={props.onPress}
    >
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" strokeWidth="1.3">
        <circle cx="8" cy="8" r="6.1" stroke="currentColor" />
        <path
          d="M6.25 6.35a1.8 1.8 0 0 1 3.45.65c0 1.05-1.15 1.4-1.55 1.95-.18.24-.15.52-.15.8"
          stroke="currentColor"
          strokeLinecap="round"
        />
        <circle cx="8" cy="11.7" r="0.65" fill="currentColor" />
      </svg>
    </button>
  )
}

/**
 * A host word's identity, judged once: which known platform a record's host
 * spelling names, and whether it names the viewer's own machine.
 *
 * The records may spell a host any way their writer did — the note's `host`
 * travels verbatim (`runHostOf` in the model), and the display side needs one
 * answer to "which platform is this word". The judgment here mirrors the
 * record's own discipline: a host the vocabulary does not spell is not
 * re-spelled into one — it stays "other", carried under its own word, the same
 * honesty the map's brand marks answer an unknown spelling with.
 *
 * The viewer question lives beside it, never inside the readings: asking
 * whether a host is one's own is a question of the machine asking, so the
 * answer cannot stand in any projection that outlives the asking. A switch of
 * viewer re-answers this here and re-answers nothing else — the readings stay,
 * only the display's own/away classification moves.
 */

/** The platforms this panel spells: the harness itself, and the two desktop hosts sessions can be dispatched to. */
export const KNOWN_HOSTS = ['dsh', 'antigravity', 'codex'] as const

/** One known platform, spelled as the record writes it. */
export type KnownHost = (typeof KNOWN_HOSTS)[number]

/** What a host word draws as: a known platform's own mark, or the unknown word's own letter. */
export type HostMarkKind = KnownHost | 'other'

/**
 * Which platform a record's host spelling names, matched the way words match
 * and never by position: trimmed and case-folded, so a record's `"DSH"` and a
 * config's `"dsh"` are one platform. A word outside the vocabulary answers
 * `undefined` — the caller keeps the word itself rather than dressing it as a
 * brand it is not.
 */
export function knownHostOf(host: string | undefined): KnownHost | undefined {
  if (host === undefined) return undefined
  const word = host.trim().toLowerCase()
  return (KNOWN_HOSTS as readonly string[]).includes(word) ? (word as KnownHost) : undefined
}

/** Which mark a host word draws as: a known platform's, or the unknown word's own letter. */
export function hostMarkKind(host: string | undefined): HostMarkKind {
  return knownHostOf(host) ?? 'other'
}

/**
 * Whether a host word names the viewer's own machine, asked and answered here.
 * An absent host is not provably one's own, so it answers `false` — the display
 * reads that as "not classified", never as "away and known to be".
 */
export function isOwnHost(host: string | undefined, viewer: string): boolean {
  if (host === undefined) return false
  return host.trim().toLowerCase() === viewer.trim().toLowerCase()
}

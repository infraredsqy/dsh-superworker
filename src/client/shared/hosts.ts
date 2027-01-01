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

/** The name a platform is written by on the page: the three known platforms keep their own casing, an unknown word stays verbatim. */
export function hostLabel(host: string | undefined): string {
  if (host === undefined) return ''
  const known = knownHostOf(host)
  if (known === 'dsh') return 'DSH'
  if (known === 'antigravity') return 'Antigravity'
  if (known === 'codex') return 'Codex'
  return host.trim()
}

/**
 * The host a node's own configuration states on its node layer, when one was read.
 *
 * The settings reading states the value in force and the layer it came from; only the node layer is
 * this cell's own override — an inherited value names the line or the machine, never this cell. An
 * empty or non-string value is no host, and no entry is no answer.
 */
export function statedNodeHost(entry: { readonly value: unknown; readonly layer: string | null } | undefined): string | undefined {
  if (entry === undefined || entry.layer !== 'node') return undefined
  return typeof entry.value === 'string' && entry.value.trim().length > 0 ? entry.value.trim() : undefined
}

/**
 * Whether a node's own configuration states a local policy other than its host.
 *
 * A node-layer host is already shown by the platform mark on the card, so it does not make the
 * card "configured" on the map's own entry; any other setting stated on the node layer is a real
 * local policy and is merged into that entry as its configured state. Inherited values never count:
 * the settings reading's layer is the fact, and a host-keyed cell's per-host sources carry the same
 * fact where its scalar layer cannot.
 */
export function hasLocalNodePolicy(entries: Readonly<Record<string, {
  readonly layer?: string | null
  readonly sources?: Readonly<Record<string, string>>
}>>): boolean {
  return Object.entries(entries).some(([key, entry]) => key !== 'host' && (
    entry.layer === 'node'
    || Object.values(entry.sources ?? {}).some((layer) => layer === 'node')
  ))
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

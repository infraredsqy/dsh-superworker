/**
 * The one cut a drawn line's text takes: whitespace runs flattened, and a body
 * longer than its limit cut from one end, with any half of a surrogate pair
 * stranded at the cut's edge dropped — half a glyph is never printed.
 *
 * Two drawings cut this way (the live step's tail, the streaming answer's
 * head), and each once carried its own spelling of "flat" and "orphaned"; one
 * helper keeps the two cuts the same cut, judged by the stricter orphan test —
 * a bare low half counts as stranded, not only a high half whose partner was
 * cut away.
 */

/** Whether the cut's first half stands alone: a bare low half, or a high half with no partner after it. */
function orphanedAtHead(cut: string): boolean {
  const first = cut.charCodeAt(0)
  if (first >= 0xdc00 && first <= 0xdfff) return true
  const next = cut.charCodeAt(1)
  return first >= 0xd800 && first <= 0xdbff && !(next >= 0xdc00 && next <= 0xdfff)
}

/** Whether the cut's last half stands alone: a trailing high half, or a bare low half with no partner before it. */
function orphanedAtTail(cut: string): boolean {
  const last = cut.charCodeAt(cut.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) return true
  const before = cut.charCodeAt(cut.length - 2)
  return last >= 0xdc00 && last <= 0xdfff && !(before >= 0xd800 && before <= 0xdbff)
}

/**
 * The text flattened, then cut to the limit: from the head when `from` is
 * `'head'` — the beginning kept, the tail dropped — and from the tail when it
 * is `'tail'`.
 */
export function cutText(full: string, limit: number, from: 'head' | 'tail'): string {
  const flat = full.replace(/\s+/gu, ' ').trim()
  if (flat.length <= limit) return flat
  const cut = from === 'head' ? flat.slice(0, limit) : flat.slice(-limit)
  const orphaned = from === 'head' ? orphanedAtTail(cut) : orphanedAtHead(cut)
  return orphaned ? (from === 'head' ? cut.slice(0, -1) : cut.slice(1)) : cut
}

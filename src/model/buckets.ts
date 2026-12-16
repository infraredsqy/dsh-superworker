/**
 * The Map-of-lists bucket the model's readers pile entries into, with the two
 * appends the readings need spelled apart by name: `append` lands every value,
 * `appendOnce` lands a value once — the one that filters says so in its name,
 * so a piler cannot pick up the filtering without knowing it is there.
 */

/** The bucket a key piles into, made empty first when nobody made it yet. */
export function bucketOf<K, T>(into: Map<K, T[]>, key: K): T[] {
  const held = into.get(key)
  if (held !== undefined) return held
  const fresh: T[] = []
  into.set(key, fresh)
  return fresh
}

/** Append, always: the value joins the bucket even when the same value is already there. */
export function append<K, T>(into: Map<K, T[]>, key: K, value: T): void {
  bucketOf(into, key).push(value)
}

/** Append, once: a value the bucket already holds stays where it is, uncounted twice. */
export function appendOnce<K, T>(into: Map<K, T[]>, key: K, value: T): void {
  const bucket = bucketOf(into, key)
  if (!bucket.includes(value)) bucket.push(value)
}

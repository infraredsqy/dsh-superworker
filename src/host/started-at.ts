/**
 * The seconds-shape moment the cross-host discovery contract pins `startedAt` to, one home for both
 * ends of it: the DSH door writes its own discovery files with it (`inbound-door.ts`), and the
 * Antigravity adapter judges the sidecar's discovery file by the same shape
 * (`antigravity-adapter/sidecar.ts`). One producer, one judge, one shape — a discovery file one
 * side writes is exactly the shape the other side reads, and the contract can no longer drift
 * between the spelling and the check.
 */

/** The seconds shape itself: the ISO calendar fields, no milliseconds, one trailing `Z`. */
export const STARTED_AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/

/** The moment now, in the contract's seconds shape: the producer half of {@link STARTED_AT_PATTERN}. */
export function startedAtNow(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
}

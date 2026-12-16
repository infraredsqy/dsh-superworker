/**
 * The exit for WARNING lines on the tolerant path: close / dispatch hang each line a broken plugin
 * folds into on the **return value** (a module-level WeakMap, the record object itself keeps every
 * byte), and `warningsOf` reads it back out. The frozen surface has no warning channel (the return
 * types may not change), and this is the way to get warnings out to the caller without touching the
 * types.
 */
const warningsByResult = new WeakMap<object, readonly string[]>();

export function warningsOf(result: object): readonly string[] {
  return warningsByResult.get(result) ?? [];
}

/** Hang one result's WARNING lines on the returned record (the write side of the WeakMap). */
export function setWarnings(result: object, warnings: readonly string[]): void {
  warningsByResult.set(result, warnings);
}

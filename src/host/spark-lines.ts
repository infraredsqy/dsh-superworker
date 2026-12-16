/**
 * The lines the panel spells for the spark verbs, built on this side of the
 * boundary.
 *
 * The `spark` verb surface belongs to the plugin folder this package ships
 * (`packages/superworker-core/plugins/spark/`), and a plugin folder imports
 * nothing from the engine. So the three translations from a panel action to a
 * word line live here, next to the panel's write path, instead of in the
 * engine:
 *
 * - `add` is `spark add [--note <note>] -- <title>` — the pool's own verb; the
 *   lock it writes under and the refusal it answers for an empty title are the
 *   plugin's own (`lineChecks`, `withSparksLock`), and this side only composes
 *   the line;
 * - `drop` is `spark drop -- <id>` — the same surface's set-aside verb, which
 *   refuses an unknown id and a second drop by itself;
 * - `done` is `spark done -- <id>` — the surface's verb for an idea finished
 *   outside the pipeline.
 *
 * The title and the id land after `--` on purpose: a value that opens with a
 * dash would otherwise be parsed as a flag, and the reader's words travel
 * verbatim — there is no command line between the panel and the engine for
 * anything to be re-read on the way.
 */

/** What one `spark add` needs: the idea's sentence, and the note when one was written. */
export interface SparkAddLineInput {
  /** The user's own words for the idea: one argv cell, verbatim. */
  readonly title: string
  /** The optional note; an empty string means none was written. */
  readonly note?: string | undefined
}

/**
 * The `spark add` line for one idea: the note flag first, the title after `--`,
 * so the sentence — dash-opening included — is always the positional argument.
 */
export function sparkAddLine(input: SparkAddLineInput): readonly string[] {
  const argv: string[] = ['spark', 'add']
  if (typeof input.note === 'string' && input.note.length > 0) argv.push('--note', input.note)
  argv.push('--', input.title)
  return argv
}

/** The `spark drop` line for one parked idea, by the id the record gave it. */
export function sparkDropLine(id: string): readonly string[] {
  return ['spark', 'drop', '--', id]
}

/** The `spark done` line for one parked idea finished outside the pipeline, by its id. */
export function sparkDoneLine(id: string): readonly string[] {
  return ['spark', 'done', '--', id]
}

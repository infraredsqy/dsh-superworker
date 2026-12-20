/**
 * The verbs: one handler per word, each a thin reading of engine answers into the line a person
 * reads. No record is ever written here — every write goes through the engine handle — and no word
 * has a second implementation elsewhere.
 *
 * The conventions the lines follow: the same field order in a JSON reading, the same two-space
 * indent, the same short id (the first eight characters) when a longer one would only make the line
 * longer.
 *
 * The words live by family under `verbs/` — the pipeline words, the cycle words, the graph words,
 * the settings words, the session words and the standing words — and this module keeps the path
 * every caller imports them from.
 */
export * from './verbs/pipeline';
export * from './verbs/cycle';
export * from './verbs/dag';
export * from './verbs/config';
export * from './verbs/session';
export * from './verbs/standing';

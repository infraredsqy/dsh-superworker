/* The record fixtures the model-side tests share: the one legal default shape of each collection,
 * the moment every fixture record is cut at, and the spelling a record dict takes on the disk. A
 * case's deliberate wreck — a missing field, a strange word, a shape the record should never carry
 * — is made at the call site by breaking fields on the defaults, never by copying a new body here.
 */

/** A record dict as it sits on the disk: two-space JSON with the trailing newline. */
export const json = (value) => JSON.stringify(value, null, 2) + '\n'

/** The moment every fixture record is cut at. */
export const AT = new Date('2026-03-10T12:00:00.000Z')

/** A record at AT: the five collections present and empty unless the case names them. */
export function record(parts = {}) {
  return { nodes: {}, cycles: [], instructions: [], issues: {}, sparks: {}, ...parts, at: parts.at ?? AT }
}

/** A legal default node. */
export function node(fields = {}) {
  return { mode: 'auto', status: 'todo', dependencies: [], ...fields }
}

/** A legal default cycle: the record's own keys, its explicit subgraph among them. */
export function cycle(fields = {}) {
  return { id: 'c1', holding: [], path: [], ...fields }
}

/** A legal default issue in the pool. */
export function issue(fields = {}) {
  return { id: 'i1', title: 'a mismatched criterion', severity: 'P3', status: 'open', discovered: '2026-03-01T00:00:00.000Z', ...fields }
}

/** A legal default instruction. */
export function instruction(fields = {}) {
  return { id: 'i1', text: 'one sentence', scope: 'global', state: 'live', at: '2026-03-10T00:00:00.000Z', ...fields }
}

/** A legal default spark: parked, no association, one moment. */
export function spark(fields = {}) {
  return { id: 's1', title: 'an idea parked for later', note: '', status: 'open', promoted_to: null, created_at: '2026-03-01T00:00:00.000Z', ...fields }
}

/* The readings' map containers carry no borrowed prototype (the host half builds them with
 * Object.create(null)): the assertions pin the own key table, so `own` copies it onto a plain
 * shell — deepStrictEqual would otherwise split hairs over the container's prototype. */
export const own = (map) => ({ ...map })

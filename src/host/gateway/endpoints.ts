/**
 * The gateway's endpoint registration: the table, the stream set, and the
 * marker applied to a method on an instance.
 *
 * Endpoint markers are applied as function calls rather than decorator syntax:
 * this source must load directly under Node (`node --test` reads `.ts` that
 * way) and type stripping does not accept `@Remote(...)`. The registration
 * mechanism is this module's whole face; the gateway class keeps only the
 * assembly and the missing-entry consistency check that walks the prototype
 * after the table has been applied.
 */
import { Remote } from '@deepseek-ai/dsh-typert-protocol'

/**
 * Endpoint table: each method listed here gets an endpoint of the same name; a method on the class missing from this table fails construction on the spot.
 */
export const REMOTE_METHODS: readonly string[] = [
  'read',
  'addInstruction',
  'archiveInstruction',
  'reviveInstruction',
  'removeInstruction',
  'addSpark',
  'dropSpark',
  'doneSpark',
  'readConfig',
  'setConfig',
  'unsetConfig',
  'readLineConfig',
  'setLineConfig',
  'unsetLineConfig',
  'readNodeConfig',
  'setNodeConfig',
  'unsetNodeConfig',
  'readGlobalConfig',
  'setGlobalConfig',
  'unsetGlobalConfig',
  'applyGlobalPreset',
  'resetGlobalConfig',
  'readRoster',
  'readRosterModels',
  'setRosterEntry',
  'removeRosterEntry',
  'setRosterPolicy',
  'backfillProjectPreset',
  'readPluginEvents',
  'dismissPluginEvent',
  'readSessions',
  'openNodeSession',
  'advanceCycle',
  'retryNode',
  'consultMigration',
  'consultRoute',
  'consultConduct',
  'consultUnassigned',
  'consultInit',
  'watch',
]

/**
 * The endpoints that answer as one stream of items rather than one value: the
 * panel's own channel. Every other endpoint is a plain call.
 */
const STREAM_METHODS: ReadonlySet<string> = new Set(['watch'])

/**
 * Attach an endpoint marker to a method on an instance.
 *
 * A standard decorator hands the marker to a construction-phase initializer
 * callback; here that callback is invoked directly with `this` set to the
 * instance, so the marker lands in the same spot on its prototype — the
 * gateway's marker-reading path cannot tell the two apart.
 */
function markRemote(instance: object, method: string, endpoint: string): void {
  const implementation: unknown = Reflect.get(instance, method)
  /**
   * Attach the marker the gateway reads, in the shape the protocol's types allow: a plain name for a
   * call that answers one value, the options form for a stream (the name and `mode: 'stream'` are the
   * two things a stream endpoint adds).
   */
  const decorate = (STREAM_METHODS.has(method)
    ? Remote({ name: endpoint, mode: 'stream' as const })
    : Remote(endpoint)) as unknown as (fn: unknown, context: unknown) => void
  decorate(implementation, {
    kind: 'method',
    name: method,
    private: false,
    static: false,
    addInitializer: (callback: (this: object) => void) => { callback.call(instance) },
  })
}

/**
 * Apply the endpoint table to one gateway instance: every method the table
 * names is marked, and the marked names come back so the caller's own
 * consistency check (a callable method on the class the table does not name)
 * can fail construction instead of staying silent.
 *
 * Markers land on the instance's prototype, which is a class-level side
 * effect: `mark` is idempotent for an identical marker, so a second gateway
 * instance re-applying the same table changes nothing.
 */
export function markRemoteEndpoints(instance: object): Set<string> {
  const registered = new Set<string>()
  for (const method of REMOTE_METHODS) {
    markRemote(instance, method, method)
    registered.add(method)
  }
  return registered
}

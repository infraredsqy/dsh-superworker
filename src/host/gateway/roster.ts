/**
 * The gateway's roster doors: the machine-level routing roster and the live
 * model probes behind it.
 *
 * The roster is the shared machine-level table (the engine's own primitives
 * own its store and its refusals); the hosts come off this half's discovery
 * probe. No door here reads a workspace — the session and root arguments are
 * the wire's, not these answers'.
 */
import {
  readRoster as readRosterOf,
  removeRosterEntry as removeRosterEntryOf,
  ROSTER_MAX_ENTRIES,
  ROSTER_MAX_WIDTH,
  setRosterEntry as setRosterEntryOf,
  setRosterPolicy as setRosterPolicyOf,
} from 'superworker-core'
import type { HostModel, RosterEntry } from 'superworker-core'
import { hostsProbe } from '../hosts-probe.ts'
import type { RecordOutcome } from '../failure.ts'

/**
 * The roster doors, as one object of methods. They carry no instance state —
 * the roster is machine-level and the probe is process-wide — so this factory
 * takes nothing; the shell keeps the shape uniform with the other families.
 */
export function rosterDoors(): {
  readRoster(): Promise<{
    readonly maxEntries: number
    readonly maxWidth: number
    readonly policy: string
    readonly entries: readonly RosterEntry[]
    readonly hosts: readonly string[]
  }>
  readRosterModels(host: string): Promise<{ readonly host: string; readonly supported: boolean; readonly models: readonly HostModel[] }>
  setRosterEntry(host: string, model: string, note: string): Promise<RecordOutcome>
  removeRosterEntry(host: string, model: string): Promise<RecordOutcome>
  setRosterPolicy(policy: string): Promise<RecordOutcome>
} {
  return {
    /** Read the shared machine-level model routing roster and online host names (no `/models` fan-out). */
    async readRoster() {
      const [roster, probed] = await Promise.all([
        readRosterOf(),
        hostsProbe.discover().catch(() => []),
      ])
      const hosts = [...new Set(probed.map((entry) => entry.capability.host))].sort()
      return {
        maxEntries: ROSTER_MAX_ENTRIES,
        maxWidth: ROSTER_MAX_WIDTH,
        policy: roster.policy,
        entries: roster.entries,
        hosts,
      }
    },

    /** Fetch live models for one named online host on demand (never fans out across all hosts). */
    async readRosterModels(host) {
      const wanted = typeof host === 'string' ? host.trim() : ''
      if (wanted.length === 0) return { host: '', supported: false, models: [] }
      const probed = await hostsProbe.discover().catch(() => [])
      const target = probed.find((entry) => entry.capability.host === wanted)
      if (target === undefined) return { host: wanted, supported: false, models: [] }
      const reading = await hostsProbe.fetchModels(target).catch(() => null)
      if (reading === null || !reading.supported) return { host: wanted, supported: false, models: [] }
      return { host: wanted, supported: true, models: reading.models }
    },

    /** Add or replace one `(host, model)` entry in the shared machine-level roster. */
    async setRosterEntry(host, model, note) {
      try {
        await setRosterEntryOf({ host, model, note })
        return { ok: true, text: '' }
      } catch (error) {
        return { ok: false, code: 'tool-refused', detail: error instanceof Error ? error.message : String(error) }
      }
    },

    /** Remove one `(host, model)` entry from the shared machine-level roster. */
    async removeRosterEntry(host, model) {
      try {
        await removeRosterEntryOf({ host, model })
        return { ok: true, text: '' }
      } catch (error) {
        return { ok: false, code: 'tool-refused', detail: error instanceof Error ? error.message : String(error) }
      }
    },

    /** Set, replace, or clear the optional one-line machine-level routing policy. */
    async setRosterPolicy(policy) {
      if (typeof policy !== 'string') {
        return { ok: false, code: 'tool-refused', detail: 'roster policy must be a string' }
      }
      try {
        await setRosterPolicyOf(policy)
        return { ok: true, text: '' }
      } catch (error) {
        return { ok: false, code: 'tool-refused', detail: error instanceof Error ? error.message : String(error) }
      }
    },
  }
}

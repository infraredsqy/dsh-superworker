/**
 * The planned dispatch target: where a cell's next round will open, read off
 * the record's own routing facts.
 *
 * Two questions live on every cell and this layer keeps them apart: the
 * platform its latest round actually ran on is the session note's answer
 * (`readRunHosts` in `sessions.ts`), while the platform its **next** round will
 * open on is a configuration reading — the routing chain's own words, laid
 * node over line over the driving host's switch. A configuration is a
 * destination for a future dispatch; it can never identify an old session, and
 * a finished session can never stand in for a plan.
 *
 * The chain is the engine's own (`host` in the settings declaration): the node
 * layer, then the line's `host` policy, and unset everywhere leaves the driving
 * host in charge. There is no project layer by design — a host choice is this
 * machine's, and the project file travels to machines that may run no such
 * harness. This module consumes that chain's facts; it does not re-decide them.
 *
 * What the facts cannot judge stays `null`: a cell no line colors in nor holds
 * has no dispatch to plan; a cell shared by lines whose answers disagree (or
 * where one line states nothing while the driving switch is unread) has no
 * single answer. `null` is the honest reading of "not judgeable here" — the
 * caller never fills it with a guess.
 */

import type { SuperworkerCycle } from './records.ts'
import type { NodeReading } from './contract.ts'
import { ownersOf } from './reading.ts'

/** The host word a cell's own override states, when it states a usable one; `undefined` when none was read. */
export type NodeHostOverride = string | undefined

/** One judged target: the host word, and the layer of the chain that stated it. */
export interface DispatchTargetReading {
  readonly host: string
  /** `node` is the cell's own override, `cycle` the line's policy, `driving` the driving host standing in for every unset layer. */
  readonly from: 'node' | 'cycle' | 'driving'
}

/** The extras the chain needs beside the record: an override read elsewhere, and the driving host's switch when the caller can read it. */
export interface DispatchChainInputs {
  /** The cell's own override value, when a reader has actually read it; absent stays absent — presence alone names no host. */
  readonly nodeHost?: NodeHostOverride
  /** The driving host's switch, when this side can read it; `undefined` is "cannot say", never a guess at the factory. */
  readonly drivingHost?: string | undefined
}

/** The host word one line's `host` policy states, verbatim; `undefined` when the line states none. */
export function cycleHostOf(cycle: SuperworkerCycle): string | undefined {
  const stated = cycle.policies?.['host']
  return typeof stated === 'string' && stated.trim().length > 0 ? stated : undefined
}

/** The lines' host policies, keyed by line id: the layer of the chain the five records carry whole. */
export function readCycleHosts(cycles: readonly SuperworkerCycle[]): Readonly<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const cycle of cycles) {
    const host = cycleHostOf(cycle)
    /* A line whose record wrote no id cannot be keyed, so its policy cannot enter the map —
       the same discipline the keyed readings above keep: what cannot be named is not guessed. */
    if (host !== undefined && cycle.id !== undefined) out[cycle.id] = host
  }
  return out
}

/**
 * The planned target for one cell, or `null` when the chain cannot judge it.
 *
 * The cell's own override wins when one was read. Otherwise every line the cell
 * belongs to answers (`ownersOf`: the lines coloring it in, plus any holding it
 * now — a hold is a dispatch in progress, and its line is as much an owner as a
 * coloring one), each resolving its own chain leg: its policy, else the driving
 * switch. One answer across all of them is the target; anything else —
 * disagreeing lines, an unanswered line beside an unread switch, no line at
 * all, or no switch to fall back on — is `null`, and the reader is told
 * "unknown" rather than handed one leg's answer as the whole's.
 */
export function dispatchTargetOf(
  node: Pick<NodeReading, 'ownedBy' | 'heldBy'>,
  cycleHosts: Readonly<Record<string, string>>,
  known: DispatchChainInputs = {},
): DispatchTargetReading | null {
  const stated = known.nodeHost
  if (typeof stated === 'string' && stated.trim().length > 0) return { host: stated.trim(), from: 'node' }

  const owners = ownersOf(node)
  if (owners.length === 0) return null
  const driving = known.drivingHost
  const usable = typeof driving === 'string' && driving.trim().length > 0 ? driving.trim() : undefined

  let judged: { readonly host: string; readonly from: 'cycle' | 'driving' } | undefined
  for (const owner of owners) {
    const line = cycleHosts[owner]
    const leg = line !== undefined
      ? { host: line, from: 'cycle' as const }
      : usable !== undefined
        ? { host: usable, from: 'driving' as const }
        : undefined
    if (leg === undefined) return null
    if (judged === undefined) judged = leg
    else if (judged.host !== leg.host) return null
  }
  return judged === undefined ? null : { host: judged.host, from: judged.from }
}

/** The planned target for every cell, keyed by node id: one walk, so the map, the stage, the inspector and the detail read the same answers. */
export function readDispatchTargets(
  nodes: readonly Pick<NodeReading, 'id' | 'ownedBy' | 'heldBy'>[],
  cycleHosts: Readonly<Record<string, string>>,
  known: DispatchChainInputs = {},
): Readonly<Record<string, DispatchTargetReading | null>> {
  const out: Record<string, DispatchTargetReading | null> = {}
  for (const node of nodes) out[node.id] = dispatchTargetOf(node, cycleHosts, known)
  return out
}

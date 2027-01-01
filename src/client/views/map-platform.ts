/**
 * Which platform a map card speaks for, and how loudly.
 *
 * Two records answer two different questions: a cell still waiting for its first round has only a
 * planned dispatch target (the routing chain's own reading), while a cell that has run, is running,
 * waits at a person's gate or was delivered has an actual run platform. Neither answer stands in
 * for the other: a missing planned target stays absent even when an old round ran somewhere, and a
 * missing run host stays absent even when the next dispatch has a plan.
 *
 * The viewer's own machine is never named on a card: the mark exists to point at work that will
 * spend another platform's quota, so an own-host mark is hidden altogether. Only work about to be
 * dispatched or being run on another platform wears the external accent; history (delivered, at a
 * gate, shelved) keeps the quiet secondary ink whatever platform it ran on.
 */
import type { DispatchTargetReading, NodeReading } from '../../model/index.ts'
import { bucketOf } from '../../model/index.ts'
import { hostLabel, isOwnHost } from '../shared/hosts.ts'

export type PlatformKind = 'plan' | 'run'

/** The platform reading one card draws: the word, its display label, whether it is a plan or a run, and whether it is external and pending/running. */
export interface PlatformMark {
  readonly host: string
  readonly label: string
  readonly kind: PlatformKind
  /** An external platform about to be dispatched to or currently running work: the purple accent. */
  readonly away: boolean
}

export interface PlatformInputs {
  /** The platform each cell's latest round ran on, by node id; absent when the record did not name one. */
  readonly runHosts: Readonly<Record<string, string>>
  /** The planned dispatch target per node, judged by the shell from the line policies and driving host; `null` means not judgeable. */
  readonly dispatchTargets: Readonly<Record<string, DispatchTargetReading | null>>
  /** The node-layer host overrides the shell has read; absent when no override was read. */
  readonly nodeHosts?: Readonly<Record<string, string>> | undefined
  /**
   * Node ids whose own config file may state a host but could not be confirmed to state none: the
   * read is still pending, was refused, or the file could not be listed. Their planned target stays
   * unjudged — a wider layer's destination is never borrowed while the narrowest leg is unknown.
   */
  readonly nodeHostUnknown?: ReadonlySet<string> | undefined
  /** The host this panel is viewed from. */
  readonly viewer: string
}

/**
 * The platform one card names, or `null` when it has none to name: a planned cell whose chain
 * cannot judge its target, a planned cell whose own node-layer override is still unknown (so the
 * wider layers may not stand in for it), a run cell whose record wrote no host, and every cell whose
 * platform is the viewer's own machine draw no mark at all.
 */
export function platformOf(node: NodeReading, inputs: PlatformInputs): PlatformMark | null {
  const bucket = bucketOf(node)
  const planned = bucket === 'todo'
  let host: string | undefined
  if (planned) {
    const own = inputs.nodeHosts?.[node.id]
    const stated = typeof own === 'string' && own.trim().length > 0 ? own.trim() : undefined
    if (stated !== undefined) host = stated
    else if (inputs.nodeHostUnknown?.has(node.id) === true) return null
    else host = inputs.dispatchTargets[node.id]?.host
  } else {
    host = inputs.runHosts[node.id]
  }
  if (host === undefined) return null
  const word = host.trim()
  if (word.length === 0) return null
  if (isOwnHost(word, inputs.viewer)) return null
  return {
    host: word,
    label: hostLabel(word),
    kind: planned ? 'plan' : 'run',
    away: planned || (bucket === 'run' && node.running),
  }
}

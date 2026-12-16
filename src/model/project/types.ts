/**
 * The shapes the project's two readers share: what a line looks like once it
 * has been cut at the moment of reading, before any cell's state is out. The
 * line side cuts and fills these, the cell side reads them — one cut, and
 * never a second.
 */
import type { HoldingReading, StepReading } from '../contract.ts'

/** A step on a cycle, together with which node it walked (the step's own fields carry it too; a ready copy is kept here for piling nodes). */
export interface CutStep {
  readonly nodeId: string | null
  readonly reading: StepReading
}

/** A hold on a cycle: which cycle holds, and whom. */
export interface CutHolding {
  readonly cycleId: string
  readonly holding: HoldingReading
}

/** A cycle at that moment, with its derived state and parked nodes filled in once the node readings exist. */
export interface CutCycle {
  readonly id: string
  readonly title: string | undefined
  readonly whenShelved: string | undefined
  /** The subgraph it colors in, in record order; empty when it colored nothing in. */
  readonly nodes: readonly string[]
  /** The explicit pause bit: `cycle pause` put it on. */
  readonly paused: boolean
  readonly holding: readonly CutHolding[]
  readonly path: readonly StepReading[]
  readonly lastStep: StepReading | null
  readonly steps: readonly CutStep[]
}

/**
 * The project reading at that moment: nodes, cycles, and each of the reading
 * columns.
 *
 * This file is the entry and the assembly alone: cut the lines at the moment,
 * read each cell's facts off the cuts, finish the lines with the cells' own
 * verdicts, and lay the whole reading out. The two readings stand in their own
 * modules under `project/` — the cell side (`project/cell.ts`: a node's facts,
 * its state, the gate a person is owed at, the columns the cells sort into)
 * and the line side (`project/line.ts`: a cycle cut at the moment, its holds
 * and steps, its state in the record's own five words), with the shapes both
 * read in `project/types.ts` — and what they export for each other stays off
 * this entry's surface: the export below is exactly the one the model layer
 * has always read.
 */
import type { ProjectReading, RecordsAtMoment } from './contract.ts'
import { readGraph } from './graph.ts'
import { readInstructions } from './instructions.ts'
import { readPool } from './pool.ts'
import { readSparks } from './spark.ts'
import { isAdrift } from './reading.ts'
import { columnsOf, readFacts, readNode } from './project/cell.ts'
import { cutCycle, finishCycle } from './project/line.ts'

/**
 * @throws A TypeError when the input is not a moment: with an unspeakable moment, no word of the reading counts.
 */
export function readProject(input: RecordsAtMoment): ProjectReading {
  const at = input.at
  if (!(at instanceof Date) || Number.isNaN(at.getTime())) {
    throw new TypeError('read at: the input is not a moment')
  }

  const cut = input.cycles.map((cycle) => cutCycle(cycle, at, input.defaultWhenShelved))
  const facts = readFacts(input.nodes, cut, at)
  const nodes = facts.map((item) => readNode(item, at))
  const nodeById = Object.fromEntries(nodes.map((node) => [node.id, node]))
  const cycles = cut.map((item) => finishCycle(item, nodes, nodeById))
  const cycleById = Object.fromEntries(cycles.map((cycle) => [cycle.id, cycle]))
  /* The cells nobody owns: unfinished, and outside every cycle's explicit subgraph and every claim. */
  const unassigned = nodes.filter(isAdrift)

  return {
    at,
    nodes,
    nodeById,
    columns: columnsOf(nodes),
    unassigned,
    cycles,
    cycleById,
    instructions: readInstructions(input.instructions, cycleById, at),
    graph: readGraph(nodes),
    pool: readPool(input.cycles, input.issues, input.poolWeights ?? null, at),
    sparks: readSparks(input.sparks, at),
  }
}

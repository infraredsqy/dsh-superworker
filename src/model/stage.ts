/**
 * The overview's stage reading: which empty state the record says it is in, whether cells are
 * still in hand while no window stands to draw them, and whether the record still holds work
 * that could start.
 *
 * These are projections of the record side — the notes name the sessions, the project reading
 * names the nodes and their running bits — plus one fact the overview reading carries (whether a
 * main window stands at all). Judging them here keeps the panel a drawer: it hands the facts in
 * and takes the answers out, and a fourth empty state fails to compile until it speaks.
 */

/**
 * The stage's other face: the line the record says finished last, and what that one completion
 * was made of. The delivered past is read latest-first wherever this repo reads it; this reading
 * names only the head of that past, as the facts a fresh-completion card is made of — which line,
 * which node it last walked, whose session that was, and what the line's own steps measured.
 */
import type { ProjectReading, StepReading } from './contract.ts'
import { field } from './fields.ts'

/**
 * Which of the overview's empty stages this is: the fact, not the sentence. The three are told
 * apart because they are three different things to know about a workspace — the record holds no
 * node at all, it holds nodes but names no session that ever ran here, or it names sessions and
 * none of them can be drawn right now.
 */
export type StageEmpty = 'no-nodes' | 'no-session' | 'no-window'

/** The facts one stage judgment reads. */
export interface StageInput {
  /**
   * Whether the overview holds a main window this moment; `null` when no overview reading stands
   * yet — no window and no reading are different facts, and neither is an empty state.
   */
  readonly mainWindow: boolean | null
  /** Whether the record's session side has answered on this pass; before it has, an empty notes table is "not read yet", not "no session". */
  readonly sessionsRead: boolean
  /** The record's own nodes; `null` before the first frame lands. */
  readonly nodes: readonly { readonly running: boolean; readonly state: string }[] | null
  /** How many sessions the record's notes name. */
  readonly namedSessions: number
}

/** The stage's answers, drawn once per reading by the panel. */
export interface StageReading {
  /** Which empty stage the overview stands in; `null` while a window stands or the facts are not in yet. */
  readonly empty: StageEmpty | null
  /** Cells the record itself calls in hand while the stage has no window to draw them: the one fact the empty sentence may add. */
  readonly idleInHand: number
  /** Whether the record still holds a node that could ever be worked: the line door's light, and nothing more. */
  readonly runnable: boolean
}

/**
 * Judge the overview's stage from the record. A window standing, or the session side unanswered,
 * is no empty state at all; an empty stage is no nodes, then no named sessions, then sessions
 * nothing here can draw. `idleInHand` counts only on the stage where it means something — the one
 * where the conversations are not here while the record still holds running work — and
 * `runnable` is any cell not yet delivered and not shelved out of the game.
 */
export function readStage(input: StageInput): StageReading {
  const empty: StageEmpty | null = input.mainWindow !== false || !input.sessionsRead
    ? null
    : input.nodes === null || input.nodes.length === 0
      ? 'no-nodes'
      : input.namedSessions === 0
        ? 'no-session'
        : 'no-window'
  return {
    empty,
    idleInHand: empty === 'no-window' && input.nodes !== null
      ? input.nodes.filter((one) => one.running).length
      : 0,
    runnable: input.nodes !== null && input.nodes.some((one) => one.state === 'todo'),
  }
}

/** The line the record says finished last, in the facts a fresh-completion card is made of. */
export interface LastDoneReading {
  /** The line's own id; what the record calls it. */
  readonly cycleId: string
  /** The line's own title, when the record wrote one. */
  readonly cycleTitle?: string
  /** The cell its latest completed step walked; `null` when that step named no cell. */
  readonly lastNodeId: string | null
  /** That cell's own title, when the record wrote one. */
  readonly lastNodeTitle?: string
  /** The session that cell was opened on, carried out when the record itself names one. */
  readonly lastNodeSessionId?: string
  /** How many of the line's walked steps came to rest completed. */
  readonly completedCount: number
  /**
   * What the line's completed steps measured, summed off their own start and end moments; `null`
   * when not one of them carries both — never a `0` that would read as "this took no time".
   */
  readonly elapsedSeconds: number | null
  /**
   * The moment the latest completed step came to rest: this completion's identity. `null` when
   * the record wrote no such moment — and then the completion has no identity to celebrate by.
   */
  readonly endedAt: Date | null
}

/**
 * The delivered line that finished last, or `null` when the record holds no delivered line with a
 * completed step. Among candidates the one whose completion moment stands latest wins; a line the
 * record gave no moment for cannot be placed and stands behind every placed one — the past is
 * read latest-first wherever this repo reads it, and an unplaced line is chosen only when nothing
 * placed exists. Ties keep the record's own order: the first line the record wrote down is the
 * one the past puts first.
 *
 * The last cell is the one the latest placed completed step walked — a step with no end moment
 * took part in the count but cannot be placed, so it is never named the last. Every field the
 * record did not write stays absent: no moment is invented, no session guessed.
 * @param project - The reading at one moment; its cycles, cells and their steps are the whole input.
 */
export function readLastDone(project: ProjectReading): LastDoneReading | null {
  let chosen: LastDoneReading | null = null
  let chosenAt: Date | null = null
  for (const cycle of project.cycles) {
    if (cycle.state !== 'archived') continue
    const done = cycle.path.filter((step) => step.result === 'completed')
    if (done.length === 0) continue
    let endedAt: Date | null = null
    let last: StepReading | null = null
    let seconds: number | null = null
    for (const step of done) {
      if (step.seconds !== null) seconds = (seconds ?? 0) + step.seconds
      const at = step.endedAt
      if (at !== null && (endedAt === null || at.getTime() >= endedAt.getTime())) {
        endedAt = at
        last = step
      }
    }
    const node = last?.node === undefined ? undefined : project.nodeById[last.node]
    const reading: LastDoneReading = {
      cycleId: cycle.id,
      lastNodeId: last?.node ?? null,
      completedCount: done.length,
      elapsedSeconds: seconds,
      endedAt,
      ...field('title', cycle.title),
      ...field('lastNodeTitle', node?.title),
      ...field('lastNodeSessionId', node?.session),
    }
    if (
      chosen === null ||
      (endedAt !== null && (chosenAt === null || endedAt.getTime() > chosenAt.getTime()))
    ) {
      chosen = reading
      chosenAt = endedAt
    }
  }
  return chosen
}

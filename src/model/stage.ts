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

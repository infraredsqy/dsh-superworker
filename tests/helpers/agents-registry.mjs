/* The one agents-registry stand-in the opener's cases share: every create is recorded (the options,
 * the messages handed over) and the agent answers with the identity production reads — `agent.id`
 * (the session the create was given), the one spelling `src/host/seams.ts` and `tool.ts` look at.
 * One copy; a case needing a narrower registry turns faces on here instead of copying the stand-in.
 *
 * Faces, each off unless asked for:
 * - `gate` — every create stops on the promise `gate(record, index)` answers before the open gets
 *   its `{ agent, dispose }`, so a case controls when a create lands and a queue case reads which
 *   seat on the line was taken;
 * - `asksWait` — the agent carries a wait interface that records each ask on `record.waitAsked` and
 *   never answers: a round consulted there would hold the case forever, so the count stays readable
 *   as the proof the open never consulted it;
 * - `recordTools` — the agent carries a `ctx.tools` face that records every registration onto the
 *   record (`registered`, and `sequence` beside the followups), so a case can prove the open never
 *   registers a tool into a session's own scope: the wake includes its tool once, globally, and
 *   adds it per agent through that included source's `set`;
 * - `events` — the agent carries a `session.readEvents()` face answering the given event list, so
 *   a usage reading has a journal to fold.
 */
export function fakeAgents({ gate, asksWait, recordTools, events } = {}) {
  const created = []
  return {
    created,
    registry: {
      create(options) {
        const record = { options, followups: [], registered: [], sequence: [], waitAsked: 0, cancels: [] }
        created.push(record)
        const agent = {
          id: options.sessionId,
          status: 'idle',
          cancel(cause, cancelOptions) {
            record.cancels.push({ cause, options: cancelOptions })
          },
          ...(events === undefined ? {} : { session: { readEvents: async () => events } }),
          ...(recordTools === true
            ? {
                ctx: {
                  tools: {
                    register(definition) {
                      record.registered.push(definition)
                      record.sequence.push('register')
                      return () => {}
                    },
                    /* The inclusion half: a reach the open should never make here either, since the
                     * global inclusion is the wake's business and a session's scope carries no tool
                     * of its own. */
                    include(source) {
                      record.registered.push(source)
                      record.sequence.push('include')
                      return () => {}
                    },
                  },
                },
              }
            : {}),
          followup(message) {
            record.sequence.push('followup')
            record.followups.push(message)
          },
          ...(asksWait === true
            ? {
                whenIdle: () => {
                  record.waitAsked += 1
                  /* A round that never ends: a wait consulted here would hold the case's answer forever. */
                  return new Promise(() => {})
                },
              }
            : {}),
        }
        record.agent = agent
        const held = gate?.(record, created.length - 1) ?? Promise.resolve()
        return held.then(() => ({ agent, dispose: async () => {} }))
      },
      /* The live lookup the in-process verbs read: an agent this registry created is live until
       * the case drops it, the way a real registry's `get` answers. */
      get(id) {
        return created.find((record) => record.options.sessionId === id)?.agent
      },
    },
    /** Take one created agent out of the registry's live set: a session this host no longer holds. */
    drop(id) {
      const at = created.findIndex((record) => record.options.sessionId === id)
      if (at >= 0) created.splice(at, 1)
    },
  }
}

/**
 * The registry this line includes in the host's `ctx.tools`: one tool definition, and the agents
 * that may see it.
 *
 * DSH 0.3 replaced `register(tool, { when })` — a condition the registry asked on every step —
 * with per-agent sets: a registry included through `ctx.tools.include()` keeps its own tool, and
 * each agent inherits it only once the provider adds it for that agent (DSH's own
 * `AgentToolRegistry`, and the `tool-registry-roots` migration guide that prescribes it). So the
 * wake's question — does this agent have a reason to see the tool — is answered when the fact
 * changes (`offer`), not when the step is prepared.
 *
 * The source below is structural on purpose. `include()` takes `Pick<ToolRegistry, 'get' |
 * 'getAll'>`, so these two reads are the whole contract, and this line keeps its distance from the
 * class: a host that reworks the class's internals — as 0.3 did to the registration itself — still
 * answers the same two reads. The semantics mirror `AgentToolRegistry` exactly: the unscoped view
 * lists the tool (so tool order and restrictions can name it, and catalogs list it), while an
 * agent's view lists it only after {@link AgentToolSet.offer} said yes. A preset scope, being no
 * agent, never inherits it — the same answer the host's own class gives.
 */

/** One tool source, as `ctx.tools.include()` reads it: an entry by name, and every entry one scope sees. */
export interface AgentToolSource<Definition> {
  get(name: string, scope?: unknown): Definition | undefined
  getAll(scope?: unknown): readonly Definition[]
}

/** One tool and the agents that may see it. */
export interface AgentToolSet<Definition extends { readonly name: string }> {
  /** What `ctx.tools.include()` receives; it keeps ownership of the definition. */
  readonly source: AgentToolSource<Definition>
  /**
   * Replace whether one agent may see the tool. Idempotent, and keyed by the agent object itself —
   * the same identity the host hands the source as a scope — so a disposed agent's mark goes with
   * it and a re-created session (a new object) starts undeclared.
   */
  offer(agent: object, offered: boolean): void
}

/** Build the set around one definition: the source the host includes, plus the one write. */
export function createAgentToolSet<Definition extends { readonly name: string }>(
  definition: Definition,
): AgentToolSet<Definition> {
  /* A WeakSet, not a Map of name sets: this line offers exactly one name, and the agent object is
   * the only key anything asks with — a mark that outlives its agent would be a leak. */
  const offered = new WeakSet<object>()
  const holds = (scope: unknown): boolean =>
    typeof scope === 'object' && scope !== null && offered.has(scope)
  return {
    source: {
      get(name, scope) {
        if (name !== definition.name) return undefined
        if (scope !== undefined && !holds(scope)) return undefined
        return definition
      },
      getAll(scope) {
        if (scope === undefined) return [definition]
        return holds(scope) ? [definition] : []
      },
    },
    offer(agent, next) {
      if (next) offered.add(agent)
      else offered.delete(agent)
    },
  }
}

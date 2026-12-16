/**
 * Assembly helpers shared by the three entry points (the plugin entry, the settings section, and
 * the two dispatch-center spots): the handful of methods reachable on the DSH plugin context, the
 * warning emitted when assembly goes wrong, and the boilerplate for "mount once the service
 * arrives". Services are awaited with dynamic `ctx.inject([...])` — slots are declared by others
 * at runtime, and registering into an undeclared slot throws at load time — and when unreachable,
 * quietly do nothing: this layer never breaks the plugin's `apply`; every throw inside `wire` is
 * contained in its own layer and leaves only a traceable record.
 */

/** The methods this layer needs from the plugin context. */
export interface ClientContext {
  inject?: (names: readonly string[], callback: (owner: unknown) => void) => unknown
}

/** Slots service: the gateway for registering into slots declared by others. */
export interface SlotsService {
  inject?: (key: string, register: () => unknown) => unknown
  register?: (options: unknown, component: unknown) => unknown
}

/** Context with unmount notification: real Cordis contexts carry `effect`; stand-in contexts do not. */
export interface EffectOwner {
  effect?: (run: () => () => void, name?: string) => unknown
}

/**
 * What one seat's registration states, as the slots service reads it: the slot's own name, and —
 * per seat — the row's sort order and label (with the dictionary the label speaks), the stable key
 * or id the seat is known by, and the hand that produces the props the component mounts with. The
 * service reads these by name; the type is the compile-time fence that keeps a registration from
 * misspelling one of them and shipping a seat the service silently reads past.
 */
export interface SlotSpec {
  /** The slot's own name, as the service declares it. */
  readonly name: string
  /** The seat's id where the service keys registrations by one (the sidebar seat). */
  readonly id?: string
  /** The seat's stable key where the service keys them by a key instead (the main-column seat). */
  readonly key?: string
  /** The row's sort order among the seats of one slot. */
  readonly order?: number
  /** The dictionary namespace the row's label speaks, so the host redraws it on a language switch. */
  readonly locale?: string
  /** The row's label, drawn by the host in the active language. */
  readonly label?: () => string
  /** The props the component mounts with, produced at mount time. */
  readonly inject?: () => unknown
}

/** One warning; an assembly failure must not stay silent. */
export function report(what: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error)
  // eslint-disable-next-line no-console -- assembly failures must leave a traceable record
  console.warn(`dsh-superworker: ${what}：${message}`)
}

/**
 * Wait for the given names to arrive, then hand what arrived to `wire`.
 *
 * `what` is the name this assembly path calls itself: throws inside `wire` and throws from `inject`
 * itself are both reported under it.
 */
export function injectAt(ctx: unknown, names: readonly string[], what: string, wire: (owner: unknown) => void): void {
  const holder = ctx as ClientContext | null | undefined
  if (holder === null || holder === undefined || typeof holder.inject !== 'function') return
  try {
    holder.inject(names, (owner) => {
      try {
        wire(owner)
      } catch (error) {
        report(what, error)
      }
    })
  } catch (error) {
    report(what, error)
  }
}

/**
 * Hang the same registration on the owner's own `effect`: mount it when present (cleanup runs on
 * unmount), run it inline otherwise — a context without `effect` has no one managing unmount for
 * it, and the cleanup would have nowhere to go.
 */
export function serveOn(owner: unknown, serve: () => () => void, name: string): void {
  const effect = (owner as EffectOwner).effect
  if (typeof effect === 'function') effect.call(owner, serve, name)
  else serve()
}

/**
 * Register one seat through the slots service's two-step gateway, with the boilerplate every
 * registration shares: `slots.inject` waits for the slot's declaration, the handed callback then
 * registers, a throw inside the move is reported under `what` and stops at this layer, and the
 * returned withdrawer disposes the registration exactly once — a second call, or a throw on the
 * way out, leaves nothing behind and takes nothing down twice. One call registers one seat; the
 * caller describes the slot and hands the component, and the withdrawer goes to its own effect's
 * cleanup.
 */
export function registerSlot(slots: SlotsService, what: string, slot: string, spec: SlotSpec, component: unknown): () => void {
  let dispose: unknown = null
  const withdraw = (): void => {
    if (dispose === null) return
    const held = dispose
    dispose = null
    try {
      if (typeof held === 'function') held()
    } catch (error) {
      report(`${what} did not withdraw`, error)
    }
  }
  if (typeof slots.inject !== 'function' || typeof slots.register !== 'function') return withdraw
  try {
    dispose = slots.inject(slot, () => slots.register?.(spec, component))
  } catch (error) {
    /* One failing seat must not take its neighbours down: a duplicate registration throws inside
     * the slot registry's notification, where React's own subscription also sits — the throw
     * stops here and only a traceable record remains. */
    dispose = null
    report(`${what} did not register`, error)
  }
  return withdraw
}

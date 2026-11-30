/**
 * The panel's shared launch corner: the round `+` disc on a pane's bottom-right edge, and whatever
 * unfolds out of it.
 *
 * One control, spoken three ways: `当前` unfolds the two session doors (`overview-launch.tsx`),
 * `指令` and `灵感` each unfold their own compact record-one form. Whatever the fold contains
 * stands up over the disc, in the disc's own column, so every version of the corner reads as one
 * object growing out of the thing that was pressed — the motion leaves from the element that
 * triggered it, and nothing here animates a box that was never measured. A press anywhere else
 * folds it back, and the listener lives only while it stands, so a folded corner costs nothing.
 *
 * The fold's content is a render prop rather than a caller-owned boolean: the open state is the
 * corner's own — one disc, one fold — and what each view contributes is what the fold contains
 * and how its own writes close it. The content stays mounted while folded (the CSS holds it
 * invisible and untouchable), so a draft a reader folded away is still there when they come back.
 */
import * as React from 'react'

export function LaunchCorner(props: {
  /** The fold disc's own name, heard by a reader arriving by keyboard. */
  readonly pinLabel: string
  /** Why the disc stands down: a call already out must not be fired a second time. */
  readonly pinDisabled?: boolean | undefined
  /**
   * What the fold contains: the doors, or the pane's own form. Handed the fold — a write that
   * landed closes its own corner with it — and whether the fold stands.
   */
  readonly children: (close: () => void, open: boolean) => React.ReactNode
}): React.ReactElement {
  const [open, setOpen] = React.useState(false)
  const root = React.useRef<HTMLDivElement | null>(null)
  const close = React.useCallback(() => setOpen(false), [])
  /* A press anywhere outside the corner folds it back. */
  React.useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent): void => {
      if (event.target instanceof Node && root.current?.contains(event.target)) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [open])
  return (
    <div ref={root} className={`superworker-ofab${open ? ' is-open' : ''}`}>
      {props.children(close, open)}
      <button
        type="button"
        className="superworker-ofab-pin"
        aria-label={props.pinLabel}
        aria-expanded={open}
        disabled={props.pinDisabled === true}
        onClick={() => setOpen((value) => !value)}
      >
        <svg viewBox="0 0 12 12" width="14" height="14" aria-hidden="true">
          <path d="M6 3.1v5.8M3.1 6h5.8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  )
}

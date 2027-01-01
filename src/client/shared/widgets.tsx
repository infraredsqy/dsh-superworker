/**
 * The widgets shared by the client's panes: a movable split, a foldable section, a segmented
 * control, a count pill, a modal shell, a commit-style input, the shell the floating corner forms
 * draw through, the header door every standing door is drawn through, and the pane shell every
 * view stands in — with the crash guard (`pane-boundary.tsx`) wired into that shell, so a pane's
 * body always draws behind it.
 *
 * Each exists only once: the drag measurement differs in three places, but draggable + keyboard +
 * double-click-to-default is written down in one way; the modal's overlay, Escape, and focus all
 * come from one place, with each pane contributing only its body; every popup's document-level
 * dismissal road (`useDismiss`) and every header door's face (`DoorButton`) are written here; and
 * the pane shell's tab wiring and "no record yet" sentence are stated once for the six views.
 */
import * as React from 'react'
import { UNLIMITED_VALUE } from './config-rows.ts'
import { NOT_ENABLED_WORD } from './constants.ts'
import { useT } from '../seams/locale.ts'
import type { Translate } from '../seams/locale.ts'
import { BucketMark } from './marks.tsx'
import { PaneBoundary } from './pane-boundary.tsx'
import { VIEW_WORDS, type PluggablePluginId } from '../seams/prefs.ts'
import { TOKEN_LEVEL_KEYS, estimateTokenFootprint } from './token-footprint.ts'
import type { ConfigEntry } from '../../host/project-config.ts'

/** The word the row prints for one view — the pane's label, whether or not the row is showing it. */
function paneWord(t: Translate, id: string): string {
  const key = (VIEW_WORDS as Readonly<Record<string, Parameters<Translate>[0]>>)[id]
  return key === undefined ? id : t(key)
}

/**
 * The shell every pane stands in: one tabpanel per view, its `id` derived from the view id the tab
 * row uses, labelled with the view's own word, and the "this workspace has no record yet" sentence
 * in place of the body.
 *
 * The label is the word rather than a reference to the row's element: a view can wait folded under
 * the More menu, and an `aria-labelledby` pointing at an element that is not on the page is worse
 * than no reference at all.
 */
export function PaneFrame(props: {
  readonly id: string
  readonly active: boolean
  readonly noNodes: boolean
  /** Further classes this pane's own sheet selects on, e.g. the map's or the issue pane's. */
  readonly className?: string | undefined
  /** Every pane but the map fills the frame's footprint. */
  readonly fill?: boolean | undefined
  /** An extra region name, for the panes whose head is not the only thing naming them. */
  readonly ariaLabel?: string | undefined
  readonly children?: React.ReactNode
}): React.ReactElement {
  const t = useT()
  return (
    <section
      className={`superworker-pane${props.className === undefined ? '' : ` ${props.className}`}`}
      id={`pane-${props.id}`}
      role="tabpanel"
      aria-label={props.ariaLabel ?? paneWord(t, props.id)}
      data-fill={props.fill === true ? '' : undefined}
      hidden={!props.active}
    >
      {props.noNodes ? <p className="superworker-innone">{t(NOT_ENABLED_WORD)}</p> : (
        /* The pane's body draws behind the crash guard: a pane that cannot be drawn collapses to
         * one sentence in its own place, and the shell — the header, the tab row, the other panes —
         * lives on (`pane-boundary.tsx`). The guard sits inside the section, so a crashed pane
         * keeps its `hidden` and its tab wiring. */
        <PaneBoundary pane={props.id} active={props.active} said={t('panel.crashed')}>
          {props.children}
        </PaneBoundary>
      )}
    </section>
  )
}

/**
 * The submit loop the two floating corner forms share (park an idea, record a sentence): hold the
 * form while the write is in flight, refuse a blank sentence without writing anything, and clear the
 * reader's own fields plus fold the corner back only once the write landed — a refusal leaves the
 * words in place to be revised. What differs between the two forms is only their fields, which stay
 * with each form.
 */
export function useCornerForm(options: {
  readonly filled: boolean
  readonly focus: () => void
  readonly send: () => Promise<boolean>
  readonly clear: () => void
  readonly close: () => void
}): { readonly busy: boolean; readonly submit: () => void } {
  const [busy, setBusy] = React.useState(false)
  const submit = React.useCallback((): void => {
    /* A second submit inside the window would write the same words twice. */
    if (busy) return
    if (!options.filled) {
      options.focus()
      return
    }
    setBusy(true)
    void options.send().then((accepted) => {
      setBusy(false)
      if (!accepted) return
      options.clear()
      options.close()
    })
  }, [busy, options.filled, options.focus, options.send, options.clear, options.close])
  return { busy, submit }
}

/**
 * The floating corner form's shell, written once: the open fold greets the field the caller hands
 * in, the submit loop is the shared one ({@link useCornerForm}), and the foot — cancel beside the
 * submit press, both held while the write is in flight — draws the same way for every corner. The
 * caller brings its own fields through the one child slot (which reads the busy hand and the
 * submit press), the field the fold greets, and the submit press's word; nothing about what a
 * corner says lives here.
 */
export function CornerForm(props: {
  /** Whether the fold stands: the handed-in field is waiting for the reader the moment it does. */
  readonly open: boolean
  /** The corner's own fold: a landed write closes its corner with it. */
  readonly close: () => void
  /** Whether the words in hand would write at all: a blank submit writes nothing and refocuses. */
  readonly filled: boolean
  /** The field the open fold greets and a blank submit calls back to. */
  readonly fieldRef: React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>
  readonly send: () => Promise<boolean>
  /** What a landed write clears, so the words the corner held go with it. */
  readonly clear: () => void
  /** The submit press's word, spelled by the caller off the dictionary. */
  readonly submitWord: string
  readonly children: (hands: { readonly busy: boolean; readonly submit: () => void }) => React.ReactNode
}): React.ReactElement {
  const t = useT()
  React.useEffect(() => {
    if (props.open) props.fieldRef.current?.focus()
  }, [props.open, props.fieldRef])
  const { busy, submit } = useCornerForm({
    filled: props.filled,
    focus: () => props.fieldRef.current?.focus(),
    send: props.send,
    clear: props.clear,
    close: props.close,
  })
  return (
    <form className="superworker-ofab-form superworker-unfold" onSubmit={(event) => { event.preventDefault(); submit() }}>
      {props.children({ busy, submit })}
      <div className="superworker-ofab-foot">
        <button type="button" className="superworker-mini" onClick={props.close} disabled={busy}>{t('common.cancel')}</button>
        <button type="submit" className="superworker-btn" disabled={busy}>{props.submitWord}</button>
      </div>
    </form>
  )
}

/**
 * The press on a whole row: a row of cells is the way into its own conversation, and that activation
 * road is written once here — the role, the tab stop, the accessible name and the two keys. The
 * row's hover title is not the press's: it is a reading, so it rides the shell (`CellRow`'s `title`)
 * and survives a row this machine cannot open.
 *
 * Admission is the caller's (`admitted`): a row whose conversation this machine cannot open takes no
 * role, no focus and no pointer cursor. The road itself is the browser's own `click`, which a mouse,
 * a pen, a finger and a keyboard all end at; Enter and Space answer only when the row itself holds
 * the focus — a press on a control inside the row is that control's, never the row's as well.
 *
 * @param label - The name a screen reader announces for a face whose own text does not name it.
 */
export function useRowPress(options: {
  readonly admitted: boolean
  readonly label?: string | undefined
  readonly press: () => void
}): React.HTMLAttributes<HTMLElement> {
  if (!options.admitted) return {}
  return {
    role: 'button',
    tabIndex: 0,
    ...(options.label === undefined ? {} : { 'aria-label': options.label }),
    onClick: options.press,
    onKeyDown: (event) => {
      if (event.target !== event.currentTarget) return
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      options.press()
    },
  }
}

/**
 * The row shell the board's two drawings stand their cells up in: the state mark, the cell's name, and
 * everything that qualifies it at the right end. `press` is where {@link useRowPress}'s answer rides
 * and `title` is the row's own hover — an assembly the caller reads off the cell
 * ({@link rowTitle}), so the row says its time whether or not it can be pressed: the two drawings'
 * rows are one shell apiece rather than one copy apiece.
 */
export function CellRow(props: {
  readonly id: string
  /** Extra face the row's own bucket earns (the list's quieter title for work not started). */
  readonly extra?: string | undefined
  readonly mark: React.ReactNode
  readonly name: React.ReactNode
  /** The name's own hover: the cell's title and its state, as the reading spells them. */
  readonly hover: string
  /** The row's own hover: the exact moment it speaks of, with the press's word while it is a way in. */
  readonly title: string
  readonly press: React.HTMLAttributes<HTMLElement>
  readonly children?: React.ReactNode
}): React.ReactElement {
  return (
    <div
      className={`superworker-row${props.extra ?? ''}`}
      data-id={props.id}
      title={props.title.length === 0 ? undefined : props.title}
      {...props.press}
    >
      {props.mark}
      <span className="superworker-rowtitle" title={props.hover}>{props.name}</span>
      <span className="superworker-rowfigs">{props.children}</span>
    </div>
  )
}

/**
 * A foldable section: the head switch, its figures row, and the folding state stand once here; the
 * callers contribute only their own head word, their own counts, and the rows under the head.
 * The folded state is controlled — the caller owns it, so a pane that folds by a table of its own
 * keeps that table.
 *
 * The figures row (`figs`) stands at the head's right end; `null` stands none — a reading the
 * caller withdraws while the section is open carries its own class and hides itself.
 *
 * `aside` is a control that stands on the head row but is not the fold: the head's own button stays
 * the fold and the aside renders beside it, so a press on it can never fold the section — the same
 * two-controls-one-row shape the chronicle's entries draw.
 */
export function FoldSection(props: {
  readonly title: React.ReactNode
  /** The head's right end: the counts, already spelled by the caller; `null` stands none. */
  readonly figs?: React.ReactNode
  /** A control beside the fold, about the section rather than its rows; `null` stands none. */
  readonly aside?: React.ReactNode
  readonly folded: boolean
  readonly onToggle: () => void
  readonly children?: React.ReactNode
}): React.ReactElement {
  const head = (
    <button type="button" className="superworker-rowhead" aria-expanded={!props.folded} onClick={props.onToggle}>
      <span className="superworker-rowhead-key">{props.title}</span>
      {props.figs === undefined || props.figs === null ? null : (
        <span className="superworker-rowhead-figs">{props.figs}</span>
      )}
    </button>
  )
  return (
    <section className={`superworker-sec${props.folded ? ' is-folded' : ''}`}>
      {props.aside === undefined || props.aside === null ? head : (
        <div className="superworker-rowhead-bar">
          {head}
          {props.aside}
        </div>
      )}
      {props.children}
    </section>
  )
}

/**
 * The module card's chevron: one drawing for every folded card, the callers' sheets styling the
 * class they hand in.
 */
export function ChevronMark(props: { readonly className: string }): React.ReactElement {
  return (
    <svg
      className={props.className}
      viewBox="0 0 16 16"
      width="12"
      height="12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 4l4 4-4 4" />
    </svg>
  )
}

/**
 * The folded module card's shell, written once: the head press with its guard against a press on a
 * real control, the chevron button with its aria wiring, the `canExpand` gate, and the body
 * container the open state shows. The callers bring their own classes (each page's sheet selects
 * its own), the chevron's face, the head's contents and the body — nothing about what the card
 * says lives here.
 */
export function CollapseCard(props: {
  /** The card's class, as the page's sheet spells it (`superworker-cfgmod`). */
  readonly cardClass: string
  /** The head's class; the shell adds `is-clickable` while the card can expand. */
  readonly headClass: string
  /** The chevron button's class. */
  readonly chevronClass: string
  /** The body's class. */
  readonly bodyClass: string
  /** The face inside the chevron button: the icon while the card can expand, its locked face otherwise. */
  readonly chevronFace: (canExpand: boolean) => React.ReactNode
  /** The chevron button's accessible name: the card's title. */
  readonly chevronLabel: string
  /** Whether the card can fold at all: a locked card takes no press and wears no aria. */
  readonly canExpand: boolean
  /** Whether the card has anything to show when open: the open state adds nothing without it. */
  readonly hasBody: boolean
  /** Extra classes on the card: the page's own states (` is-gated`). */
  readonly cardState?: string
  /** Extra class on a card that cannot expand at all (` is-collapsed-locked`). */
  readonly lockedClass?: string
  /** Attributes the page's own markup hangs on the card (`data-module`, `data-block`). */
  readonly cardData?: Readonly<Record<string, string>>
  /** The body's id, when a page spells its own; the shell makes one otherwise. */
  readonly bodyId?: string | undefined
  /** The head's contents between the chevron and the right end. */
  readonly title: React.ReactNode
  /** The head's right end: the card's own controls, never the fold; the caller wraps its own class. */
  readonly right?: React.ReactNode
  readonly children?: React.ReactNode
}): React.ReactElement {
  const [expanded, setExpanded] = React.useState(false)
  const madeId = React.useId()
  const bodyId = props.bodyId ?? madeId
  const isOpen = props.canExpand && props.hasBody && expanded

  const flip = (): void => {
    if (props.canExpand) setExpanded((open) => !open)
  }
  const onHeadClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (!props.canExpand) return
    const target = event.target as HTMLElement | null
    if (target !== null && target.closest('button, input, select, a, label') !== null) return
    flip()
  }

  return (
    <div
      className={`${props.cardClass}${isOpen ? ' is-open' : ''}${props.cardState ?? ''}${props.canExpand ? '' : props.lockedClass ?? ''}`}
      {...props.cardData}
    >
      <div className={`${props.headClass}${props.canExpand ? ' is-clickable' : ''}`} onClick={onHeadClick}>
        <button
          type="button"
          className={props.chevronClass}
          aria-expanded={props.canExpand ? isOpen : undefined}
          aria-controls={props.canExpand ? bodyId : undefined}
          aria-label={props.chevronLabel}
          disabled={!props.canExpand}
          onClick={flip}
        >
          {props.chevronFace(props.canExpand)}
        </button>
        {props.title}
        {props.right}
      </div>
      {isOpen ? (
        <div className={props.bodyClass} id={bodyId}>
          {props.children}
        </div>
      ) : null}
    </div>
  )
}

/**
 * The lean/full band the three main views share: the two-segment switch, the census pill row, and
 * the rule that the pills follow the pressed segment — what the lean side holds back counts as one
 * merged pill, what `full` puts back shows its own buckets. The callers bring their own words and
 * their own counts; the switch's faces (`pool.lean` / `pool.full`), the `aria-pressed` wiring and
 * the hide-when-zero rule are this band's, so the three views' readings cannot drift apart. The
 * view decides when the band stands at all (nothing to switch in, no band).
 */
export interface BandPill {
  /** The pill's state class (`is-open`, empty for the merged one). */
  readonly cls: string
  readonly n: number
  readonly label: string
}

/**
 * One choice of a segmented control, as the caller spells it: which fact it names, what it prints,
 * and — where a reading offers a choice the page cannot take yet — why it is shut off.
 */
export interface SegOption<T extends string> {
  /** The choice's own handle: what a pick hands back. */
  readonly id: T
  /** The face the segment prints, already spelled by the caller. */
  readonly word: string
  /** The hover word; absent prints no hover. */
  readonly title?: string | undefined
  /** A choice this reading cannot take yet: named, its hover says why, and it takes no press. */
  readonly disabled?: boolean | undefined
  /** The page's own handle on the segment, where a test or another pane knocks on it by id. */
  readonly buttonId?: string | undefined
}

/**
 * The segmented control: one group of segments where exactly the picked one says it is pressed
 * (`superworker-seg` / `superworker-segbtn`, `aria-pressed` carrying the saying), written once
 * here so the band switches — two-way or three-way — cannot drift apart in role, wiring, or face.
 * The callers bring only their own choices and their own words; a group whose wider reading has
 * narrowed every choice away says so the same way (`picked: null`).
 */
export function Seg<T extends string>(props: {
  /** The group's accessible name. */
  readonly ariaLabel: string
  readonly options: readonly SegOption<T>[]
  /** The choice pressed now; `null` stands none. */
  readonly picked: T | null
  readonly onPick: (id: T) => void
}): React.ReactElement {
  return (
    <div className="superworker-seg" role="group" aria-label={props.ariaLabel}>
      {props.options.map((option) => (
        <button
          key={option.id}
          type="button"
          className="superworker-segbtn"
          id={option.buttonId}
          aria-pressed={props.picked === option.id}
          disabled={option.disabled === true}
          title={option.title}
          onClick={() => {
            if (option.disabled === true) return
            props.onPick(option.id)
          }}
        >
          {option.word}
        </button>
      ))}
    </div>
  )
}

export function LeanFullBand(props: {
  /** The view's own extra class on the band (`is-register`, `is-spark`). */
  readonly className?: string | undefined
  /** The switch's group label. */
  readonly ariaLabel: string
  /** The lean segment's hover: what stays on the page. */
  readonly leanTip: string
  /** The full segment's hover: what the switch puts back. */
  readonly fullTip: string
  /** Whether the full segment is the one pressed. */
  readonly full: boolean
  readonly onFull: (full: boolean) => void
  /** The pills while the lean segment holds the page: what is shown, plus the merged rest. */
  readonly leanPills: readonly BandPill[]
  /** The pills while `full` puts everything back: each bucket's own count. */
  readonly fullPills: readonly BandPill[]
  /** Anything between the switch and the counts (the issues pane's gauge). */
  readonly children?: React.ReactNode
}): React.ReactElement {
  const t = useT()
  const pills = props.full ? props.fullPills : props.leanPills
  return (
    <section className={`superworker-band${props.className === undefined ? '' : ` ${props.className}`}`}>
      <Seg<'lean' | 'full'>
        ariaLabel={props.ariaLabel}
        options={[
          { id: 'lean', word: t('pool.lean'), title: props.leanTip },
          { id: 'full', word: t('pool.full'), title: props.fullTip },
        ]}
        picked={props.full ? 'full' : 'lean'}
        onPick={(side) => props.onFull(side === 'full')}
      />
      {props.children}
      <div className="superworker-count">
        {pills.map((pill) => (pill.n > 0 ? <Pill key={pill.label} cls={pill.cls} n={pill.n} label={pill.label} /> : null))}
      </div>
    </section>
  )
}

/**
 * A movable split: pointer dragging, keyboard stepping, double-click-to-default, and the aria value
 * all live in this one file; the three call sites contribute only their own measurement and bounds.
 *
 * Measurement is captured in two gains and one clamp: how much one pointer pixel changes the value
 * (`dragGain`), how much one arrow-key step changes it (`keyGain`, signed — it says which side's
 * edge is being moved); the computed number then passes through the caller's `clamp`. Keyboard is
 * ArrowLeft / ArrowRight for one step, Shift for a big step, Home / End for the two ends.
 */
export function Grip(props: {
  readonly label: string
  readonly value: number
  /** The two ends reported over aria; keyboard Home / End also lands here. */
  readonly min: number
  readonly max: number
  /** The bounds: where the computed value lands — rounding and limits both happen in this hand. */
  readonly clamp: (px: number) => number
  readonly step: number
  /** How much the value changes per pointer pixel; default 1. The settings pair is ±2: one edge moving Δ changes the width by 2Δ with the center fixed. */
  readonly dragGain?: number
  /** How much one arrow-key step changes the value; default 1. */
  readonly keyGain?: number
  /** The big step while Shift is held; two steps when absent. */
  readonly bigStep?: number
  readonly onChange: (px: number) => void
  /** The commit on release and double-click; changes only, no commit, when absent. */
  readonly onCommit?: (px: number) => void
  /** The value a double-click returns to; no double-click move when absent. */
  readonly resetTo?: number
  /** The marker for the drag breath; the issue pool uses it to hang is-dragging on the page. */
  readonly onDragging?: (dragging: boolean) => void
  readonly className?: string
  readonly id?: string
  readonly gripRef?: React.Ref<HTMLDivElement>
}): React.ReactElement {
  const { value, clamp, onChange } = props
  const from = React.useRef(0)
  const base = React.useRef(value)
  return (
    <div
      className={props.className ?? 'superworker-grip'}
      id={props.id}
      ref={props.gripRef}
      role="separator"
      aria-orientation="vertical"
      tabIndex={0}
      aria-label={props.label}
      aria-valuenow={value}
      aria-valuemin={props.min}
      aria-valuemax={props.max}
      onPointerDown={(event) => {
        from.current = event.clientX
        base.current = value
        /* Synthetic events carry no real pointer: failing to capture is not an error — that gesture was never a drag. */
        try {
          event.currentTarget.setPointerCapture(event.pointerId)
        } catch (error) {
          from.current = event.clientX
        }
        props.onDragging?.(true)
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
        const moved = clamp(base.current + (props.dragGain ?? 1) * (event.clientX - from.current))
        if (moved !== value) onChange(moved)
      }}
      onPointerUp={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
        props.onDragging?.(false)
        props.onCommit?.(value)
      }}
      onPointerCancel={() => props.onDragging?.(false)}
      onDoubleClick={() => {
        if (props.resetTo === undefined) return
        onChange(props.resetTo)
        props.onCommit?.(props.resetTo)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Home') {
          event.preventDefault()
          onChange(clamp(props.min))
          return
        }
        if (event.key === 'End') {
          event.preventDefault()
          onChange(clamp(props.max))
          return
        }
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        const pace = event.shiftKey ? (props.bigStep ?? props.step * 2) : props.step
        const toward = event.key === 'ArrowRight' ? 1 : -1
        onChange(clamp(value + (props.keyGain ?? 1) * pace * toward))
      }}
    />
  )
}

/** A count pill: which state, how many. The combined one for uncategorized states carries no empty-state class. */
export function Pill(props: { readonly cls: string; readonly n: number; readonly label: string }): React.ReactElement {
  return (
    <span className="superworker-pill" title={props.label}>
      <i className={`superworker-cell${props.cls.length === 0 ? '' : ` ${props.cls}`}`} />
      <b className="superworker-num">{`× ${String(props.n)}`}</b>
    </span>
  )
}

/** What a floating surface adds to the shared dismissal road, when it differs from the default. */
export interface DismissOptions {
  /** Escape folds the surface too; `true` when absent. */
  readonly escape?: boolean
  /** A press outside the surface folds it; `true` when absent. `false` for a masked dialog, whose
   * overlay click is its own road and whose `isInside` is therefore `null`. */
  readonly away?: boolean
  /** Anything that moves the page under a surface pinned to a measured viewport box folds it too. */
  readonly onScroll?: boolean
  /** Runs before the fold an Escape asked for: the menu that hands focus back to its trigger decides here. */
  readonly onEscape?: (event: KeyboardEvent) => void
  /** The surface's own other keys, riding the same keydown road (the tour's arrows beside Escape). */
  readonly onKey?: (event: KeyboardEvent) => void
}

/**
 * The one document-level dismissal road a floating surface rides: a pointer press outside the
 * surface folds it, Escape folds it, and — when the surface is pinned to a measured box — anything
 * that moves the page under it folds it as well. Every popup once wrote this registration and its
 * cleanup by hand; a surface now declares only whether a target is its own (`isInside`, `null` when
 * it has no outside), how to fold (`onClose`), and which of the defaults it departs from.
 *
 * The listeners live only while the surface stands (`open`), so a folded one costs nothing.
 */
export function useDismiss(
  open: boolean,
  isInside: ((target: EventTarget | null) => boolean) | null,
  onClose: () => void,
  options: DismissOptions = {},
): void {
  const escape = options.escape ?? true
  const away = options.away ?? isInside !== null
  const onScroll = options.onScroll ?? false
  const { onEscape, onKey } = options
  React.useEffect(() => {
    if (!open) return undefined
    const inside = (event: Event): boolean => isInside !== null && isInside(event.target)
    const onPointer = away
      ? (event: PointerEvent): void => { if (!inside(event)) onClose() }
      : undefined
    const key = escape || onKey !== undefined
      ? (event: KeyboardEvent): void => {
        if (event.key !== 'Escape') {
          onKey?.(event)
          return
        }
        onEscape?.(event)
        if (escape) onClose()
      }
      : undefined
    const moved = onScroll
      ? (event: Event): void => { if (!inside(event)) onClose() }
      : undefined
    if (onPointer !== undefined) document.addEventListener('pointerdown', onPointer)
    if (key !== undefined) document.addEventListener('keydown', key)
    if (moved !== undefined) {
      document.addEventListener('scroll', moved, true)
      window.addEventListener('resize', moved)
    }
    return () => {
      if (onPointer !== undefined) document.removeEventListener('pointerdown', onPointer)
      if (key !== undefined) document.removeEventListener('keydown', key)
      if (moved !== undefined) {
        document.removeEventListener('scroll', moved, true)
        window.removeEventListener('resize', moved)
      }
    }
  }, [open, isInside, onClose, escape, away, onScroll, onEscape, onKey])
}

/**
 * One header door: the round button every standing door at the header's right end is drawn
 * through — its accessible name and hover word, the lit mark (`aria-pressed` rather than
 * `aria-selected`: a door is not one of the tab row's stops), and the 16-box glyph in the current
 * ink. Each door brings only its own id, word and icon; the face is written here once, so changing
 * a door's means changing one file.
 */
export function DoorButton(props: {
  /** The door's own id on the page: the tour and the tests knock on it by name. */
  readonly id: string
  /** The door's name, heard by a screen reader and shown on hover. */
  readonly word: string
  /** Lit while the page this door opens is the one standing. */
  readonly active: boolean
  readonly onPress: () => void
  /** The region the door opens (`aria-controls`), when it opens a region of this page. */
  readonly controls?: string | undefined
  /** The door's glyph: a 16-box svg drawn in the current ink. */
  readonly children: React.ReactNode
}): React.ReactElement {
  return (
    <button
      type="button"
      className="superworker-gear"
      id={props.id}
      aria-label={props.word}
      title={props.word}
      aria-pressed={props.active}
      aria-controls={props.controls}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  )
}

/**
 * A modal shell: one click on the overlay closes it, Escape closes it, and focus moves to the
 * shell on the mount beat.
 */
export function ModalShell(props: {
  /** The title row's id: the dialog reports its name by it. */
  readonly labelId: string
  /** The title row's text. */
  readonly name: string
  /** The sentence shown on name hover; no hover attached when absent. */
  readonly nameTitle?: string
  /** Omit the top-right close button when a footer action (e.g. Skip) already serves as the dismiss control. */
  readonly hideClose?: boolean
  /** Further classes applied to `.superworker-modal-panel`. */
  readonly panelClassName?: string | undefined
  /** Omit the standard header row when the modal body supplies its own heading with `labelId`. */
  readonly hideHead?: boolean | undefined
  readonly onClose: () => void
  readonly children: React.ReactNode
}): React.ReactElement {
  const t = useT()
  const { onClose } = props
  const panel = React.useRef<HTMLDivElement | null>(null)
  React.useEffect(() => { panel.current?.focus() }, [])
  useDismiss(true, null, onClose)
  return (
    <div className="superworker-modal" onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div
        className={`superworker-modal-panel${props.panelClassName === undefined ? '' : ` ${props.panelClassName}`}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={props.labelId}
        ref={panel}
        tabIndex={-1}
      >
        {props.hideHead === true ? null : (
          <div className="superworker-modal-head">
            <span className="superworker-modal-name" id={props.labelId} title={props.nameTitle}>{props.name}</span>
            {props.hideClose === true ? null : (
              <button type="button" className="superworker-mini" onClick={onClose}>{t('common.close')}</button>
            )}
          </div>
        )}
        {props.children}
      </div>
    </div>
  )
}

/**
 * A commit-style input: type=number by default (the line's policy fields), type=text for the
 * settings page's unregistered keys; both blur and Enter count as done; typed characters live in
 * the box and yield only when a reading arrives.
 *
 * The box's text must survive a commit: blur and Enter often arrive back to back (focus moving away
 * on the commit beat is routine), and handing over unaccepted characters as empty would make the
 * write side replace a just-recorded entry with "not set". Only when the reading's value changes
 * (written then read back, or changed elsewhere) does the box swap to the reading's copy. The commit
 * rule is the caller's: this file only hands over the trimmed text and reads back whether it was
 * taken — a refused one puts the reading's copy back on the spot, so an invalid number never squats
 * in the box while nothing was written.
 *
 * The "unset" placeholder is spelled from the dictionary like every other word here
 * (`common.unset`), unless the caller states one of its own: a box whose empty state is a value the
 * engine carries says that value's word instead.
 *
 * With `stepper` the box grows hands: a minus and a plus flank it. A press takes one whole step
 * from the box's own value, an empty box lands on the row's floor, and the step commits at once —
 * a refused step puts the reading's copy back. The presses take no tab stop: the keyboard's road
 * stays the box's own ↑/↓, which the word still answers. The press also holds the focus where it is
 * (the mousedown is refused), so an uncommitted word in the box is never raced by a blur-commit
 * between the press and the step.
 */
export function CommitNumberInput(props: {
  /** How the reading's value prints; the box starts from it and returns to it. */
  readonly held: string
  /** The reading has no such value: the box wears is-unset and the placeholder says "unset". */
  readonly unset: boolean
  /** `number` (with the row's floor) unless the caller says otherwise; the settings page's text rows say `text`. */
  readonly type?: 'number' | 'text'
  /**
   * The smallest whole number the native box takes, when the row's floor is not the count's 1 (the
   * review round cap's 0 is a real value: no round at all). Absent means 1; a text box takes none.
   */
  readonly min?: number | undefined
  /**
   * Whole-number rows only. A value that may carry a decimal (the test seconds) or one a reader
   * simply types (the split threshold) stays the plain box — a stepper says "one whole step at a
   * time", and those two rows cannot say it.
   */
  readonly stepper?: boolean | undefined
  /** Handed to the input as-is; the text rows turn the browser's spellcheck off. */
  readonly spellCheck?: boolean
  readonly label: string
  readonly describedBy: string
  /**
   * The reading's marker: once it flips, the box swaps to the reading's copy — unless the reader
   * holds uncommitted words in it, which a page-wide re-read (any other row's write landing mid
   * sentence) must not wipe. The commit ends the edit: accepted or refused, the box follows the
   * reading again.
   */
  readonly revision?: number
  readonly title?: string
  /** The placeholder an unset box wears, when the caller has a more precise word than `common.unset`. */
  readonly placeholder?: string | undefined
  /** Further classes this box's own sheet selects on, e.g. a text row that needs more room than a number. */
  readonly className?: string | undefined
  /** A settings write for this row is settling: keep focus, but take no new input until it lands. */
  readonly pending?: boolean | undefined
  /** Hands the trimmed text over; `true` when it was taken, `false` to put the reading's copy back. */
  readonly onCommit: (text: string) => boolean
}): React.ReactElement {
  const t = useT()
  /* What the box holds while nobody is typing: the reading's text — except on a reading that has no
   * value, which the unset face already says in the placeholder. A number box cannot print the tool's
   * dash at all: the browser refuses the value and says so in the console, and the box then stands
   * there holding something it never drew. */
  const resting = props.unset ? '' : props.held
  const [text, setText] = React.useState(resting)
  /* Words typed but not yet handed over. The state ends at the commit — the one road a reader's
   * words take out of the box — so a re-read that lands while they stand keeps them, and one that
   * lands after a commit brings the reading's copy back, even when that copy reads as it did
   * before (a write the engine answers with the value the box already stood at). */
  const [editing, setEditing] = React.useState(false)
  /* Settle the reading before the field accepts input. A deferred reset on a newly mounted
   * workspace can otherwise overwrite the first keystroke. */
  React.useLayoutEffect(() => { if (!editing) setText(resting) }, [resting, props.revision])
  const commit = (): void => {
    if (props.pending === true) return
    setEditing(false)
    if (props.onCommit(text.trim())) return
    setText(resting)
  }
  const pending = props.pending === true
  const box = (
    <input
      className={
        props.stepper === true && props.type !== 'text'
          ? `superworker-numword${props.unset ? ' is-unset' : ''}${pending ? ' is-pending' : ''}`
          : `superworker-numin${props.unset ? ' is-unset' : ''}${props.className === undefined ? '' : ` ${props.className}`}${pending ? ' is-pending' : ''}`
      }
      type={props.type ?? 'number'}
      min={props.type === 'text' ? undefined : props.min ?? 1}
      spellCheck={props.spellCheck}
      aria-label={props.label}
      aria-describedby={props.describedBy}
      aria-disabled={pending ? true : undefined}
      aria-busy={pending ? true : undefined}
      readOnly={pending ? true : undefined}
      placeholder={props.unset ? props.placeholder ?? t('common.unset') : ''}
      value={text}
      title={props.title}
      onChange={(event) => { setEditing(true); setText(event.target.value) }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        commit()
      }}
    />
  )
  if (props.stepper !== true || props.type === 'text') return box
  const floor = props.min ?? 1
  const stepBy = (delta: 1 | -1): void => {
    if (pending) return
    const typed = text.trim()
    const from = typed.length > 0 && Number.isFinite(Number(typed)) ? Number(typed) : floor - 1
    const next = String(Math.max(floor, from + delta))
    setText(next)
    setEditing(false)
    if (!props.onCommit(next)) setText(resting)
  }
  const hand = (delta: 1 | -1): React.ReactElement => (
    <button
      type="button"
      tabIndex={-1}
      aria-label={t(delta === 1 ? 'common.step-up' : 'common.step-down')}
      aria-disabled={pending ? true : undefined}
      aria-busy={pending ? true : undefined}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => stepBy(delta)}
    >
      <svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true">
        {delta === 1
          ? <path d="M4.5 1v7M1 4.5h7" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          : <path d="M1 4.5h7" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />}
      </svg>
    </button>
  )
  return (
    <span className="superworker-numstep">
      {hand(-1)}
      {box}
      {hand(1)}
    </span>
  )
}

/**
 * The whole-number commit rule the count boxes share, written once: digits only, a safe whole
 * number at the row's floor, and the reading's own copy commits as no change. What an empty box
 * means is the caller's — fall to the floor, take the entry off this layer, or refuse — because
 * the rows genuinely differ there and nothing here invents one.
 */
export function wholeCountCommit(options: {
  readonly typed: string
  /** The reading's own copy: the same value is a no-change commit. */
  readonly held: string
  /** The smallest whole number the row takes. */
  readonly floor: number
  /** What an empty box means on this row; answers whether it was taken. */
  readonly empty: () => boolean
  /** The write for an accepted count. */
  readonly write: (value: string) => void
}): boolean {
  if (options.typed.length === 0) return options.empty()
  if (!/^\d+$/u.test(options.typed)) return false
  const whole = Number(options.typed)
  if (!Number.isSafeInteger(whole) || whole < options.floor) return false
  const value = String(whole)
  if (value === options.held) return true
  options.write(value)
  return true
}

/**
 * The count that wears its states: one pick names the states the row allows — the line's inherit
 * word only where a line stands, the pass state only where 0 is a real answer, the fixed word, and
 * no bound — and the stepped box beside it states the count alone, alive under the fixed word and
 * dead under every other. The pick writes at once, the box keeps its commit beat, and an empty box
 * lands on the floor: no state of the row is a convention a reader has to know, and none of them is
 * a digit they have to type.
 */
export function CountModeInput(props: {
  /** How the reading's value prints: the states and the box both read off it. */
  readonly held: string
  /** The row's own floor: 0 offers the pass state, 1 and up leave it out. The box never steps below 1. */
  readonly floor: number
  /** The pick's word for a stated count, already spelled from the dictionary by the caller. */
  readonly fixedWord: string
  /** The line's way off its layer leads the choices; absent on a page whose layer has no way off. */
  readonly lineInherit?: boolean | undefined
  /** The pick class the standing page gives its selects, so the pair wears that page's own face. */
  readonly pickClass?: string | undefined
  readonly label: string
  readonly describedBy: string
  readonly revision?: number
  /** A settings write for this row is settling: keep focus, but take no new input until it lands. */
  readonly pending?: boolean | undefined
  /** Hands the chosen state or count over; `null` is the line's way off its own layer. */
  readonly write: (value: string | null) => void
}): React.ReactElement {
  const t = useT()
  const boxFloor = Math.max(props.floor, 1)
  const numeric = props.held.length > 0 && Number.isFinite(Number(props.held))
  const pass = props.floor === 0 && numeric && Number(props.held) === 0
  const pending = props.pending === true
  const mode = props.held === UNLIMITED_VALUE ? 'unlimited'
    : pass ? 'pass'
    : props.lineInherit === true && props.held === '' ? 'inherit'
    : 'fixed'
  return (
    <span className="superworker-countmode">
      <span className={props.pickClass ?? 'superworker-pick'}>
        <select
          aria-label={props.label}
          aria-describedby={props.describedBy}
          aria-disabled={pending ? true : undefined}
          aria-busy={pending ? true : undefined}
          value={mode}
          onChange={(event) => {
            if (pending) return
            const next = event.target.value
            if (next === mode) return
            if (next === 'inherit') return props.write(null)
            if (next === 'pass') return props.write('0')
            if (next === 'unlimited') return props.write(UNLIMITED_VALUE)
            props.write(numeric && Number(props.held) >= boxFloor ? String(Number(props.held)) : String(boxFloor))
          }}
        >
          {props.lineInherit === true ? <option value="inherit">{t('config.threshold.inherit')}</option> : null}
          {props.floor === 0 ? <option value="pass">{t('config.count.pass')}</option> : null}
          <option value="fixed">{props.fixedWord}</option>
          <option value="unlimited">{t('config.unlimited')}</option>
        </select>
      </span>
      <fieldset className="superworker-countmode-num" disabled={mode !== 'fixed'}>
        <CommitNumberInput
          held={props.held}
          unset={!numeric}
          min={boxFloor}
          stepper
          placeholder=""
          label={props.label}
          describedBy={props.describedBy}
          {...(props.revision === undefined ? {} : { revision: props.revision })}
          pending={props.pending}
          onCommit={(typed) => wholeCountCommit({
            typed,
            held: props.held,
            floor: boxFloor,
            empty: () => {
              /* An empty box lands on the floor: written when the reading is elsewhere, and put
               * back when the floor already is the reading — either way the box never stands empty. */
              const value = String(boxFloor)
              if (value === props.held) return false
              props.write(value)
              return true
            },
            write: (value) => props.write(value),
          })}
        />
      </fieldset>
    </span>
  )
}

/** One row of the lens list, as the caller lays it out: the record's line, already named and already ordered. */
export interface LensRow {
  /** The record's own handle: what a pick hands back. */
  readonly id: string
  /** The run mark leads the row, the same judgment the view makes about that line. */
  readonly mark?: boolean | undefined
  /** What the row prints: the line's name, per `lineName`. */
  readonly name: string
  /** Hover on the row: the name with the record's handle beside it. */
  readonly hover?: string | undefined
  /** The reading at the row's right end, when the view carries one (the map's cell count). */
  readonly trailing?: string | undefined
  /** The group the row stands in, spelled; a new word opens a labelled group, a separator before it. */
  readonly group?: string | undefined
}

/** The fixed list's preferred width (the sheet's own) and the least room it keeps from the page's edges:
 * an open list stays inside the panel, narrowing below its preferred width only when the panel is narrower. */
const LENS_POP_WIDTH = 296
const LENS_POP_INSET = 8

/**
 * The lens control: the pill that names the line the page in front is reading, and the list it opens
 * to pick another. One primitive for every view that answers "which line am I reading" the same way —
 * the map's field corner and the settings page's line category — so the pill's face, the menu
 * material, and the two closes are stated once.
 *
 * The pill's word answers to a press; the × beside a picked line's name hands the page back (absent
 * where the view has no way back at all). The popover's head and rows are the caller's readings — the
 * map stands its base lenses above its counted list, the settings page its in-progress/archived
 * groups — the control owns the shape, and the list closes on Escape or a press anywhere outside it.
 * A press inside the list is the list's own (a row's pick) and stands: closing under a row's
 * pointerdown would unmount the row before its click could land.
 *
 * `anchor` decides how the list stands. `absolute` hangs it under the pill inside the view's own box
 * (the map's field keeps the list over its drawing). `fixed` pins it to the pill's measured viewport
 * box — the settings page scrolls under the list, and a list anchored to the page would travel with
 * its rows and clip at the scrollport — and folds back on any scroll or resize, since the box it was
 * measured from is then a lie.
 */
export function LensControl(props: {
  /** What the pill says: the line the page reads, or the view's own word for where it stands. */
  readonly label: string
  /** Hover on the pill: the name with the record's handle beside it. */
  readonly hover?: string | undefined
  /** The pill's accessible name. */
  readonly pillAria: string
  /** The list's accessible name. */
  readonly popAria: string
  readonly open: boolean
  readonly onToggle: () => void
  /** The way back to no pick at all; absent where no such hand exists (no × is drawn then). */
  readonly clearTitle?: string | undefined
  readonly onClear?: (() => void) | undefined
  /** The view's own rows above the list; the map's base lenses. The separator below is the control's. */
  readonly head?: React.ReactNode
  readonly rows: readonly LensRow[]
  /** The run mark's word, for the row that wears one. */
  readonly markTitle?: string | undefined
  /** The line the page reads, as one of `rows`' ids. */
  readonly picked: string | null
  readonly onPick: (id: string) => void
  /** How the list stands: `absolute` under the pill (default), or fixed to the pill's viewport box. */
  readonly anchor?: 'absolute' | 'fixed'
  readonly id?: string | undefined
}): React.ReactElement {
  const pill = React.useRef<HTMLButtonElement | null>(null)
  const fixed = props.anchor === 'fixed'
  /* The fixed list's box, measured from the pill on the open beat: measured layout, never an assumed
   * one, and measured afresh every open (the pill moves with its head between opens). The width the
   * sheet gives the list is its preferred width; the page's own room is the ceiling, and the list
   * slides left before it would cross the page's right edge — the panel, never the window, is the
   * box this control lives in. */
  const [stand, setStand] = React.useState<{ readonly top: number; readonly left: number; readonly width: number } | null>(null)
  React.useLayoutEffect(() => {
    if (!props.open || !fixed) {
      setStand(null)
      return
    }
    const el = pill.current
    if (el === null) return
    const r = el.getBoundingClientRect()
    const page = el.closest('.superworker-page')
    const box = page?.getBoundingClientRect() ?? null
    const gap = LENS_POP_INSET
    const width = box === null || !(box.width > 0)
      ? LENS_POP_WIDTH
      : Math.min(LENS_POP_WIDTH, Math.max(0, box.width - gap * 2))
    const left = box === null || !(box.width > 0)
      ? r.left
      : Math.min(Math.max(r.left, box.left + gap), Math.max(box.left + gap, box.right - gap - width))
    setStand({ top: r.bottom + 6, left, width })
  }, [props.open, fixed])
  /* The two closes every open list owes, plus the fixed list's third: anything that moves the page
   * under it — a scroll in any scroller, a window resize — folds it, because the box it was measured
   * from no longer says where the pill is. A scroll inside the list itself is the list's own and
   * stands, the same guard the outside-press keeps. */
  const listInside = React.useCallback((target: EventTarget | null): boolean => {
    const element = target as Element | null
    return element !== null && typeof element.closest === 'function' && element.closest('.superworker-lens') !== null
  }, [])
  useDismiss(props.open, listInside, props.onToggle, { onScroll: fixed })
  /* The list's rows: a new group word opens a labelled group, and a group that has rows above it
   * takes the separator first — one list, read top to bottom, the labels riding where the reading
   * changes. */
  let held: string | null = null
  return (
    <div className="superworker-lens">
      <button
        type="button"
        className="superworker-lens-pill"
        id={props.id}
        ref={pill}
        title={props.hover}
        aria-expanded={props.open}
        aria-label={props.pillAria}
        onClick={props.onToggle}
      >
        {/* The caret is the menu trigger's own mark everywhere on this panel: the pill opens a list
            under itself, so it wears the same one rather than a second drawing for the same act. */}
        <svg className="superworker-lens-caret" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M2.2 3.6 5 6.4l2.8-2.8" />
        </svg>
        <span className="superworker-lens-label">{props.label}</span>
        {/* The × is a pointer's control on the pill's own face — a span, not a button: a button may
            hold no focusable descendant, and the keyboard's way back is the list itself. The press is
            taken whole: a clear must not also open the list. */}
        {props.onClear === undefined ? null : (
          <span
            className="superworker-lens-clear"
            title={props.clearTitle}
            onClick={(event) => {
              event.stopPropagation()
              props.onClear?.()
            }}
          >
            <svg viewBox="0 0 10 10" aria-hidden="true">
              <path d="M2.6 2.6l4.8 4.8M7.4 2.6 2.6 7.4" />
            </svg>
          </span>
        )}
      </button>
      {props.open ? (
        <div
          className="superworker-lens-pop"
          role="region"
          aria-label={props.popAria}
          style={fixed && stand !== null ? { position: 'fixed', top: stand.top, left: stand.left, width: stand.width } : undefined}
        >
          {props.head}
          {props.rows.length === 0 ? null : (
            <React.Fragment>
              {props.head === undefined ? null : <div className="superworker-lens-sep" />}
              <div className="superworker-lens-list">
                {props.rows.map((row, at) => {
                  const fresh = row.group ?? null
                  const leads = fresh !== null && fresh !== held
                  held = fresh
                  return (
                    <React.Fragment key={row.id}>
                      {leads && at > 0 ? <div className="superworker-lens-sep" /> : null}
                      {leads ? <div className="superworker-lens-group">{fresh}</div> : null}
                      <button
                        type="button"
                        className="superworker-lens-item"
                        data-cycle={row.id}
                        title={row.hover}
                        aria-pressed={props.picked === row.id}
                        onClick={() => props.onPick(row.id)}
                      >
                        <span className="superworker-lens-name">
                          {row.mark ? <BucketMark bucket="run" title={props.markTitle} /> : null}
                          <span className="superworker-lens-title">{row.name}</span>
                        </span>
                        {row.trailing === undefined ? null : <b className="superworker-num">{row.trailing}</b>}
                      </button>
                    </React.Fragment>
                  )
                })}
              </div>
            </React.Fragment>
          )}
        </div>
      ) : null}
    </div>
  )
}

/**
 * The token-footprint bar both settings surfaces draw — the same estimate, the same gradient fill,
 * the same four ticks, the same level word, stated once so the two cannot drift. The face's class
 * family comes in from the surface (`face`), because the two pages stand under different roots
 * dressed by different sheets (the settings section ships one of its own, outside the panel's
 * tree); the bar's own class may differ from its face (`bar`) where a sheet names the root apart.
 * Where the bar stands — sticky over a page, or inside a scope band — is the caller's wrapper.
 */
export function TokenFootprintBar(props: {
  /** The class family the drawing sheet dresses the bar's face with: `-label`, `-track`, `-fill`, `-ticks`, `-tick`, `-level` hang off it. */
  readonly face: string
  /** The bar's own class, when the sheet dresses the root apart from the face. */
  readonly bar?: string | undefined
  readonly disabledPlugins: readonly PluggablePluginId[]
  readonly entries: Readonly<Record<string, ConfigEntry>>
}): React.ReactElement {
  const t = useT()
  const footprint = estimateTokenFootprint(props.disabledPlugins, props.entries)
  const fillStyle = { '--superworker-token-pct': `${footprint.pct}%` } as React.CSSProperties
  const face = props.face

  return (
    <div
      className={props.bar ?? face}
      data-level={String(footprint.level)}
      role="status"
      aria-label={t('settings.token.label')}
    >
      <span className={`${face}-label`}>{t('settings.token.label')}</span>
      <div className={`${face}-track`} aria-hidden="true">
        <div className={`${face}-fill`} style={fillStyle} />
        <div className={`${face}-ticks`}>
          <span className={`${face}-tick is-t1`} />
          <span className={`${face}-tick is-t2`} />
          <span className={`${face}-tick is-t3`} />
          <span className={`${face}-tick is-t4`} />
        </div>
      </div>
      <span className={`${face}-level`}>{t(TOKEN_LEVEL_KEYS[footprint.level])}</span>
    </div>
  )
}

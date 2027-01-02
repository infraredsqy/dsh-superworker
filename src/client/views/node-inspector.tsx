/**
 * The map's floating node configuration panel, opened from the field's own 「节点配置」 entry and
 * closed by its head's ×. Reuses the configuration form primitives (`config-form.tsx`) so node
 * overrides, inheritance, plugin routing controls, and reset/inherit actions behave identically;
 * the form itself is the inspector's own flat shape — named fold groups, no cards between them and
 * no counts anywhere. The head carries the panel's 「只看自定义」 press: it folds the inherited
 * rows away, keeps every group title and the parent controls a group needs, and any group peeks
 * open to reach the inherited fields again — the view it borrowed goes back when the filter exits.
 * Completed nodes render read-only. The head is fixed — caption, state, whole title, filter,
 * close — and the form scrolls under it, so the map's camera never moves and the title and the way
 * out stay reachable however long either grows.
 */
import * as React from 'react'
import { bucketOf } from '../../model/index.ts'
import type { SuperworkerConfigReading } from '../../host/project-config.ts'
import type { NodeReading } from '../../model/index.ts'
import type { PanelPort } from '../seams/data.ts'
import { useT } from '../seams/locale.ts'
import type { ConfigRow } from '../shared/config-rows.ts'
import { configPageOf, LOCAL_HOST, rowStatedOn } from '../shared/config-rows.ts'
import {
  configLockKey,
  configLockPrefix,
  FieldHelpContext,
  FoldSection,
  ModuleSections,
  moduleBodyRowsOf,
  Rows,
  type FieldHelp,
  type ModulesFocus,
  type RowWiring,
  type Write,
} from '../shared/config-form.tsx'
import type { Outcome } from '../shared/failure.ts'
import { hostLabel } from '../shared/hosts.ts'
import { HostGlyph } from '../shared/hosts.tsx'
import { BucketMark } from '../shared/marks.tsx'
import { nodeHover, nodeName } from '../shared/nodes.ts'
import type { Load as LoadOf, Note } from '../shared/outcome.ts'
import { inspectorStatusWord } from '../shared/words.ts'
import { useConfigWriteLoop, useNoteLineNotes } from '../shared/config-write-loop.ts'
import type { PanelHost } from './notice.tsx'

type Load = LoadOf<SuperworkerConfigReading>

const EMPTY_DISMISS = (): void => undefined
const EMPTY_EVENTS = [] as const
const EMPTY_DISMISSING: ReadonlySet<string> = new Set<string>()

/**
 * The filter state the reader left the panel with, one panel back: the same node reopened keeps
 * its 「只看自定义」 hold and its peeks; another node or another workspace starts clear. One entry
 * only — switching away resets, so no per-node bookkeeping grows here.
 */
interface FocusKeeps {
  readonly key: string
  readonly focus: boolean
  readonly peeks: readonly string[]
}
let lastFocusKeeps: FocusKeeps | null = null

/**
 * What the map's inspector slot carries, in the one shape the inspector needs to read and write a
 * node's overrides. The slot is declared once by the shell, carried through the board and the map
 * as one field, and spread into the inspector here — a new inspector capability takes its input
 * from this shape instead of a new prop drilled through every layer.
 */
export interface InspectorBundle {
  readonly port: PanelPort
  readonly sessionId: string
  readonly workspaceRoot: string
  readonly host?: PanelHost | undefined
  readonly onNote: React.Dispatch<React.SetStateAction<Note | null>>
  /** The record on screen is a stale snapshot: the panel still reads and draws, and writes nothing. */
  readonly readOnly?: boolean | undefined
}

export interface NodeInspectorProps extends InspectorBundle {
  readonly node: NodeReading
  /** The platform this node's latest round ran on, when the record names one. */
  readonly runHost?: string | undefined
  /** The lines that own this node, on a record where lines are what tell cells apart. */
  readonly ownerNames?: readonly string[] | undefined
  readonly onToggle: () => void
  readonly onRefresh: () => void
  /** The panel's DOM id, so the map's 「节点配置」 entry can name it (`aria-controls`). */
  readonly panelId: string
}

export function NodeInspector(props: NodeInspectorProps): React.ReactElement {
  const { port, sessionId, workspaceRoot, node, runHost, ownerNames, onToggle, onRefresh, onNote } = props
  const panelHost: PanelHost = props.host ?? LOCAL_HOST
  const t = useT()
  const readOnly = node.state === 'completed' || props.readOnly === true
  const bucket = bucketOf(node)
  const notes = useNoteLineNotes(onNote)
  /* The write → read-back → release protocol is the shared loop (`config-write-loop.ts`): this
   * surface's scope key is the node's own lock prefix. */
  const loop = useConfigWriteLoop(notes)
  const [nodeLoad, setNodeLoad] = React.useState<{ readonly nodeId: string; readonly load: Load } | null>(null)
  const [revision, setRevision] = React.useState(0)

  const prefix = configLockPrefix('node', node.id)
  const pendingKeys = React.useMemo((): ReadonlySet<string> => {
    const out = new Set<string>()
    for (const key of loop.pending) {
      if (key.startsWith(prefix)) out.add(key.slice(prefix.length))
    }
    return out
  }, [loop.pending, prefix])

  /* The opener's hand-off: the panel answers the 「节点配置」 entry by putting the keyboard on the
   * close control, so a reader who travelled here by key is already inside the panel the press
   * promised. A pointer's press shows nothing for it — the mark is the engine's own focus-visible. */
  const closeRef = React.useRef<HTMLButtonElement | null>(null)
  React.useEffect(() => {
    closeRef.current?.focus({ preventScroll: true })
  }, [])

  /* The common block's own fold, the reference's one section affordance the module cards don't
   * carry: a group head that folds its rows in place, apart from any module switch. Starts open —
   * the panel opens onto the whole form, and the fold is a reader's move, not a default. */
  const [commonOpen, setCommonOpen] = React.useState(true)

  /* The field help's one open sentence, keyed by the row it belongs to: a press on a field's name
   * opens that field's sentence, and the panel holds one at a time. The reset below rides the
   * subject switch, the row's own unmount clears its own, and nothing here writes. The object the
   * rows hold stays one identity across opens, so a row's keep-alive effect never mistakes an
   * open for its own unmount. */
  const [helpKey, setHelpKey] = React.useState<string | null>(null)
  const helpKeyRef = React.useRef(helpKey)
  helpKeyRef.current = helpKey
  const help = React.useMemo<FieldHelp>(() => ({
    get openKey() { return helpKeyRef.current },
    toggle: (key) => setHelpKey((held) => (held === key ? null : key)),
    closeIf: (key) => setHelpKey((held) => (held === key ? null : held)),
  }), [])

  /* The 「只看自定义」 hold: whether the filter stands, and which group the reader peeked open.
   * A close/open cycle of the same node keeps it; another node or workspace starts clear. */
  const focusKey = `${workspaceRoot}\0${node.id}`
  const [focusHold, setFocusHold] = React.useState<{ key: string; focus: boolean; peeks: ReadonlySet<string> }>(() => {
    if (lastFocusKeeps !== null && lastFocusKeeps.key === focusKey) {
      return { key: lastFocusKeeps.key, focus: lastFocusKeeps.focus, peeks: new Set(lastFocusKeeps.peeks) }
    }
    return { key: focusKey, focus: false, peeks: new Set<string>() }
  })
  /* The reset happens while rendering, the moment the other key is seen: an effect reset let the
   * new node's first frame ride the previous node's filter — a one-frame flash before the full
   * form drew. Adjusting state during render is React's own escape for exactly this. */
  if (focusHold.key !== focusKey) {
    setFocusHold({ key: focusKey, focus: false, peeks: new Set<string>() })
    setHelpKey(null)
  }
  const holdsRef = React.useRef(focusHold)
  React.useEffect(() => { holdsRef.current = focusHold }, [focusHold])
  React.useEffect(() => () => {
    lastFocusKeeps = { key: holdsRef.current.key, focus: holdsRef.current.focus, peeks: [...holdsRef.current.peeks] }
  }, [])

  React.useEffect(() => {
    return loop.read(
      () => port.readNodeConfig(sessionId, workspaceRoot, node.id),
      (next) => setNodeLoad({ nodeId: node.id, load: next }),
      prefix,
    )
  }, [sessionId, workspaceRoot, node.id, port, revision, prefix, loop.read])

  const send = React.useCallback((write: () => Promise<Outcome>, lockKeys: readonly string[]): void => {
    loop.send(write, lockKeys, {
      prefix,
      after: () => setRevision((round) => round + 1),
      landed: onRefresh,
    })
  }, [loop.send, onRefresh, prefix])

  const writeNode = React.useCallback<Write>((key, value, host): void => {
    if (readOnly) return
    send(
      () => value === null
        ? port.unsetNodeConfig(sessionId, workspaceRoot, node.id, key, host ?? '')
        : port.setNodeConfig(sessionId, workspaceRoot, node.id, key, value),
      [configLockKey('node', node.id, key)],
    )
  }, [readOnly, send, port, sessionId, workspaceRoot, node.id])

  const reading = nodeLoad !== null && nodeLoad.nodeId === node.id
    && nodeLoad.load.phase === 'ok' && nodeLoad.load.reading.ok
    ? nodeLoad.load.reading
    : null
  const page = reading === null ? null : configPageOf('node', reading.entries)

  /* The filter's whole diet: the rows this panel draws that hold a value on the node's own layer.
   * A row a closed gate holds out (the kit's knobs while the kit reads off) draws nowhere, so it
   * counts nowhere — and with nothing counted the filter entry itself stands down. */
  const customKeys = React.useMemo((): ReadonlySet<string> => {
    const out = new Set<string>()
    if (page === null || reading === null) return out
    const bodies = moduleBodyRowsOf(page)
    const drawn: readonly ConfigRow[] = [
      ...page.common,
      ...(page.modules.kitSwitch !== null ? [page.modules.kitSwitch] : []),
      ...bodies.kit,
      ...bodies.review,
      ...bodies.general,
    ]
    for (const row of drawn) {
      if (row.gate !== undefined) continue
      if (rowStatedOn(row, reading.entries, 'node', panelHost)) out.add(row.key)
    }
    return out
  }, [page, reading, panelHost])
  const canFilter = customKeys.size > 0
  const focusActive = focusHold.focus && canFilter

  /* The filter borrows the body's scroll and hands it back on the way out — by the reader's own
   * exit, or on its own when the last custom value returns to its parent. The hand-back waits for
   * the layout effect, after the exit's render has put the whole form back: assigning inside the
   * press would write into the filtered view's short scroll and be clamped by the browser's real
   * range (a layout fact jsdom cannot stage — what stays testable is the order: restore lands
   * after commit, exactly the saved value, and only onto the node the filter belongs to). */
  const bodyRef = React.useRef<HTMLDivElement | null>(null)
  const focusReturn = React.useRef<{ key: string; top: number } | null>(null)
  const exitFocus = React.useCallback((): void => {
    setFocusHold((held) => (held.focus ? { ...held, focus: false, peeks: new Set<string>() } : held))
  }, [])
  React.useEffect(() => {
    if (!focusHold.focus || page === null || canFilter) return
    exitFocus()
  }, [focusHold.focus, page, canFilter, exitFocus])
  React.useLayoutEffect(() => {
    if (focusHold.focus) return
    const saved = focusReturn.current
    if (saved === null) return
    focusReturn.current = null
    if (saved.key !== focusKey) return
    const body = bodyRef.current
    if (body !== null) body.scrollTop = saved.top
  }, [focusHold, focusKey])
  const enterFocus = React.useCallback((): void => {
    const body = bodyRef.current
    focusReturn.current = body !== null ? { key: focusKey, top: body.scrollTop } : null
    setFocusHold((held) => ({ ...held, focus: true, peeks: new Set<string>() }))
    if (body !== null) body.scrollTop = 0
  }, [focusKey])
  const flipPeek = React.useCallback((block: string): void => {
    setFocusHold((held) => {
      const peeks = new Set(held.peeks)
      if (peeks.has(block)) peeks.delete(block)
      else peeks.add(block)
      return { ...held, peeks }
    })
  }, [])

  /* While the filter stands, the common block's fold head flips the peek instead — the group
   * opens on its own while it holds a custom row, and the fold the reader left underneath comes
   * back with the filter's exit. Out of the filter, a folded group that holds custom values wears
   * the field's own dot, so the fold hides nothing the reader set here. */
  const commonCustom = page !== null && page.common.some((row) => customKeys.has(row.key))
  const commonOpenNow = focusActive ? focusHold.peeks.has('common') || commonCustom : commonOpen

  const wiring: RowWiring | null = reading === null ? null : {
    entries: reading.entries,
    routes: reading.routes ?? [],
    host: panelHost,
    revision,
    scope: 'node',
    line: null,
    pendingKeys,
    write: writeNode,
    pluginEvents: EMPTY_EVENTS,
    dismissingEvents: EMPTY_DISMISSING,
    onDismissPluginEvent: EMPTY_DISMISS,
    idPrefix: `node-cfg-${node.id}`,
    readOnly,
    nodeBucket: bucket,
  }
  const focus: ModulesFocus | undefined = focusActive
    ? { peeks: focusHold.peeks, onPeek: flipPeek }
    : undefined

  return (
    <aside
      id={props.panelId}
      className={`superworker-inspector${readOnly ? ' is-readonly' : ''}`}
      data-node-id={node.id}
      data-state={bucket}
      aria-label={t('config.node.inspector.title')}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        /* An IME mid-composition holds Escape first: composing the title's search words, say, the
         * key belongs to the editor until the composition ends. */
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
        event.stopPropagation()
        /* The field help is the shallower layer: Escape takes it down first and keeps the panel,
         * and the press that finds nothing open is the panel's own way out. */
        if (helpKey !== null) {
          setHelpKey(null)
          return
        }
        onToggle()
      }}
      onPointerDownCapture={(event) => {
        if (helpKey === null) return
        /* A press outside the open sentence's own row takes the sentence down; the press itself
         * then answers whatever it landed on — a fold, another control, another row's help. */
        const target = event.target as Element | null
        if (target !== null && target.closest('[data-help-open]') !== null) return
        setHelpKey(null)
      }}
    >
      <div className="superworker-inspector-head">
        <div className="superworker-inspector-top">
          <span className="superworker-inspector-caption">{t('config.node.inspector.title')}</span>
          <span className="superworker-inspector-status">
            <BucketMark bucket={bucket} />
            <span className="superworker-inspector-stateword">{inspectorStatusWord(t, node, bucket)}</span>
          </span>
          {readOnly ? <span className="superworker-inspector-ro">{t('config.node.inspector.readonly')}</span> : null}
          {canFilter ? (
            <button
              type="button"
              className="superworker-inspector-focus"
              aria-pressed={focusActive}
              aria-controls={`${props.panelId}-body`}
              title={t(focusActive ? 'config.node.focus.off' : 'config.node.focus.hint')}
              onClick={() => (focusActive ? exitFocus() : enterFocus())}
            >
              <svg viewBox="0 0 15 15" aria-hidden="true">
                {focusActive
                  ? <path d="M2.5 3.5h10M2.5 7.5h6.5M2.5 11.5h4M10.1 9.1l3.4 3.4M13.5 9.1l-3.4 3.4" />
                  : <path d="M2 3.5h11L9.2 8.2v3.8L7 10.7V8.2Z" />}
              </svg>
              {t(focusActive ? 'config.node.focus.off' : 'config.node.focus.on')}
            </button>
          ) : null}
          <button
            type="button"
            ref={closeRef}
            className="superworker-inspector-close"
            aria-label={t('config.node.inspector.collapse')}
            title={t('config.node.inspector.collapse')}
            aria-keyshortcuts="Escape"
            onClick={onToggle}
          >
            <svg viewBox="0 0 15 15" aria-hidden="true">
              <path d="M4 4l7 7M11 4l-7 7" />
            </svg>
          </button>
        </div>
        {/* The card's own name, whole: the head is the one place the title reads without being cut,
         * so it wraps rather than ellipsises, and the map's readout plate keeps the long title while
         * the panel is closed. */}
        <h1 className="superworker-inspector-title" title={nodeHover(node)}>{nodeName(node)}</h1>
        {runHost === undefined && (ownerNames === undefined || ownerNames.length === 0) ? null : (
          <div className="superworker-inspector-facts">
            {runHost === undefined ? null : (
              <span className="superworker-inspector-fact" data-fact="run">
                <HostGlyph host={runHost} size={14} />
                <span>{`${t(bucket === 'todo' ? 'config.node.inspector.lastRun' : 'config.node.inspector.running')} · ${hostLabel(runHost)}`}</span>
              </span>
            )}
            {ownerNames === undefined || ownerNames.length === 0 ? null : (
              <span className="superworker-inspector-fact" data-fact="owners" aria-label={t('config.node.inspector.owners')}>
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <circle cx="5" cy="3.4" r="1.7" />
                  <circle cx="11" cy="8" r="1.7" />
                  <circle cx="5" cy="12.6" r="1.7" />
                  <path d="M5 5.1v5.8M5 8h3.6" />
                </svg>
                <span>{ownerNames.join(' · ')}</span>
              </span>
            )}
          </div>
        )}
      </div>
      <div ref={bodyRef} id={`${props.panelId}-body`} className="superworker-inspector-body" role="region" aria-label={t('config.node.inspector.title')}>
        {/* The form is the subject's, not the panel's: the key remounts it when the panel switches
         * to another node or another workspace, and when the record enters or leaves a stale
         * snapshot, so words typed but not yet committed die with the state they belonged to
         * instead of landing on the next one's row or outliving the record they were read from
         * (the same reset the filter hold below applies to its own state). */}
        {page === null || wiring === null ? null : (
          <FieldHelpContext.Provider value={help}>
            <React.Fragment key={`${focusKey}\0${readOnly ? 'readonly' : 'live'}`}>
            {page.common.length > 0 ? (
              <FoldSection
                block="common"
                name={t('config.section.common')}
                bodyId={`${props.panelId}-common`}
                open={commonOpenNow}
                /* While the filter stands the press carries two meanings `aria-expanded` cannot
                 * tell apart — an open group showing only its custom rows expands to the whole
                 * group, a peeked one folds the inherited rows back. */
                description={focusActive && commonCustom
                  ? t(focusHold.peeks.has('common') ? 'config.node.focus.group.close' : 'config.node.focus.group.open')
                  : undefined}
                onToggle={() => (focusActive ? flipPeek('common') : setCommonOpen((open) => !open))}
                pip={!commonOpenNow && commonCustom}
              >
                <Rows
                  rows={page.common}
                  wiring={wiring}
                  hiddenOf={focusActive && !focusHold.peeks.has('common') ? (row) => !customKeys.has(row.key) : undefined}
                />
              </FoldSection>
            ) : null}
            <ModuleSections page={page} wiring={wiring} focus={focus} idPrefix={props.panelId} />
            </React.Fragment>
          </FieldHelpContext.Provider>
        )}
      </div>
    </aside>
  )
}

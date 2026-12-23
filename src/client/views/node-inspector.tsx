/**
 * The map's floating node configuration panel, opened from the field's own 「节点配置」 entry and
 * closed by its head's ×. Reuses the exact configuration form primitives (`config-form.tsx`) used
 * by `config.tsx` so node overrides, inheritance, plugin routing controls, and reset/inherit
 * actions behave identically. Completed nodes render read-only. The head is fixed — caption,
 * state, whole title, close — and the form scrolls under it, so the map's camera never moves and
 * the title and the way out stay reachable however long either grows.
 */
import * as React from 'react'
import { bucketOf } from '../../model/index.ts'
import type { SuperworkerConfigReading } from '../../host/project-config.ts'
import type { NodeReading } from '../../model/index.ts'
import type { PanelPort } from '../seams/data.ts'
import { useT } from '../seams/locale.ts'
import { configPageOf, LOCAL_HOST } from '../shared/config-rows.ts'
import { configLockKey, configLockPrefix, ModulesSection, Rows, type RowWiring, type Write } from '../shared/config-form.tsx'
import type { Outcome } from '../shared/failure.ts'
import { BucketMark } from '../shared/marks.tsx'
import { nodeHover, nodeName } from '../shared/nodes.ts'
import type { Load as LoadOf, Note } from '../shared/outcome.ts'
import { inspectorStatusWord } from '../shared/words.ts'
import { useConfigWriteLoop, useNoteLineNotes } from '../shared/config-write-loop.ts'
import { ChevronMark } from '../shared/widgets.tsx'
import type { PanelHost } from './notice.tsx'

type Load = LoadOf<SuperworkerConfigReading>

const EMPTY_DISMISS = (): void => undefined
const EMPTY_EVENTS = [] as const
const EMPTY_DISMISSING: ReadonlySet<string> = new Set<string>()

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
}

export interface NodeInspectorProps extends InspectorBundle {
  readonly node: NodeReading
  readonly onToggle: () => void
  readonly onRefresh: () => void
  /** The panel's DOM id, so the map's 「节点配置」 entry can name it (`aria-controls`). */
  readonly panelId: string
}

export function NodeInspector(props: NodeInspectorProps): React.ReactElement {
  const { port, sessionId, workspaceRoot, node, onToggle, onRefresh, onNote } = props
  const panelHost: PanelHost = props.host ?? LOCAL_HOST
  const t = useT()
  const readOnly = node.state === 'completed'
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

  React.useEffect(() => {
    if (sessionId.length === 0) return undefined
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
  }

  return (
    <aside
      id={props.panelId}
      className={`superworker-inspector${readOnly ? ' is-readonly' : ''}`}
      data-node-id={node.id}
      data-state={bucket}
      aria-label={t('config.node.inspector.title')}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        onToggle()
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
          <button
            type="button"
            ref={closeRef}
            className="superworker-inspector-close"
            aria-label={t('config.node.inspector.collapse')}
            title={t('config.node.inspector.collapse')}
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
      </div>
      <div className="superworker-inspector-body" role="region" aria-label={t('config.node.inspector.title')}>
        {page === null || wiring === null ? null : (
          <React.Fragment>
            {page.common.length > 0 ? (
              <section className="superworker-cfgsec" data-block="common">
                <div className="superworker-inspector-fold">
                  <button
                    type="button"
                    className="superworker-inspector-foldhead"
                    aria-expanded={commonOpen}
                    aria-controls={`${props.panelId}-common`}
                    onClick={() => setCommonOpen((open) => !open)}
                  >
                    <ChevronMark className="superworker-inspector-foldchev" />
                    <span className="superworker-cfgsecname">{t('config.section.common')}</span>
                  </button>
                  <span className="superworker-cfgserule" aria-hidden="true" />
                </div>
                {commonOpen ? (
                  <div className="superworker-cfgrows" id={`${props.panelId}-common`}>
                    <Rows rows={page.common} wiring={wiring} />
                  </div>
                ) : null}
              </section>
            ) : null}
            <ModulesSection page={page} wiring={wiring} />
          </React.Fragment>
        )}
      </div>
    </aside>
  )
}

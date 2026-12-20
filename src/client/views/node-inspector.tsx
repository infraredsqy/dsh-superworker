/**
 * Right-side collapsible node configuration inspector mounted over the map canvas.
 *
 * Reuses the exact configuration form primitives (`config-form.tsx`) used by `config.tsx` so
 * node overrides, inheritance, plugin routing controls, and reset/inherit actions behave identically.
 * Completed nodes render read-only. Collapsing folds the body back into its anchored header so the
 * surrounding map canvas never shifts or reflows.
 */
import * as React from 'react'
import type { SuperworkerConfigReading } from '../../host/project-config.ts'
import type { NodeReading } from '../../model/index.ts'
import type { PanelPort } from '../seams/data.ts'
import { useT } from '../seams/locale.ts'
import { configPageOf, LOCAL_HOST } from '../shared/config-rows.ts'
import { configLockKey, configLockPrefix, ModulesSection, Section, type RowWiring, type Write } from '../shared/config-form.tsx'
import type { Outcome } from '../shared/failure.ts'
import { nodeHover, nodeName } from '../shared/nodes.ts'
import type { Load as LoadOf, Note } from '../shared/outcome.ts'
import { ChevronMark } from '../shared/widgets.tsx'
import { useConfigWriteLoop, useNoteLineNotes } from '../shared/config-write-loop.ts'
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
  readonly hasOverride: boolean
  readonly open: boolean
  readonly onToggle: () => void
  readonly onRefresh: () => void
}

export function NodeInspector(props: NodeInspectorProps): React.ReactElement {
  const { port, sessionId, workspaceRoot, node, open, onToggle, onRefresh, onNote } = props
  const panelHost: PanelHost = props.host ?? LOCAL_HOST
  const t = useT()
  const readOnly = node.state === 'completed'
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

  React.useEffect(() => {
    if (!open || sessionId.length === 0) return undefined
    return loop.read(
      () => port.readNodeConfig(sessionId, workspaceRoot, node.id),
      (next) => setNodeLoad({ nodeId: node.id, load: next }),
      prefix,
    )
  }, [open, sessionId, workspaceRoot, node.id, port, revision, prefix, loop.read])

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
      className={`superworker-inspector${open ? ' is-open' : ''}${readOnly ? ' is-readonly' : ''}`}
      data-node-id={node.id}
      aria-label={t('config.node.inspector.title')}
    >
      <div className="superworker-inspector-head">
        <button
          type="button"
          className="superworker-inspector-toggle"
          aria-expanded={open}
          aria-label={t(open ? 'config.node.inspector.collapse' : 'config.node.inspector.open')}
          title={nodeHover(node)}
          onClick={onToggle}
        >
          <ChevronMark className="superworker-inspector-chevron" />
          <span className="superworker-inspector-name">{nodeName(node)}</span>
          {props.hasOverride ? (
            <span
              className="superworker-mnode-override"
              title={t('config.node.override.badge')}
              aria-label={t('config.node.override.badge')}
            />
          ) : null}
          {readOnly ? <span className="superworker-inspector-ro">{t('config.node.inspector.readonly')}</span> : null}
        </button>
      </div>
      {open ? (
        <div className="superworker-inspector-body" role="region" aria-label={t('config.node.inspector.title')}>
          {page === null || wiring === null ? null : (
            <React.Fragment>
              {page.common.length > 0 ? (
                <Section
                  block="common"
                  title={t('config.section.common')}
                  rows={page.common}
                  wiring={wiring}
                />
              ) : null}
              <ModulesSection page={page} wiring={wiring} />
            </React.Fragment>
          )}
        </div>
      ) : null}
    </aside>
  )
}

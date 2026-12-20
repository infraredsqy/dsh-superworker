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
import { failureOf, type Outcome } from '../shared/failure.ts'
import { nodeHover, nodeName } from '../shared/nodes.ts'
import { writeToNote, type Load as LoadOf, type Note } from '../shared/outcome.ts'
import { ChevronMark } from '../shared/widgets.tsx'
import { useWriteLocks, useWriteReadback } from '../shared/write-locks.ts'
import type { PanelHost } from './notice.tsx'

type Load = LoadOf<SuperworkerConfigReading>

const EMPTY_DISMISS = (): void => undefined
const EMPTY_EVENTS = [] as const
const EMPTY_DISMISSING: ReadonlySet<string> = new Set<string>()

export interface NodeInspectorProps {
  readonly port: PanelPort
  readonly sessionId: string
  readonly workspaceRoot: string
  readonly host?: PanelHost | undefined
  readonly node: NodeReading
  readonly hasOverride: boolean
  readonly open: boolean
  readonly onToggle: () => void
  readonly onRefresh: () => void
  readonly onNote: React.Dispatch<React.SetStateAction<Note | null>>
}

export function NodeInspector(props: NodeInspectorProps): React.ReactElement {
  const { port, sessionId, workspaceRoot, node, open, onToggle, onRefresh, onNote } = props
  const panelHost: PanelHost = props.host ?? LOCAL_HOST
  const t = useT()
  const readOnly = node.state === 'completed'
  const locks = useWriteLocks()
  const readback = useWriteReadback(locks)
  const [nodeLoad, setNodeLoad] = React.useState<{ readonly nodeId: string; readonly load: Load } | null>(null)
  const [revision, setRevision] = React.useState(0)

  const prefix = configLockPrefix('node', node.id)
  const pendingKeys = React.useMemo((): ReadonlySet<string> => {
    const out = new Set<string>()
    for (const key of locks.pending) {
      if (key.startsWith(prefix)) out.add(key.slice(prefix.length))
    }
    return out
  }, [locks.pending, prefix])

  const speak = React.useRef(onNote)
  React.useEffect(() => { speak.current = onNote }, [onNote])
  const note = React.useCallback((next: Note | null | ((held: Note | null) => Note | null)): void => {
    speak.current(next)
  }, [])
  const said = React.useRef<{ readonly who: 'read' | 'write'; readonly note: Note } | null>(null)

  React.useEffect(() => {
    if (!open || sessionId.length === 0) return undefined
    let live = true
    const startedAt = readback.startedAt()
    port.readNodeConfig(sessionId, workspaceRoot, node.id).then(
      (reading) => {
        if (!live) return
        setNodeLoad({ nodeId: node.id, load: { phase: 'ok', reading } })
        if (reading.ok) {
          readback.settle(prefix, startedAt)
          const held = said.current
          if (held !== null && held.who === 'read') {
            said.current = null
            note((onLine) => (onLine === held.note ? null : onLine))
          }
        } else {
          said.current = { who: 'read', note: { kind: 'failure', failure: reading.refusal ?? { code: 'config-unreadable' } } }
          note(said.current.note)
        }
      },
      (error: unknown) => {
        if (!live) return
        setNodeLoad({ nodeId: node.id, load: { phase: 'failed', failure: failureOf(error) } })
      },
    )
    return () => { live = false }
  }, [open, sessionId, workspaceRoot, node.id, port, revision, prefix, readback, note])

  const afterWrite = React.useCallback((left: Note | null): void => {
    if (left === null) {
      const held = said.current
      said.current = null
      if (held !== null) note((onLine) => (onLine === held.note ? null : onLine))
      return
    }
    said.current = left.kind === 'failure' ? { who: 'write', note: left } : null
    note(left)
  }, [note])

  const send = React.useCallback((write: () => Promise<Outcome>, lockKeys: readonly string[]): void => {
    let token: number | null = null
    token = locks.start(lockKeys, () => {
      if (token !== null) readback.forget(token)
      afterWrite({ kind: 'failure', failure: { code: 'config-write-failed' } })
    })
    if (token === null) return
    void writeToNote(write, {
      note: afterWrite,
      after: (landed) => {
        if (landed) {
          readback.arm(token, prefix)
          onRefresh()
        } else {
          locks.release(token)
        }
        setRevision((round) => round + 1)
      },
    })
  }, [afterWrite, locks.release, locks.start, onRefresh, prefix, readback])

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

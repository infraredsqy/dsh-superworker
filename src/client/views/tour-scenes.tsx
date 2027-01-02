/**
 * The tour card's stage: the eight sections drawn above its words, in the class names `tour.css`
 * carries. Screens 5–7 draw V15's two-row shell (never the retired 3rd row or corner `+` launcher).
 * Screen 8's conversation is a timeline, so it is the one that keeps state.
 */
import * as React from 'react'
import { ROUTE_SKILL } from '../shared/constants.ts'
import { useT } from '../seams/locale.ts'
import { CheckGlyph } from '../shared/marks.tsx'
import type { WordKey } from '../locales/index.ts'
import type { PanelHost } from './notice.tsx'
import type { GuideGlobalStatus } from './panel-guide.tsx'
import { PresetPicker } from './preset-picker.tsx'

/** Where one screen stands: in front, just left behind, or waiting off to one side. */
export type SceneState = 'on' | 'past' | 'off'

/** One screen's class list: the shared frame name, its own screen name, and its standing. */
function sceneClass(screen: string, state: SceneState): string {
  if (state === 'off') return `superworker-tour-scene ${screen}`
  return `superworker-tour-scene ${screen} ${state === 'on' ? 'is-on' : 'is-past'}`
}

/** Shared V15 two-row mini header for tour screens 5–7. */
function TourMiniShell(props: {
  readonly active: 'overview' | 'nodes' | 'wins'
  readonly showPipeline?: boolean | undefined
  readonly swapToWins?: boolean | undefined
  readonly tools?: React.ReactNode
}): React.ReactElement {
  const t = useT()
  return (
    <div className={`superworker-tour-mini-head${props.swapToWins ? ' is-swap-wins' : ''}`}>
      <div className="superworker-tour-mini-top">
        <span className="superworker-tour-mini-brand">{t('brand.mark')}</span>
        <span className="superworker-tour-mini-ws">{t('tour.stage.mini.workspace')}</span>
        {props.showPipeline ? (
          <span className="superworker-tour-mini-pipe">{t('tour.stage.mini.pipeline')}</span>
        ) : null}
        <div className="superworker-tour-mini-icons">
          <i></i><i></i><i></i>
        </div>
      </div>
      <div className="superworker-tour-mini-nav">
        <div className="superworker-tour-mini-tabs">
          <span className={props.active === 'overview' ? 'is-focus' : undefined}>{t('view.overview')}</span>
          <span className={props.active === 'nodes' ? 'is-focus is-nodes-tab' : undefined}>{t('view.nodes')}</span>
          <span className={props.swapToWins ? 'is-wins-tab' : props.active === 'wins' ? 'is-focus' : undefined}>{t('view.wins')}</span>
          <span>{t('tabs.more')}{' ▾'}</span>
        </div>
        {props.tools !== undefined ? (
          <div className="superworker-tour-mini-tools">{props.tools}</div>
        ) : null}
      </div>
    </div>
  )
}

/** Screen 2 — the idea, the plan it becomes, and the one point where a person decides. */
export function TourSceneWelcome(props: { readonly state: SceneState }): React.ReactElement {
  const t = useT()
  return (
    <section className={sceneClass('superworker-tour-s1', props.state)} aria-hidden="true">
      <div className="superworker-tour-s1-glow"></div>
      <svg className="superworker-tour-s1-star" viewBox="0 0 12 12" width="10" height="10"><path d="M6 1L7.2 4.8L11 6L7.2 7.2L6 11L4.8 7.2L1 6L4.8 4.8Z" fill="currentColor" /></svg>
      <svg className="superworker-tour-s1-star" viewBox="0 0 12 12" width="8" height="8"><path d="M6 1L7.2 4.8L11 6L7.2 7.2L6 11L4.8 7.2L1 6L4.8 4.8Z" fill="currentColor" /></svg>
      <svg className="superworker-tour-s1-star" viewBox="0 0 12 12" width="11" height="11"><path d="M6 1L7.2 4.8L11 6L7.2 7.2L6 11L4.8 7.2L1 6L4.8 4.8Z" fill="currentColor" /></svg>
      <svg className="superworker-tour-s1-star" viewBox="0 0 12 12" width="8" height="8"><path d="M6 1L7.2 4.8L11 6L7.2 7.2L6 11L4.8 7.2L1 6L4.8 4.8Z" fill="currentColor" /></svg>
      <svg className="superworker-tour-s1-star" viewBox="0 0 12 12" width="7" height="7"><path d="M6 1L7.2 4.8L11 6L7.2 7.2L6 11L4.8 7.2L1 6L4.8 4.8Z" fill="currentColor" /></svg>
      <svg className="superworker-tour-s1-star" viewBox="0 0 12 12" width="9" height="9"><path d="M6 1L7.2 4.8L11 6L7.2 7.2L6 11L4.8 7.2L1 6L4.8 4.8Z" fill="currentColor" /></svg>
      <svg className="superworker-tour-s1-star" viewBox="0 0 12 12" width="9" height="9"><path d="M6 1L7.2 4.8L11 6L7.2 7.2L6 11L4.8 7.2L1 6L4.8 4.8Z" fill="currentColor" /></svg>
      <div className="superworker-tour-s1-flow">
        <span className="superworker-tour-s1-wire superworker-tour-a"><i className="superworker-tour-s1-spark"></i></span>
        <span className="superworker-tour-s1-wire superworker-tour-b"><i className="superworker-tour-s1-spark"></i></span>
        <div className="superworker-tour-s1-node">
          <div className="superworker-tour-s1-orb"><svg viewBox="0 0 20 20" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h7A2.5 2.5 0 0 1 16 5.5v5a2.5 2.5 0 0 1-2.5 2.5H9l-3.5 3v-3H6.5A2.5 2.5 0 0 1 4 10.5z" /><path d="M7.5 7.2h5M7.5 9.6h3" strokeLinecap="round" /></svg></div>
          <div className="superworker-tour-s1-label">{t('tour.stage.welcome.node1.label')}</div><div className="superworker-tour-s1-sub">{t('tour.stage.welcome.node1.sub')}</div>
        </div>
        <div className="superworker-tour-s1-node">
          <div className="superworker-tour-s1-orb"><svg viewBox="0 0 12 12" width="22" height="22"><path d="M6 3.6 3.4 8.7M6 3.6l2.6 5.1" fill="none" stroke="currentColor" strokeWidth=".9" /><circle cx="6" cy="2.7" r="1.3" fill="currentColor" /><circle cx="2.9" cy="9.2" r="1.3" fill="currentColor" /><circle cx="9.1" cy="9.2" r="1.3" fill="currentColor" /></svg></div>
          <div className="superworker-tour-s1-label">{t('tour.stage.welcome.node2.label')}</div><div className="superworker-tour-s1-sub">{t('tour.stage.welcome.node2.sub')}</div>
        </div>
        <div className="superworker-tour-s1-node">
          <div className="superworker-tour-s1-orb"><svg viewBox="0 0 20 20" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 10.5l3.2 3.2L15 6.5" /></svg></div>
          <div className="superworker-tour-s1-label">{t('tour.stage.welcome.node3.label')}</div><div className="superworker-tour-s1-sub">{t('tour.stage.welcome.node3.sub')}</div>
        </div>
      </div>
    </section>
  )
}

/** Screen 1 — the working-mode options as interactive stage cards, powered by PresetPicker. */
export function TourScenePreset(props: {
  readonly state: SceneState
  readonly canPreset: boolean
  readonly workspacePicked: boolean
  readonly globalStatus?: GuideGlobalStatus | undefined
  readonly presetError?: WordKey | null | undefined
  readonly onRetryGlobal?: (() => void) | undefined
  readonly presetMode: 'code' | 'general' | null | undefined
  readonly hasCost: boolean
  readonly onPick: (name: 'code' | 'general') => void
}): React.ReactElement {
  const t = useT()
  const active = props.state === 'on'
  const unreadable = props.globalStatus === 'error' || props.globalStatus === 'unavailable'
  const showHint = !unreadable && !props.workspacePicked
  const showError = props.presetError !== null && props.presetError !== undefined
  return (
    <section
      className={sceneClass('superworker-tour-sp', props.state)}
      aria-hidden={!active || undefined}
    >
      <div className="superworker-tour-sp-glow" aria-hidden="true" />
      <PresetPicker
        variant="tour"
        presetMode={props.presetMode}
        hasCost={props.hasCost}
        disabled={!props.canPreset}
        active={active}
        onApply={props.onPick}
      />
      {unreadable ? (
        <div className="superworker-tour-preset-alert" role="alert">
          <span>{t('tour.preset.unreadable')}</span>
          {props.globalStatus === 'error' && props.onRetryGlobal !== undefined ? (
            <button
              type="button"
              className="superworker-tour-btn superworker-tour-preset-retry"
              tabIndex={active ? 0 : -1}
              onClick={props.onRetryGlobal}
            >
              {t('tour.preset.retry')}
            </button>
          ) : null}
        </div>
      ) : showError ? (
        <div className="superworker-tour-preset-alert" role="alert">
          <span>{t(props.presetError!)}</span>
        </div>
      ) : showHint ? (
        <div className="superworker-tour-preset-note" role="status">
          <span>{t('tour.start.need-workspace')}</span>
        </div>
      ) : null}
    </section>
  )
}

/** Screen 4 — quota consumption heads-up: centered warning emblem and one-line framing. */
export function TourSceneQuota(props: { readonly state: SceneState }): React.ReactElement {
  const t = useT()
  return (
    <section className={sceneClass('superworker-tour-quota', props.state)} aria-hidden="true">
      <div className="superworker-tour-quota-glow" />
      <div className="superworker-tour-quota-emblem">
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
          <path d="M12 9v4.2" />
          <circle cx="12" cy="16.8" r="0.7" fill="currentColor" stroke="none" />
        </svg>
      </div>
      <div className="superworker-tour-quota-title">{t('tour.quota.stage.title')}</div>
      <p className="superworker-tour-quota-sub">{t('tour.quota.stage.sub')}</p>
    </section>
  )
}

/** Screen 5 — V15 two-row shell and the right-edge launch drawer (`/sw-route` + explicit ready launch). */
export function TourScenePlus(props: { readonly state: SceneState }): React.ReactElement {
  const t = useT()
  return (
    <section className={sceneClass('superworker-tour-s2', props.state)} aria-hidden="true">
      <TourMiniShell active="overview" />
      <div className="superworker-tour-win superworker-tour-s2-ghost" style={{ left: 24, top: 76, width: 280, height: 148 }}>
        <i style={{ width: '48%' }}></i>
        <i style={{ width: '76%' }}></i>
        <i style={{ width: '62%' }}></i>
        <i style={{ width: '38%' }}></i>
      </div>
      <span className="superworker-tour-s2-hint">{t('tour.stage.plus.hint')}</span>
      <div className="superworker-tour-s2-toast"><CheckGlyph size={11} stroke={1.4} /><span>{t('tour.stage.plus.toast')}</span><code>{ROUTE_SKILL}</code></div>
      <div className="superworker-tour-s2-drawer-wrap">
        <span className="superworker-tour-s2-handle">
          <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
            <path d="M7.5 2.5 4 6l3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        <div className="superworker-tour-s2-drawer">
          <div className="superworker-tour-s2-dhead">{t('overview.launch.drawer')}</div>
          <div className="superworker-tour-s2-row">
            <span className="superworker-tour-s2-plan">{t('tour.stage.plus.plan')}</span>
            <span className="superworker-tour-s2-start">{t('overview.launch.start')}</span>
          </div>
          <div className="superworker-tour-s2-foot">
            <span className="superworker-tour-s2-route">
              <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M6 3.6 3.4 8.7M6 3.6l2.6 5.1" fill="none" stroke="currentColor" strokeWidth="1.1" /><circle cx="6" cy="2.7" r="1.3" fill="currentColor" /><circle cx="2.9" cy="9.2" r="1.3" fill="currentColor" /><circle cx="9.1" cy="9.2" r="1.3" fill="currentColor" /></svg>
              <code>{ROUTE_SKILL}</code>
            </span>
          </div>
        </div>
      </div>
      <svg className="superworker-tour-cursor" viewBox="0 0 16 18"><path d="M1.5 1.2v13.6l3.6-3.3 2.4 5.3 2.3-1-2.4-5.2h4.9z" /></svg>
    </section>
  )
}

/** Screen 6 — the "Now" page: the main agent's turn-by-turn room and the two subagents it dispatched. */
export function TourSceneCurrent(props: { readonly state: SceneState }): React.ReactElement {
  const t = useT()
  return (
    <section className={sceneClass('superworker-tour-s3', props.state)} aria-hidden="true">
      <TourMiniShell active="overview" />
      <svg className="superworker-tour-s3-links" viewBox="0 0 664 268" preserveAspectRatio="none">
        <path className="superworker-tour-link is-live" d="M294 190 C334 190 334 109 374 109" />
        <path className="superworker-tour-link is-live" d="M294 190 C334 190 334 205 374 205" />
      </svg>
      <div className="superworker-tour-win superworker-tour-s3-main">
        <div className="superworker-tour-s3-whead"><span className="superworker-tour-ring"></span>{t('tour.stage.current.agent')}<code>{t('tour.stage.plus.plan')}</code></div>
        <div className="superworker-tour-s3-row"><span className="superworker-tour-s3-tag">{t('tour.stage.current.think')}</span>{t('tour.stage.current.thinkText')}</div>
        <div className="superworker-tour-s3-row"><span className="superworker-tour-s3-tag">{t('tour.stage.current.read')}</span><code>{'src/theme.ts'}</code></div>
        <div className="superworker-tour-s3-row"><span className="superworker-tour-s3-tag">{t('tour.stage.current.write')}</span><code>{'styles/dark.css'}</code></div>
        <div className="superworker-tour-s3-row"><span className="superworker-tour-s3-tag is-out">{t('tour.stage.current.dispatch')}</span>{t('tour.stage.current.dispatchText')}</div>
      </div>
      <div className="superworker-tour-s3-children">
        <div className="superworker-tour-win superworker-tour-s3-child superworker-tour-c1">
          <div className="superworker-tour-s3-whead"><span className="superworker-tour-ring"></span><span className="superworker-tour-s3-role">{t('tour.stage.current.subagent')}</span>{t('tour.stage.current.palette')}<code>{t('tour.stage.current.running')}</code></div>
          <div className="superworker-tour-s3-bar"></div>
        </div>
        <div className="superworker-tour-win superworker-tour-s3-child superworker-tour-c2 is-gate">
          <div className="superworker-tour-s3-whead"><span className="superworker-tour-s3-gatedot"></span><span className="superworker-tour-s3-role">{t('tour.stage.current.subagent')}</span>{t('tour.stage.current.review')}<code>{t('gate.checkpoint')}</code></div>
          <span className="superworker-tour-s3-badge">{t('tour.stage.current.waiting')}</span>
        </div>
      </div>
    </section>
  )
}

/** Screen 7 — the "Pipeline" page (2-row shell, 2-way Map/List switch in row 2) and the hop to "Wins" tab. */
export function TourSceneOverview(props: { readonly state: SceneState }): React.ReactElement {
  const t = useT()
  return (
    <section className={sceneClass('superworker-tour-s4', props.state)} aria-hidden="true">
      <TourMiniShell
        active="nodes"
        showPipeline
        swapToWins
        tools={(
          <>
            <div className="superworker-tour-s4-count">
              <span className="superworker-tour-run">{t('tour.stage.overview.running')} <b>1</b></span>
              <span className="superworker-tour-gate">{t('tour.stage.overview.pending')} <b>1</b></span>
              <span>{t('tour.stage.overview.done')} <b>3</b></span>
            </div>
            <div className="superworker-tour-seg">
              <i className="superworker-tour-seg-thumb"></i>
              <span>{t('board.mode.map')}</span>
              <span>{t('board.mode.detail')}</span>
            </div>
          </>
        )}
      />
      <div className="superworker-tour-s4-map">
        {/* The viewBox height matches the map canvas under the two-row header (268 - 56 = 212). */}
        <svg className="superworker-tour-s4-links" viewBox="0 0 664 212" preserveAspectRatio="none">
          <path className="superworker-tour-link is-done" d="M108 106 L136 106" />
          <path className="superworker-tour-link is-done" d="M224 106 C243 106 243 68 262 68" />
          <path className="superworker-tour-link is-done" d="M224 106 C243 106 243 144 262 144" />
          <path className="superworker-tour-link is-live" d="M360 68 C379 68 379 106 398 106" />
          <path className="superworker-tour-link is-done" d="M360 144 C379 144 379 106 398 106" />
          <path className="superworker-tour-link is-idle" d="M496 106 L534 106" />
        </svg>
        <div className="superworker-tour-node" style={{ left: 20, top: 93, width: 88 }}><span className="superworker-tour-tick"><CheckGlyph size={11} stroke={1.5} /></span>{t('tour.stage.overview.node.scope')}</div>
        <div className="superworker-tour-node" style={{ left: 136, top: 93, width: 88 }}><span className="superworker-tour-tick"><CheckGlyph size={11} stroke={1.5} /></span>{t('tour.stage.overview.node.design')}</div>
        <div className="superworker-tour-node is-run" style={{ left: 262, top: 55, width: 98 }}><span className="superworker-tour-ring"></span>{t('tour.stage.current.palette')}</div>
        <div className="superworker-tour-node" style={{ left: 262, top: 131, width: 98 }}><span className="superworker-tour-tick"><CheckGlyph size={11} stroke={1.5} /></span>{t('tour.stage.overview.node.toggle')}</div>
        <div className="superworker-tour-node is-gate" style={{ left: 398, top: 93, width: 98 }}><span className="superworker-tour-s3-gatedot"></span>{t('tour.stage.overview.node.review')}</div>
        <div className="superworker-tour-node is-idle" style={{ left: 534, top: 93, width: 88 }}><span className="superworker-tour-hollow"></span>{t('tour.stage.overview.node.release')}</div>
      </div>
      <div className="superworker-tour-s4-list">
        <div className="superworker-tour-ach"><span className="superworker-tour-medal"><CheckGlyph size={10} stroke={1.6} /></span>{t('tour.stage.overview.node.toggle')}<span className="superworker-tour-ach-state">{t('state.done')}</span><small>{t('tour.stage.overview.ago.now')}</small></div>
        <div className="superworker-tour-ach"><span className="superworker-tour-medal"><CheckGlyph size={10} stroke={1.6} /></span>{t('tour.stage.overview.node.design')}<span className="superworker-tour-ach-state">{t('state.done')}</span><small>{t('tour.stage.overview.ago.hour1')}</small></div>
        <div className="superworker-tour-ach"><span className="superworker-tour-medal"><CheckGlyph size={10} stroke={1.6} /></span>{t('tour.stage.overview.node.scope')}<span className="superworker-tour-ach-state">{t('state.done')}</span><small>{t('tour.stage.overview.ago.hour2')}</small></div>
      </div>
      <svg className="superworker-tour-cursor" viewBox="0 0 16 18"><path d="M1.5 1.2v13.6l3.6-3.3 2.4 5.3 2.3-1-2.4-5.2h4.9z" /></svg>
    </section>
  )
}

/** How screen 6's conversation stands at one instant. */
interface GoFrame {
  readonly question: boolean
  readonly answer: boolean
  /** The answer's words replace the typing dots once the agent has "written" them. */
  readonly answerText: boolean
  /** How many characters of the idea are typed; `null` is the empty input's placeholder. */
  readonly typed: number | null
  readonly focus: boolean
  readonly ready: boolean
  readonly press: boolean
}

/** The silent frame the timeline starts and restarts from. */
const GO_RESET: GoFrame = {
  question: false,
  answer: false,
  answerText: false,
  typed: null,
  focus: false,
  ready: false,
  press: false,
}

/** The timeline's beats, in milliseconds after the screen came to the front. */
const GO_BEATS = {
  question: 300,
  answer: 900,
  answerText: 2100,
  focus: 3600,
  typeStart: 3900,
  typeStep: 110,
  ready: 200,
  press: 1100,
  release: 1250,
  restart: 2800,
} as const

/**
 * Whether this reader asked motion to be skipped.
 *
 * Read once on the first render: the preference does not change under an open tour, so the media
 * query is asked once rather than on every pass of the timeline.
 */
function prefersStill(): boolean {
  try {
    return matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    /* A seat with no media query (a test harness, an older embedding) draws the moving frame. */
    return false
  }
}

/** Screen 8 — a session on the current host: a question, its answer, and the idea typed into the box at the bottom. */
export function TourSceneGo(props: {
  readonly state: SceneState
  readonly host?: PanelHost | undefined
}): React.ReactElement {
  const t = useT()
  const host: PanelHost = props.host ?? 'dsh'
  const idea = t('tour.stage.go.idea')
  const [reduced] = React.useState(prefersStill)
  const [frame, setFrame] = React.useState<GoFrame>(GO_RESET)

  /* The reset has to land before the scene's own entry frame: the last pass may have left the
   * answer and the fully typed idea standing, and an effect running after paint would let that
   * still frame show through the incoming screen. */
  React.useLayoutEffect(() => {
    if (props.state !== 'on' || reduced) return undefined
    let timers: Array<ReturnType<typeof setTimeout>> = []
    const at = (ms: number, then: () => void): void => {
      timers.push(setTimeout(then, ms))
    }
    const patch = (next: Partial<GoFrame>): void => {
      setFrame((prev) => ({ ...prev, ...next }))
    }
    const run = (): void => {
      /* Each pass owns its own batch: the batch that just ended has already fired every timer. */
      timers = []
      setFrame(GO_RESET)
      at(GO_BEATS.question, () => patch({ question: true }))
      at(GO_BEATS.answer, () => patch({ answer: true }))
      at(GO_BEATS.answerText, () => patch({ answerText: true }))
      at(GO_BEATS.focus, () => patch({ focus: true, typed: 0 }))
      for (let i = 1; i <= idea.length; i += 1) at(GO_BEATS.typeStart + i * GO_BEATS.typeStep, () => patch({ typed: i }))
      const done = GO_BEATS.typeStart + idea.length * GO_BEATS.typeStep
      at(done + GO_BEATS.ready, () => patch({ ready: true }))
      at(done + GO_BEATS.press, () => patch({ press: true }))
      at(done + GO_BEATS.release, () => patch({ press: false }))
      at(done + GO_BEATS.restart, run)
    }
    run()
    return () => {
      timers.forEach(clearTimeout)
    }
  }, [props.state, reduced, idea.length])

  const shown: GoFrame = reduced && props.state === 'on'
    ? { ...GO_RESET, question: true, answer: true, answerText: true, typed: idea.length, focus: true, ready: true }
    : frame

  return (
    <section className={sceneClass('superworker-tour-s5', props.state)} aria-hidden="true">
      <div className="superworker-tour-s5-head"><i></i><span className="superworker-tour-s5-brand">{t(`notice.host.${host}` as WordKey)}</span>{t('tour.stage.go.title')}</div>
      <div className="superworker-tour-s5-chat">
        <div className={`superworker-tour-bubble me${shown.question ? ' is-on' : ''}`}>{t('tour.stage.go.question')}</div>
        <div className={`superworker-tour-bubble superworker-tour-ai${shown.answer ? ' is-on' : ''}`}>
          {shown.answerText
            ? (
              <>
                <b>{t('tour.stage.go.answer.command')}</b>{t('tour.stage.go.answer.commandText')}
                <b>{t('tour.stage.go.answer.idea')}</b>{t('tour.stage.go.answer.ideaText')}
              </>
            )
            : <span className="superworker-tour-typing"><i></i><i></i><i></i></span>}
        </div>
      </div>
      <div className={`superworker-tour-s5-input${shown.focus ? ' is-focus' : ''}`}>
        <div className="superworker-tour-s5-text">
          {shown.typed === null
            ? <span className="superworker-tour-ph">{t('tour.stage.go.placeholder')}</span>
            : (
              <>
                <span className="superworker-tour-slash">{ROUTE_SKILL}</span>
                <span>{idea.slice(0, shown.typed)}</span>
                <span className="superworker-tour-caret"></span>
              </>
            )}
        </div>
        <span className={`superworker-tour-s5-send${shown.ready ? ' is-ready' : ''}${shown.press ? ' is-press' : ''}`}>
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M6 9.5v-7M3 5.2 6 2.3l3 2.9" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </span>
      </div>
    </section>
  )
}

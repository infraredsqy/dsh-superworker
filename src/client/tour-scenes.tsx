/**
 * The tour card's stage: the six sections drawn above its words, in the class names `tour.css`
 * already carries. Screen 6's conversation is a timeline, so it is the one that keeps state.
 */
import * as React from 'react'
import { useT } from './locale.ts'

/** Where one screen stands: in front, just left behind, or waiting off to one side. */
export type SceneState = 'on' | 'past' | 'off'

/** One screen's class list: the shared frame name, its own screen name, and its standing. */
function sceneClass(screen: string, state: SceneState): string {
  if (state === 'off') return `superworker-tour-scene ${screen}`
  return `superworker-tour-scene ${screen} ${state === 'on' ? 'is-on' : 'is-past'}`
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

/** Screen 1 — the two starter presets as interactive stage cards: straight-through flow vs looped engineering. */
export function TourScenePreset(props: {
  readonly state: SceneState
  readonly canPreset: boolean
  readonly picked: 'code' | 'general'
  readonly onPick: (name: 'code' | 'general') => void
}): React.ReactElement {
  const t = useT()
  const active = props.state === 'on'
  return (
    <section
      className={sceneClass('superworker-tour-sp', props.state)}
      aria-hidden={!active || undefined}
    >
      <div className="superworker-tour-sp-glow" aria-hidden="true" />
      <div className="superworker-tour-sp-tracks" role="radiogroup" aria-label={t('tour.preset.group.aria')}>
        <button
          type="button"
          className={`superworker-tour-sp-track is-general${props.picked === 'general' ? ' is-picked' : ''}`}
          data-preset="general"
          role="radio"
          aria-checked={props.picked === 'general'}
          disabled={!props.canPreset}
          tabIndex={active ? 0 : -1}
          onClick={() => props.onPick('general')}
        >
          <div className="superworker-tour-sp-head">
            <div className="superworker-tour-sp-badge" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <rect x="4.5" y="7" width="15" height="12" rx="2" />
                <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7" />
              </svg>
            </div>
            <b className="superworker-tour-sp-name">{t('common.preset.general')}</b>
          </div>
          <div className="superworker-tour-sp-visual" aria-hidden="true">
            <span className="superworker-tour-sp-wire" />
            <span className="superworker-tour-sp-node-wrap">
              <span className="superworker-tour-sp-node">
                <span className="superworker-tour-sp-halo" />
                <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3.8 8.3 6.6 11.1 12.2 5.2" />
                </svg>
              </span>
            </span>
            <span className="superworker-tour-sp-wire" />
          </div>
          <ul className="superworker-tour-sp-bullets">
            <li>{t('tour.preset.general.b1')}</li>
            <li>{t('tour.preset.general.b2')}</li>
            <li>{t('tour.preset.general.b3')}</li>
          </ul>
        </button>

        <button
          type="button"
          className={`superworker-tour-sp-track is-code${props.picked === 'code' ? ' is-picked' : ''}`}
          data-preset="code"
          role="radio"
          aria-checked={props.picked === 'code'}
          disabled={!props.canPreset}
          tabIndex={active ? 0 : -1}
          onClick={() => props.onPick('code')}
        >
          <div className="superworker-tour-sp-head">
            <div className="superworker-tour-sp-badge" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M8.5 8 4.5 12l4 4" />
                <path d="M15.5 8l4 4-4 4" />
              </svg>
            </div>
            <b className="superworker-tour-sp-name">{t('common.preset.code')}</b>
          </div>
          <div className="superworker-tour-sp-visual" aria-hidden="true">
            <span className="superworker-tour-sp-wire" />
            <span className="superworker-tour-sp-node-wrap">
              <svg className="superworker-tour-sp-orbit" viewBox="0 0 56 56">
                <circle cx="28" cy="28" r="24" fill="none" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.2" strokeDasharray="3 4" />
                <path d="M28 4 A24 24 0 0 1 52 28" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                <circle cx="52" cy="28" r="2.6" fill="currentColor" />
              </svg>
              <span className="superworker-tour-sp-node">
                <svg viewBox="0 0 18 18" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M6.5 6 3.5 9l3 3" />
                  <path d="M11.5 6l3 3-3 3" />
                </svg>
              </span>
            </span>
            <span className="superworker-tour-sp-wire" />
          </div>
          <ul className="superworker-tour-sp-bullets">
            <li>{t('tour.preset.code.b1')}</li>
            <li>{t('tour.preset.code.b2')}</li>
            <li>{t('tour.preset.code.b3')}</li>
          </ul>
        </button>
      </div>
    </section>
  )
}

/** Screen 3 — the corner `+`, the two session doors it stands up, and the session one opens. */
export function TourScenePlus(props: { readonly state: SceneState }): React.ReactElement {
  const t = useT()
  return (
    <section className={sceneClass('superworker-tour-s2', props.state)} aria-hidden="true">
      <div className="superworker-tour-mini-head">
        <span className="superworker-tour-mini-brand">{t('brand.mark')}</span>
        <div className="superworker-tour-mini-tabs"><span>{t('view.overview')}</span><span>{t('view.nodes')}</span><span>{t('view.issue')}</span><span>{t('tabs.more')}{' ▾'}</span></div>
        <div className="superworker-tour-mini-icons"><i></i><i></i></div>
      </div>
      <div className="superworker-tour-win superworker-tour-s2-ghost" style={{ left: 24, top: 52, width: 230, height: 132 }}><i style={{ width: '50%' }}></i><i style={{ width: '78%' }}></i><i style={{ width: '64%' }}></i><i style={{ width: '40%' }}></i></div>
      <div className="superworker-tour-win superworker-tour-s2-ghost" style={{ left: 278, top: 52, width: 200, height: 74 }}><i style={{ width: '60%' }}></i><i style={{ width: '36%' }}></i></div>
      <span className="superworker-tour-s2-hint">{t('tour.stage.plus.hint')}</span>
      <div className="superworker-tour-s2-toast"><svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2.5 6.3l2.3 2.3L9.5 3.8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg><span>{t('tour.stage.plus.toast')}</span><code>{'/sw-route'}</code></div>
      <div className="superworker-tour-s2-fab">
        <span className="superworker-tour-s2-door is-route">
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M6 3.6 3.4 8.7M6 3.6l2.6 5.1" fill="none" stroke="currentColor" strokeWidth="1.1" /><circle cx="6" cy="2.7" r="1.3" fill="currentColor" /><circle cx="2.9" cy="9.2" r="1.3" fill="currentColor" /><circle cx="9.1" cy="9.2" r="1.3" fill="currentColor" /></svg>{'/sw-route'}
        </span>
        <span className="superworker-tour-s2-door is-conduct">
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M4.2 2.9v6.2l5-3.1z" fill="currentColor" /></svg>{'/sw-conduct'}
        </span>
        <span className="superworker-tour-s2-pin"><svg viewBox="0 0 12 12" width="13" height="13" aria-hidden="true"><path d="M6 3.1v5.8M3.1 6h5.8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg></span>
      </div>
      <svg className="superworker-tour-cursor" viewBox="0 0 16 18"><path d="M1.5 1.2v13.6l3.6-3.3 2.4 5.3 2.3-1-2.4-5.2h4.9z" /></svg>
    </section>
  )
}

/** Screen 4 — `当前`: the main agent's turn-by-turn room and the two subagents it dispatched. */
export function TourSceneCurrent(props: { readonly state: SceneState }): React.ReactElement {
  const t = useT()
  return (
    <section className={sceneClass('superworker-tour-s3', props.state)} aria-hidden="true">
      <div className="superworker-tour-mini-head">
        <span className="superworker-tour-mini-brand">{t('brand.mark')}</span>
        <div className="superworker-tour-mini-tabs"><span className="is-focus">{t('view.overview')}</span><span>{t('view.nodes')}</span><span>{t('view.issue')}</span><span>{t('tabs.more')}{' ▾'}</span></div>
        <div className="superworker-tour-mini-icons"><i></i><i></i></div>
      </div>
      <svg className="superworker-tour-s3-links" viewBox="0 0 664 268" preserveAspectRatio="none">
        <path className="superworker-tour-link is-live" d="M294 200 C334 200 334 95 374 95" />
        <path className="superworker-tour-link is-live" d="M294 200 C334 200 334 197 374 197" />
      </svg>
      <div className="superworker-tour-win superworker-tour-s3-main">
        <div className="superworker-tour-s3-whead"><span className="superworker-tour-ring"></span>{t('tour.stage.current.agent')}<code>{'/sw-conduct'}</code></div>
        <div className="superworker-tour-s3-row"><span className="superworker-tour-s3-tag">{t('tour.stage.current.think')}</span>{t('tour.stage.current.thinkText')}</div>
        <div className="superworker-tour-s3-row"><span className="superworker-tour-s3-tag">{t('tour.stage.current.read')}</span><code>{'src/theme.ts'}</code></div>
        <div className="superworker-tour-s3-row"><span className="superworker-tour-s3-tag">{t('tour.stage.current.write')}</span><code>{'styles/dark.css'}</code></div>
        <div className="superworker-tour-s3-row"><span className="superworker-tour-s3-tag is-out">{t('tour.stage.current.dispatch')}</span>{t('tour.stage.current.dispatchText')}</div>
      </div>
      <div className="superworker-tour-win superworker-tour-s3-child superworker-tour-c1">
        <div className="superworker-tour-s3-whead"><span className="superworker-tour-ring"></span><span className="superworker-tour-s3-role">{t('tour.stage.current.subagent')}</span>{t('tour.stage.current.palette')}<code>{t('tour.stage.current.running')}</code></div>
        <div className="superworker-tour-s3-bar"></div>
      </div>
      <div className="superworker-tour-win superworker-tour-s3-child superworker-tour-c2 is-gate">
        <div className="superworker-tour-s3-whead"><span className="superworker-tour-s3-gatedot"></span><span className="superworker-tour-s3-role">{t('tour.stage.current.subagent')}</span>{t('tour.stage.current.review')}<code>{t('gate.checkpoint')}</code></div>
        <span className="superworker-tour-s3-badge">{t('tour.stage.current.waiting')}</span>
      </div>
    </section>
  )
}

/** Screen 5 — `概览`: the whole route, and the hop to the delivered list. */
export function TourSceneOverview(props: { readonly state: SceneState }): React.ReactElement {
  const t = useT()
  return (
    <section className={sceneClass('superworker-tour-s4', props.state)} aria-hidden="true">
      <div className="superworker-tour-mini-head">
        <span className="superworker-tour-mini-brand">{t('brand.mark')}</span>
        <div className="superworker-tour-mini-tabs"><span>{t('view.overview')}</span><span className="is-focus">{t('view.nodes')}</span><span>{t('view.issue')}</span><span>{t('tabs.more')}{' ▾'}</span></div>
        <div className="superworker-tour-mini-icons"><i></i><i></i></div>
      </div>
      <div className="superworker-tour-s4-band">
        <div className="superworker-tour-seg"><i className="superworker-tour-seg-thumb"></i><span>{t('tour.stage.overview.map')}</span><span>{t('tour.stage.overview.achievements')}</span><span>{t('tour.stage.overview.details')}</span></div>
        <div className="superworker-tour-s4-count"><span className="superworker-tour-run">{t('tour.stage.overview.running')} <b>1</b></span><span className="superworker-tour-gate">{t('tour.stage.overview.pending')} <b>1</b></span><span>{t('tour.stage.overview.done')} <b>3</b></span></div>
      </div>
      <div className="superworker-tour-s4-map">
        {/* The viewBox height has to equal the map's own height (the stage minus the band), or the
            links get squashed and miss the node centres. */}
        <svg className="superworker-tour-s4-links" viewBox="0 0 664 184" preserveAspectRatio="none">
          <path className="superworker-tour-link is-done" d="M108 85 L136 85" />
          <path className="superworker-tour-link is-done" d="M224 85 C243 85 243 47 262 47" />
          <path className="superworker-tour-link is-done" d="M224 85 C243 85 243 123 262 123" />
          <path className="superworker-tour-link is-live" d="M360 47 C379 47 379 85 398 85" />
          <path className="superworker-tour-link is-done" d="M360 123 C379 123 379 85 398 85" />
          <path className="superworker-tour-link is-idle" d="M496 85 L534 85" />
        </svg>
        <div className="superworker-tour-node" style={{ left: 20, top: 72, width: 88 }}><svg className="superworker-tour-tick" viewBox="0 0 12 12" width="11" height="11"><path d="M2.5 6.3l2.3 2.3L9.5 3.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>{t('tour.stage.overview.node.scope')}</div>
        <div className="superworker-tour-node" style={{ left: 136, top: 72, width: 88 }}><svg className="superworker-tour-tick" viewBox="0 0 12 12" width="11" height="11"><path d="M2.5 6.3l2.3 2.3L9.5 3.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>{t('tour.stage.overview.node.design')}</div>
        <div className="superworker-tour-node is-run" style={{ left: 262, top: 34, width: 98 }}><span className="superworker-tour-ring"></span>{t('tour.stage.current.palette')}</div>
        <div className="superworker-tour-node" style={{ left: 262, top: 110, width: 98 }}><svg className="superworker-tour-tick" viewBox="0 0 12 12" width="11" height="11"><path d="M2.5 6.3l2.3 2.3L9.5 3.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>{t('tour.stage.overview.node.toggle')}</div>
        <div className="superworker-tour-node is-gate" style={{ left: 398, top: 72, width: 98 }}><span className="superworker-tour-s3-gatedot"></span>{t('tour.stage.overview.node.review')}</div>
        <div className="superworker-tour-node is-idle" style={{ left: 534, top: 72, width: 88 }}><span className="superworker-tour-hollow"></span>{t('tour.stage.overview.node.release')}</div>
      </div>
      <div className="superworker-tour-s4-list">
        <div className="superworker-tour-ach"><span className="superworker-tour-medal"><svg viewBox="0 0 12 12" width="10" height="10"><path d="M2.5 6.3l2.3 2.3L9.5 3.8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg></span>{t('tour.stage.overview.node.toggle')}<span className="superworker-tour-ach-state">{t('state.done')}</span><small>{t('tour.stage.overview.ago.now')}</small></div>
        <div className="superworker-tour-ach"><span className="superworker-tour-medal"><svg viewBox="0 0 12 12" width="10" height="10"><path d="M2.5 6.3l2.3 2.3L9.5 3.8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg></span>{t('tour.stage.overview.node.design')}<span className="superworker-tour-ach-state">{t('state.done')}</span><small>{t('tour.stage.overview.ago.hour1')}</small></div>
        <div className="superworker-tour-ach"><span className="superworker-tour-medal"><svg viewBox="0 0 12 12" width="10" height="10"><path d="M2.5 6.3l2.3 2.3L9.5 3.8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg></span>{t('tour.stage.overview.node.scope')}<span className="superworker-tour-ach-state">{t('state.done')}</span><small>{t('tour.stage.overview.ago.hour2')}</small></div>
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

/** Screen 6 — a session: a question, its answer, and the idea typed into the box at the bottom. */
export function TourSceneGo(props: { readonly state: SceneState }): React.ReactElement {
  const t = useT()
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
      <div className="superworker-tour-s5-head"><i></i><span className="superworker-tour-s5-brand">{'DSH'}</span>{t('tour.stage.go.title')}</div>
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
                <span className="superworker-tour-slash">{'/sw-route'}</span>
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

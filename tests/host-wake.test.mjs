/* The wake's skill-gesture mirror, pinned against the host's own skill plugin.
 *
 * The wake reads a user's `/name` gesture and a `skill-invocation` source out of a claimed message
 * with its own copy of the host plugin's parse — a forced mirror (the wake must judge before the
 * plugin's pre-step runs, and no seam exposes the plugin's parse that early). The danger is drift:
 * the host changes the grammar or the message shape, and the `/sw-*` trigger fails silently. These
 * cases pin the two sides to the same answers on the same texts: the wake's own road (apply +
 * claim, the production wiring) and — where the installed DSH checkout carries the tool-skill
 * plugin — the plugin's own gesture grammar, read out of the installed module and run on the same
 * text. A host that moves the grammar now fails here first.
 *
 *   node --test tests/host-wake.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createUserMessage } from '@deepseek-ai/dsh-llm/message'
import { apply } from '../src/host/index.ts'
import { TOOL_NAME } from '../src/host/tool.ts'
import { pinHome } from './helpers/env.mjs'
import { fakeContext } from './helpers/host-context.mjs'

/* Loading this line places the shipped skills into the DSH skill root; the root these
 * cases would write into is pinned to a temp home here, never the machine's own. */
const pinned = pinHome(['DSH_HOME'], 'superworker-wake-home-')
test.after(pinned.restore)

/**
 * The installed DSH checkout's tool-skill plugin: the module whose gesture grammar the wake
 * mirrors. Found beside the harness's own install (the global npm root's `@deepseek-ai/dsh`
 * checkout, whose plugins live under its nested node_modules), or named outright through
 * `DSH_TOOL_SKILL_PATH`. `undefined` where no install is found — the drift half skips, since the
 * mirror can only be pinned where the host it mirrors is installed.
 */
function toolSkillModuleOf() {
  const named = process.env.DSH_TOOL_SKILL_PATH
  const roots = [
    ...(named !== undefined ? [named] : []),
    process.env.APPDATA !== undefined ? join(process.env.APPDATA, 'npm', 'node_modules', '@deepseek-ai', 'dsh') : undefined,
    process.env.DSH_CHECKOUT,
    join(homedir(), '.npm-global', 'lib', 'node_modules', '@deepseek-ai', 'dsh'),
    '/usr/local/lib/node_modules/@deepseek-ai/dsh',
    '/usr/lib/node_modules/@deepseek-ai/dsh',
  ].filter((root) => typeof root === 'string')
  for (const root of roots) {
    for (const relative of ['lib/index.js', 'src/index.ts']) {
      const file = join(root, 'node_modules', '@deepseek-ai', 'dsh-tool-skill', relative)
      if (existsSync(file)) return file
    }
  }
  return undefined
}

/**
 * The gesture grammar the installed plugin spells, read out of its own module text: the regex
 * literal assigned to its `SKILL_GESTURE`, reconstructed verbatim (escapes included) so the
 * judgment below is the host's own, not this test's copy of it.
 */
function gestureOf(moduleText) {
  const at = moduleText.indexOf('SKILL_GESTURE')
  if (at < 0) return undefined
  const assign = moduleText.indexOf('=', at)
  const start = moduleText.indexOf('/', assign + 1)
  if (start < 0) return undefined
  let end = start + 1
  while (end < moduleText.length && moduleText[end] !== '/') {
    end += moduleText[end] === '\\' ? 2 : 1
  }
  if (end >= moduleText.length) return undefined
  const flags = /^[a-z]*/.exec(moduleText.slice(end + 1))?.[0] ?? ''
  return new RegExp(moduleText.slice(start + 1, end), flags)
}

/** Whether the host's grammar names a pipeline skill in `text` — the plugin's side of the mirror. */
function hostNamesPipelineSkill(gesture, text) {
  for (const match of text.matchAll(gesture)) {
    const name = match[2]
    if (typeof name === 'string' && name.startsWith('sw-')) return true
  }
  return false
}

/** The wake's side of the mirror, on the production road: apply, claim, and what the step carries. */
function wakeOffersTool(messageTextOrMessage) {
  const { ctx, events } = fakeContext({
    sandboxRoot: 'C:\\wake-root',
    bus: true,
    tools: true,
    logger: true,
    provide: true,
    effect: true,
  })
  apply(ctx)
  const agent = { id: 'agent-gesture' }
  events.emit('agent/created', { agent })
  const message =
    typeof messageTextOrMessage === 'string'
      ? { source: { kind: 'user' }, content: [{ type: 'text', text: messageTextOrMessage }] }
      : messageTextOrMessage
  events.emit('agent/inbox/claimed', { agent, message, turn: 1 })
  return ctx.tools.getAll(agent).some((definition) => definition.name === TOOL_NAME)
}

const module = toolSkillModuleOf()
const gesture = module === undefined ? undefined : gestureOf(readFileSync(module, 'utf8'))

test('the wake and the host\'s own skill plugin read the same /sw-* gesture out of the same text', { skip: gesture === undefined ? 'the installed DSH checkout\'s tool-skill plugin was not found beside this checkout' : false }, () => {
  /* Every text is judged by both sides, and the two must agree: the wake offers exactly when the
   * host's own grammar names a pipeline skill. */
  const texts = [
    '/sw-route 帮我把这个需求谈成一个节点',
    '请先 /sw-conduct n-1 [pipeline] 再说',
    'run /sw-spark then /other-skill',
    '/sw-doctor',
    '/some-skill list',
    'see /usr/bin and 5/8 for details',
    'a/b and /c',
    'no gesture here',
  ]
  const speaking = texts.filter((text) => text.includes('sw-'))
  for (const text of texts) {
    assert.equal(
      wakeOffersTool(text),
      hostNamesPipelineSkill(gesture, text),
      `the two parses disagree on ${JSON.stringify(text)}`,
    )
  }
  /* And on the texts that speak for the pipeline, both sides must answer true — not merely agree. */
  for (const text of speaking) {
    assert.equal(hostNamesPipelineSkill(gesture, text), true, `the host's grammar stopped reading ${JSON.stringify(text)} as a gesture`)
    assert.equal(wakeOffersTool(text), true, `the wake stopped reading ${JSON.stringify(text)} as a gesture`)
  }
})

test('the wake reads a real host-built user message the same way it reads the raw text', () => {
  /* The message factory is the host's own (`@deepseek-ai/dsh-llm`): if the host changes the
   * user-message shape this mirror reads — the content-block layout or the `user` source kind —
   * the real factory's product stops matching the wake here, before any session sees the loss. */
  const asked = createUserMessage({
    content: [{ type: 'text', text: '/sw-route 帮我把这个需求谈成一个节点' }],
    source: { kind: 'user' },
  })
  assert.equal(wakeOffersTool(asked), true, 'the wake does not read the host message factory\'s own product as a gesture')
  const ordinary = createUserMessage({
    content: [{ type: 'text', text: 'carry on without a gesture' }],
    source: { kind: 'user' },
  })
  assert.equal(wakeOffersTool(ordinary), false, 'a real message without a gesture armed the trigger')
})

test('the wake\'s second trigger answers the source shape the host plugin writes', { skip: module === undefined ? 'the installed DSH checkout\'s tool-skill plugin was not found beside this checkout' : false }, () => {
  /* The plugin writes the loaded skill's body as a message whose `source` names it; the mirror
   * accepts that shape too. The installed module must still spell that word, and the wake must
   * still take a claimed message carrying it. */
  assert.match(readFileSync(module, 'utf8'), /skill-invocation/u, 'the host plugin no longer spells the skill-invocation source kind')
  assert.equal(
    wakeOffersTool({ source: { kind: 'skill-invocation', name: 'sw-conduct', form: 'instructions' } }),
    true,
    'the wake misses a claimed message whose source names a pipeline skill',
  )
  assert.equal(
    wakeOffersTool({ source: { kind: 'skill-invocation', name: 'other-skill', form: 'instructions' } }),
    false,
    'a foreign skill name armed the trigger',
  )
})

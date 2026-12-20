/* The route scan's total deadline: a provider whose model list never comes back answers at the
 * deadline with whatever the other providers reported, instead of holding every settings door that
 * carries routes open forever (`modelRoutesOf` feeds the four config reads' `routes` cell).
 *
 *   node --test tests/host-model-catalog.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { modelRoutesOf } from '../src/host/model-catalog.ts'
import { fakeContext } from './helpers/host-context.mjs'
import { tempRoot } from './helpers/stage.mjs'

test('A provider whose list never settles answers at the deadline with the routes the others reported', async () => {
  const llm = {
    listProviders: () => [{ id: 'zai', name: 'Z.ai' }, { id: 'stuck', name: 'Stuck' }],
    listModels: async (provider) => {
      /* The hung provider: its promise never settles — the shape of a provider whose endpoint is
       * down hard (no refusal, no list, just silence). */
      if (provider === 'stuck') return new Promise(() => {})
      return [{ id: 'glm-5.4', name: 'GLM-5.4' }]
    },
  }
  const { ctx } = fakeContext({ root: tempRoot('superworker-model-catalog-'), services: { llm } })

  const started = Date.now()
  /* The race guard is the case's own proof: under a scan without a total deadline this call never
   * answers at all, the guard wins, and the assertion below names exactly that. */
  const settled = await Promise.race([
    modelRoutesOf(ctx, { timeoutMs: 50 }).then((routes) => ({ routes }), (error) => ({ error })),
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ stuck: true }), 2_000)
      if (typeof timer.unref === 'function') timer.unref()
    }),
  ])
  assert.equal(settled.stuck, undefined, 'modelRoutesOf never answered: one hanging provider held the read open past its deadline')
  assert.ok(Date.now() - started < 1_000, 'the answer came at the deadline, not when the hung provider did')
  assert.deepEqual(settled.routes, [
    { provider: 'zai', model: 'glm-5.4', name: 'GLM-5.4', providerName: 'Z.ai' },
  ], 'what the answering provider reported is kept; the hung one costs nobody else a route')
})

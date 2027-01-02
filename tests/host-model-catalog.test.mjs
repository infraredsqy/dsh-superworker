/* The route scan's total deadline: a provider whose model list never comes back answers at the
 * deadline with whatever the other providers reported, instead of holding every settings door that
 * carries routes open forever (`modelRoutesOf` feeds the four config reads' `routes` cell).
 *
 * The reasoning levels are the registry's own precise metadata: every route lists as soon as its
 * provider answers, one exact-route resolve per model then fills the levels in place on its own
 * short leash inside the same budget — a resolve that refuses, hangs, or lags past the budget
 * costs its model its levels and nobody else a route.
 *
 *   node --test tests/host-model-catalog.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { modelRoutesOf, modelCatalogOf } from '../src/host/model-catalog.ts'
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

/* ── the reasoning levels: the registry's own precise metadata, per model ── */

test('Each route carries the reasoning levels its resolve answered, and a model without them lists without', async () => {
  const llm = {
    listProviders: () => [{ id: 'zai', name: 'Z.ai' }],
    listModels: async () => [{ id: 'glm-5.4', name: 'GLM-5.4' }, { id: 'glm-5.5', name: 'GLM-5.5' }],
    resolveModelInfo: async (_provider, model) =>
      model === 'glm-5.4'
        ? {
            reasoning: {
              efforts: [
                { id: 'minimal', name: 'Minimal' },
                { id: 'high', name: 'High', description: 'the deep one' },
              ],
              defaultEffort: 'minimal',
            },
          }
        : { /* a model the host serves without levels: the precise resolve names no reasoning cell */ },
  }
  const { ctx } = fakeContext({ root: tempRoot('superworker-model-catalog-'), services: { llm } })
  const routes = await modelRoutesOf(ctx, { timeoutMs: 500 })
  assert.deepEqual(routes, [
    {
      provider: 'zai',
      model: 'glm-5.4',
      name: 'GLM-5.4',
      providerName: 'Z.ai',
      efforts: ['minimal', 'high'],
      defaultEffort: 'minimal',
    },
    { provider: 'zai', model: 'glm-5.5', name: 'GLM-5.5', providerName: 'Z.ai' },
  ], 'the levels ride only on the model that stated them; the other keeps the lenient absence')
})

test('A registry without the resolve verb lists every route with no levels at all', async () => {
  const llm = {
    listProviders: () => [{ id: 'zai', name: 'Z.ai' }],
    listModels: async () => [{ id: 'glm-5.4', name: 'GLM-5.4' }],
  }
  const { ctx } = fakeContext({ root: tempRoot('superworker-model-catalog-'), services: { llm } })
  const routes = await modelRoutesOf(ctx, { timeoutMs: 500 })
  assert.deepEqual(routes, [
    { provider: 'zai', model: 'glm-5.4', name: 'GLM-5.4', providerName: 'Z.ai' },
  ], 'no precise metadata on the host, no levels on the routes — and nothing invented')
})

test('One model whose resolve refuses loses only its own levels; its siblings and the answer stay whole', async () => {
  const llm = {
    listProviders: () => [{ id: 'zai', name: 'Z.ai' }],
    listModels: async () => [{ id: 'kept', name: 'Kept' }, { id: 'broken', name: 'Broken' }],
    resolveModelInfo: async (_provider, model) => {
      if (model === 'broken') throw new Error('the resolve blew up')
      return { reasoning: { efforts: [{ id: 'high', name: 'High' }], defaultEffort: 'high' } }
    },
  }
  const { ctx } = fakeContext({ root: tempRoot('superworker-model-catalog-'), services: { llm } })
  const routes = await modelRoutesOf(ctx, { timeoutMs: 500 })
  assert.equal(routes.length, 2, 'the refused resolve took no route down')
  assert.deepEqual(routes.find((route) => route.model === 'broken'), {
    provider: 'zai', model: 'broken', name: 'Broken', providerName: 'Z.ai',
  }, 'the broken model still lists, without levels')
  assert.deepEqual(routes.find((route) => route.model === 'kept')?.efforts, ['high'], 'the sibling keeps its own levels')
})

test('One model whose resolve never answers is cut at its leash; the query keeps its total budget', async () => {
  const llm = {
    listProviders: () => [{ id: 'zai', name: 'Z.ai' }],
    listModels: async () => [{ id: 'kept', name: 'Kept' }, { id: 'hung', name: 'Hung' }],
    resolveModelInfo: async (_provider, model) =>
      model === 'hung' ? new Promise(() => {}) : { reasoning: { efforts: [{ id: 'low', name: 'Low' }] } },
  }
  const { ctx } = fakeContext({ root: tempRoot('superworker-model-catalog-'), services: { llm } })
  const started = Date.now()
  const routes = await modelRoutesOf(ctx, { timeoutMs: 5_000, resolveTimeoutMs: 30 })
  const elapsed = Date.now() - started
  assert.ok(elapsed < 1_000, `the answer came at the resolve's own leash, not the total budget (${elapsed}ms)`)
  assert.equal(routes.length, 2, 'the hung resolve took no route down')
  assert.deepEqual(routes.find((route) => route.model === 'hung'), {
    provider: 'zai', model: 'hung', name: 'Hung', providerName: 'Z.ai',
  }, 'the hung model still lists, without levels')
  assert.deepEqual(routes.find((route) => route.model === 'kept')?.efforts, ['low'], 'the sibling keeps its own levels')
})

test('Resolves that lag past the total budget cost only their levels: every listed route still answers', async () => {
  const llm = {
    listProviders: () => [{ id: 'zai', name: 'Z.ai' }],
    listModels: async () => [{ id: 'm1', name: 'One' }, { id: 'm2', name: 'Two' }, { id: 'm3', name: 'Three' }],
    resolveModelInfo: async () => {
      /* Each resolve is slow but short of its own leash (150ms < 500ms), so resolves run well past
       * the query's total budget (35ms) — the shape of an aggregate provider listing many models
       * through a slow resolve, the accumulation the budget has to survive with its listing whole. */
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 150)
        if (typeof timer.unref === 'function') timer.unref()
      })
      return { reasoning: { efforts: [{ id: 'high', name: 'High' }], defaultEffort: 'high' } }
    },
  }
  const agentDefaultModel = { currentSelection: () => ({ provider: 'zai', model: 'm1' }) }
  const { ctx } = fakeContext({ root: tempRoot('superworker-model-catalog-'), services: { llm, agentDefaultModel } })
  const started = Date.now()
  const catalog = await modelCatalogOf(ctx, { timeoutMs: 35, resolveTimeoutMs: 500 })
  const elapsed = Date.now() - started
  assert.ok(elapsed < 1_000, `the answer came at the total budget, not when the resolves settled (${elapsed}ms)`)
  assert.equal(catalog.complete, false, 'a budget overrun marks the answer incomplete')
  assert.deepEqual(catalog.models, [
    { id: 'zai/m1', label: 'One', group: 'Z.ai' },
    { id: 'zai/m2', label: 'Two', group: 'Z.ai' },
    { id: 'zai/m3', label: 'Three', group: 'Z.ai' },
  ], 'every route the provider listed answers even though none of its resolves settled by the deadline: the overrun costs levels, never routes')
  assert.deepEqual(catalog.defaultModel, { id: 'zai/m1', label: 'One' }, 'the default route answers from the same whole listing; no level settled, none is stated')
})

test('The /models answer carries the levels per model, and the default route with its own', async () => {
  const llm = {
    listProviders: () => [{ id: 'zai', name: 'Z.ai' }],
    listModels: async () => [{ id: 'glm-5.4', name: 'GLM-5.4' }],
    resolveModelInfo: async () => ({
      reasoning: { efforts: [{ id: 'minimal', name: 'Minimal' }, { id: 'high', name: 'High' }], defaultEffort: 'minimal' },
    }),
  }
  /* The deployment's own default states an effort: the default route answers it, not the adapter's. */
  const agentDefaultModel = { currentSelection: () => ({ provider: 'zai', model: 'glm-5.4', reasoningEffort: 'high' }) }
  const { ctx } = fakeContext({ root: tempRoot('superworker-model-catalog-'), services: { llm, agentDefaultModel } })
  const catalog = await modelCatalogOf(ctx, { timeoutMs: 500 })
  assert.deepEqual(catalog.models, [
    {
      id: 'zai/glm-5.4',
      label: 'GLM-5.4',
      group: 'Z.ai',
      efforts: ['minimal', 'high'],
      defaultEffort: 'minimal',
    },
  ], 'the levels ride the /models entries exactly as the host stated them')
  assert.deepEqual(catalog.defaultModel, {
    id: 'zai/glm-5.4',
    label: 'GLM-5.4',
    efforts: ['minimal', 'high'],
    defaultEffort: 'high',
  }, 'the default route answers the deployment\'s own named effort, with the model\'s levels beside it')
})

test('A default route with no named effort answers the adapter default; neither stated, the cell stays out', async () => {
  const llm = {
    listProviders: () => [{ id: 'zai', name: 'Z.ai' }],
    listModels: async () => [{ id: 'glm-5.4', name: 'GLM-5.4' }],
    resolveModelInfo: async () => ({
      reasoning: { efforts: [{ id: 'minimal', name: 'Minimal' }] },
    }),
  }
  /* The deployment names the default route whole but no effort for it: the adapter default is what
   * the model opens at, so that is what the reading answers. */
  const agentDefaultModel = { currentSelection: () => ({ provider: 'zai', model: 'glm-5.4' }) }
  const { ctx } = fakeContext({ root: tempRoot('superworker-model-catalog-'), services: { llm, agentDefaultModel } })
  const catalog = await modelCatalogOf(ctx, { timeoutMs: 500 })
  assert.deepEqual(catalog.defaultModel, {
    id: 'zai/glm-5.4',
    label: 'GLM-5.4',
    efforts: ['minimal'],
  }, 'no deployment effort, no adapter default: the cell is absent, not guessed')
})

test('A hanging sibling model does not starve a faster sibling\'s reasoning levels', async () => {
  const llm = {
    listProviders: () => [{ id: 'zai', name: 'Z.ai' }],
    listModels: async () => [{ id: 'slow-first', name: 'Slow' }, { id: 'fast-second', name: 'Fast' }],
    resolveModelInfo: async (_provider, model) => {
      if (model === 'slow-first') return new Promise(() => {})
      return { reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'low' } }
    },
  }
  const { ctx } = fakeContext({ root: tempRoot('superworker-model-catalog-'), services: { llm } })
  const started = Date.now()
  const routes = await modelRoutesOf(ctx, { timeoutMs: 500, resolveTimeoutMs: 40 })
  const elapsed = Date.now() - started
  assert.ok(elapsed < 1_000, `the read bounded at timeoutMs (${elapsed}ms)`)
  assert.deepEqual(routes.find((route) => route.model === 'slow-first'), {
    provider: 'zai',
    model: 'slow-first',
    name: 'Slow',
    providerName: 'Z.ai',
  }, 'the hanging model still lists without levels')
  assert.deepEqual(routes.find((route) => route.model === 'fast-second'), {
    provider: 'zai',
    model: 'fast-second',
    name: 'Fast',
    providerName: 'Z.ai',
    efforts: ['low', 'high'],
    defaultEffort: 'low',
  }, 'the faster sibling resolved concurrently and kept its levels despite being listed after the hung model')
})

test('A resolve that outlives its leash receives an aborted AbortSignal', async () => {
  let receivedSignal
  let abortFired = false
  const llm = {
    listProviders: () => [{ id: 'zai', name: 'Z.ai' }],
    listModels: async () => [{ id: 'hung', name: 'Hung' }],
    resolveModelInfo: async (_provider, _model, signal) => {
      receivedSignal = signal
      signal?.addEventListener('abort', () => { abortFired = true }, { once: true })
      return new Promise(() => {})
    },
  }
  const { ctx } = fakeContext({ root: tempRoot('superworker-model-catalog-'), services: { llm } })
  const routes = await modelRoutesOf(ctx, { timeoutMs: 5_000, resolveTimeoutMs: 30 })
  assert.equal(routes.length, 1)
  assert.ok(receivedSignal instanceof AbortSignal, 'resolveModelInfo receives an AbortSignal as its 3rd argument')
  assert.equal(receivedSignal.aborted, true, 'the signal is aborted when the resolve leash fires')
  assert.equal(abortFired, true, 'the abort event fires when the leash times out')
})

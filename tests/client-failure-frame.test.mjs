/* Failure code preservation on pushed frames and locale placeholder parity for lifecycle words.
 *
 *   node --test tests/client-failure-frame.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { failureInFrame } from '../src/client/seams/data.ts'
import { zh } from '../src/client/locales/zh.ts'
import { en } from '../src/client/locales/en.ts'

test('failureInFrame preserves known codes verbatim and normalizes unknown codes', () => {
  assert.deepEqual(failureInFrame({ code: 'not-connected' }), { code: 'not-connected' })
  assert.deepEqual(
    failureInFrame({ code: 'config-unreadable', detail: 'bad json' }),
    { code: 'config-unreadable', detail: 'bad json' },
  )
  assert.deepEqual(
    failureInFrame({ code: 'host-offline', detail: '' }),
    { code: 'host-offline' },
    'empty detail is omitted rather than carried as blank',
  )
  assert.deepEqual(
    failureInFrame({ code: 'something-foreign', detail: 'boom' }),
    { code: 'transport-failed', detail: 'boom' },
    'unknown codes map to transport-failed while keeping detail',
  )
  assert.deepEqual(
    failureInFrame({ code: '__proto__' }),
    { code: 'transport-failed' },
    'inherited object keys never pass as known codes',
  )
})

test('zh and en locale tables have identical key sets and matching placeholders', () => {
  const zhKeys = Object.keys(zh).sort()
  const enKeys = Object.keys(en).sort()
  assert.deepEqual(enKeys, zhKeys, 'zh and en key sets must match')
  const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/gu)].map((m) => m[1]).sort()
  for (const key of zhKeys) {
    assert.deepEqual(placeholders(en[key]), placeholders(zh[key]), `placeholder mismatch for ${key}`)
  }
})

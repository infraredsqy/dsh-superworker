/* The two endpoints of the config section: locks in "what the engine's printed lines parse into",
 * "what a write lands on disk", and "where the reading's candidate words come from".
 *
 * Reading parses the lines the words layer prints; writing hands a `config set` line to that same
 * words layer — keys and values pass through unfiltered for it to judge (an unknown key or a value
 * outside the knob's kind is refused, nothing is written, and its own sentence rides back as
 * `detail`), and no path under `.superworker` is assembled locally. The candidates a dropdown row
 * offers are read off the engine's own declaration, not spelled here: the table this half hands is
 * the declaration read key by key.
 *
 *   node --test tests/
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { acceptedLayers, BUILTIN_KNOBS, declaredKnobSpecs, knobSpecs, loadPlugins } from 'superworker-core'
import { SuperworkerRecordsGateway } from '../src/host/gateway.ts'
import { PANEL_PREF_DEFAULTS } from '../src/host/settings-fields.ts'
import { disabledPluginsOf } from '../src/host/settings-readers.ts'
import { shippedPluginsDir } from '../src/host/skill-paths.ts'
import { declaredKnobs, knobOwnersOf, parseConfigList, withDeclaredKnobs } from '../src/host/project-config.ts'
import { pinHome } from './helpers/env.mjs'
import { fakeContext } from './helpers/host-context.mjs'
import { bareStage, sharedOnce, withStage } from './helpers/stage.mjs'
import { project as throwaway } from './helpers/superworker-project.mjs'

/* One machine layer for this file: the global settings layer lives in the home directory, and
 * `SUPERWORKER_HOME_DIR` is the engine's own switch for it — a test may not read the developer's own home. */
const pinned = pinHome(['SUPERWORKER_HOME_DIR'], 'superworker-host-config-home-')
after(pinned.restore)

/** The document a local `config list` prints, verbatim: one cell per knob, values typed. */
const LISTED = [
  '{',
  '  "max_agents": {"value": 1, "source": "project"},',
  '  "test_tier": {"value": "full", "source": "project"},',
  '  "worktree_mode": {"value": "off", "source": "project"},',
  '  "issue_repair": {"value": "on", "source": "builtin"}',
  '}',
].join('\n')

/** A throwaway project: `.superworker` laid down by the engine itself, closed again when the case is done. */
const project = () => throwaway('superworker-host-config-')

/* The shipped plugins' declaration is one static answer for the whole file: the folded knob table
 * and the plugin scan are each read once here, and every case below reads that same result. The
 * parameterized `declaredKnobs(list)` reads stay per-case — the list is what those cases judge. */
const knobsDeclared = declaredKnobs()
const pluginsShipped = loadPlugins(shippedPluginsDir())

/** One throwaway project for the cases that only read it: laid down on first use, closed once at the end of the file. A read never writes, so the sharing cannot move what any of these cases judges; the cases that fixture-write and every write door keep a project of their own. */
const sharedReadProject = sharedOnce(project, (stage) => stage.done())

test('The document the tool prints: every value and the layer it lives on both read out', () => {
  const entries = parseConfigList(LISTED)

  /* The keys are whatever the engine printed: no list is maintained here — what's printed is what's parsed. */
  assert.deepEqual(Object.keys(entries).sort(), ['issue_repair', 'max_agents', 'test_tier', 'worktree_mode'])
  /* The value keeps the type the engine gave it; the layer is the engine's own layer word. */
  assert.deepEqual(entries['max_agents'], { value: 1, layer: 'project' })
  assert.deepEqual(entries['test_tier'], { value: 'full', layer: 'project' })
  assert.deepEqual(entries['worktree_mode'], { value: 'off', layer: 'project' })
  assert.deepEqual(entries['issue_repair'], { value: 'on', layer: 'builtin' })
})

test('The global layer: the reading says `global`, and no path is decoded from it', () => {
  const entries = parseConfigList('{"issue_repair": {"value": "off", "source": "global"}}')

  assert.deepEqual(entries['issue_repair'], { value: 'off', layer: 'global' })
})

/*
 * A host-keyed cell is the one kind whose entries can come from several layers at once: a line stating
 * its own harness's route while the project keeps the other harness's. The engine spells `source` in
 * the value's own shape, so this reader gets one layer per host without knowing which kinds exist.
 */
test('A host-keyed cell reads one layer per host, so no host wears another\'s provenance', () => {
  const entries = parseConfigList([
    '{"model": {"value": {"dsh": "ollama/qwen3-4b", "antigravity": "hydrogen"},',
    '            "source": {"dsh": "project", "antigravity": "cycle"}}}',
  ].join('\n'))

  assert.deepEqual(entries['model'], {
    value: { dsh: 'ollama/qwen3-4b', antigravity: 'hydrogen' },
    layer: null,
    sources: { dsh: 'project', antigravity: 'cycle' },
  }, 'the per-host layers are the cell\'s own answer, not the narrowest layer that said anything')
})

test('A layer word this half does not know reads as no layer rather than an invented one', () => {
  const entries = parseConfigList('{"test_tier": {"value": "minimal", "source": "nobody knows this layer"}}')

  assert.deepEqual(entries['test_tier'], { value: 'minimal', layer: null })
})

test('Anything but the document is dropped: a warning line, a partial read, a value that is not a cell', () => {
  /* The engine prints one JSON document; a line of prose in front of it means the two halves disagree,
   * and reading no entries is the honest answer — the panel then draws "absent from the records". */
  assert.deepEqual(parseConfigList('Warning: spawner is not a configurable key'), {})
  assert.deepEqual(parseConfigList(''), {})
  assert.deepEqual(parseConfigList('null'), {})
  assert.deepEqual(parseConfigList('[]'), {})
  /* A cell that is not `{ value, source }` claims no key. */
  assert.deepEqual(parseConfigList('{"max_agents": 3}'), {})
  assert.deepEqual(Object.keys(parseConfigList('{"max_agents": {"value": 2, "source": "project"}}')), ['max_agents'])
})

test('The cells this half hands are the engine\'s own declaration, read key by key — not a second list', async () => {
  const knobs = await knobsDeclared
  assert.ok(Object.keys(knobs).length > 0, 'the engine declares at least one knob; an empty table would hand the panel nothing')
  for (const [key, spec] of Object.entries(knobSpecs())) {
    const declared = spec.values === undefined || spec.values.length === 0 ? undefined : [...spec.values]
    assert.deepEqual(knobs[key]?.options, declared, `${key}: the candidates are the declaration's, whatever the declaration says`)
    assert.deepEqual(knobs[key]?.layers, [...acceptedLayers(spec)], `${key}: the layers are the declaration's own`)
  }
})

test('A plugin-declared word knob\'s vocabulary rides the same read: the pipeline plugin\'s answer declares exactly technical / plain', async () => {
  const knobs = await knobsDeclared

  /* The plugin half reaches this table only through the engine's own declaration read
   * (`declaredKnobSpecs` folded into `knobSpecs`): the values are the shipped declaration's, in its
   * order — a second spelling here would drift from the plugin the engine answers from. */
  assert.deepEqual(knobs['answer']?.options, ['technical', 'plain'], 'the plugin\'s word knob is read off the shipped declaration, not dropped')
})

test('The four inspections state a factory number in their own declaration', async () => {
  /* The number a line is judged against has one home: the declaration's `default`, the last layer of
   * the chain every workspace and every pipeline reads. The settings page writes the project and the
   * line layers only, so the factory number is what a fresh project runs on before anyone says a
   * word. Read through the engine's own merge, over the folders this package ships. */
  const scan = await pluginsShipped
  const specs = knobSpecs(declaredKnobSpecs(scan.folders))
  const factory = {
    split_line_threshold: 1500,
    max_review_rounds: 1,
    issue_pool_weight_limit: 40,
    test_seconds_limit: 60,
  }
  for (const [key, value] of Object.entries(factory)) {
    assert.equal(specs[key]?.default, value, `${key}: the declaration carries its factory number`)
  }

  /* The rest of the four inspections' shape is the same shape: each names a switch and its line, each
   * hangs under the code suite (`requires`), and the switch stays on so installing the plugin is the
   * consent. */
  const subscribed = ['issue_pool', 'issue_pool_weight_limit', 'test_audit', 'test_seconds_limit', 'file_split', 'split_line_threshold']
  for (const key of subscribed) {
    assert.ok(key in specs, `${key}: declared by a shipped inspection`)
  }
  const knobs = await knobsDeclared
  const ownerOf = { issue_pool_weight_limit: 'issue', test_seconds_limit: 'test-audit', split_line_threshold: 'file-split' }
  for (const [key, plugin] of Object.entries(ownerOf)) {
    assert.deepEqual(knobs[key]?.requires, ['code'], `${key}: the inspection hangs under the code suite, as its declaration names it`)
    assert.equal(knobs[key]?.plugin, plugin, `${key}: the inspection's knob names the plugin that declares it`)
  }
  for (const key of ['code', 'test_tier', 'doc_sync']) {
    assert.equal(knobs[key]?.plugin, 'code', `${key}: the suite's own knob names the suite that declares it`)
    assert.equal(knobs[key]?.requires, undefined, `${key}: the suite names no parent of its own`)
  }
  for (const key of Object.keys(BUILTIN_KNOBS)) {
    assert.equal(knobs[key]?.plugin, undefined, `${key}: a built-in setting subscribes to no plugin`)
    assert.equal(knobs[key]?.requires, undefined, `${key}: a built-in setting names no parent plugin`)
  }
})

test('Installing an inspection enables it everywhere: its knobs arrive already switched on and already numbered', async () => {
  /* The panel's disabled list is machine-wide, and the settings page is its one writer. Reading the
   * table with that list is what the project page does: a disabled plugin contributes no knobs at all,
   * so its rows do not exist. Taking one name off the list is the whole install, and the declaration's
   * own cells are what the reader then sees in force — no workspace, no second switch. */
  const shipped = PANEL_PREF_DEFAULTS.disabledPlugins
  const off = await declaredKnobs([...shipped])
  for (const key of ['review_auto', 'max_review_rounds', 'file_split', 'split_line_threshold']) {
    assert.equal(off[key], undefined, `${key}: an uninstalled inspection contributes no row`)
  }

  const installed = await declaredKnobs(shipped.filter((id) => id !== 'review'))
  for (const key of ['review_auto', 'max_review_rounds']) {
    assert.ok(key in installed, `${key}: installing the plugin is the one act that makes the row appear`)
  }
  assert.equal(installed['review_auto'] !== undefined, true)
  const scan = await pluginsShipped
  const specs = knobSpecs(declaredKnobSpecs(scan.folders))
  assert.equal(specs['review_auto']?.default, 'off', 'factory default is general/off')
  assert.equal(specs['max_review_rounds']?.default, 1, 'the line is already numbered: the review round happens at once')
})

test('The host reads the same factory list the panel does: no recorded list means the factory one, an empty one means everything installed', () => {
  /* The panel's factory and the host's answer have to be one answer, or a machine with the settings
   * document still unread would install the three inspections on the way in. */
  assert.deepEqual([...disabledPluginsOf(null)], [...PANEL_PREF_DEFAULTS.disabledPlugins])
  assert.deepEqual([...disabledPluginsOf({})], [...PANEL_PREF_DEFAULTS.disabledPlugins])
  /* A recorded empty list is the reader's own answer: everything installed. */
  assert.deepEqual([...disabledPluginsOf({ disabledPlugins: [] })], [])
  /* Unwrapped from the volatile reference the host hands around, and kept in the panel's own order. */
  assert.deepEqual(
    [...disabledPluginsOf({ disabledPlugins: { get: () => ['test-audit', 'nope', 'review', 42] } })],
    ['review', 'test-audit'],
  )
})

test('Two plugins sharing a name: the dependency follows the folder the merge folds, so a broken first cell claims nothing', async () => {
  /* A folder whose cell the engine's gate turns away (an integer stating a word) names the key but cannot
   * hold it; the next folder that can take the cell keeps the name. This is the same first-claim rule the
   * merged table folds by — read here through the host's own ownership table, on folders laid out by hand
   * so the case does not depend on any shipped declaration drifting into a collision. */
  const folders = [
    {
      name: 'aaa-broken', folder: '/plugins/aaa-broken', problems: [],
      decl: { requires: ['code'], knobs: { shared_knob: { kind: 'integer', default: 'not-a-number', summary: 's' } } },
    },
    {
      name: 'zzz-sound', folder: '/plugins/zzz-sound', problems: [],
      decl: { requires: ['art'], knobs: { shared_knob: { kind: 'integer', default: 7, summary: 's' } } },
    },
  ]
  const owners = knobOwnersOf(folders)
  assert.equal(owners.size, 1, 'only the key the merge really folds is owned')
  assert.equal(owners.get('shared_knob')?.plugin, 'zzz-sound', 'the cell the gate turns away claims no name: the sound folder owns it')
  assert.deepEqual(owners.get('shared_knob')?.requires, ['art'], 'the parents are the owning folder\'s, not the first folder that named the key')

  /* The spec and the ownership are one read: the merged cell is that same folder's. */
  assert.equal(knobSpecs(declaredKnobSpecs(folders))['shared_knob']?.default, 7, 'the spec comes from the folder the ownership names')
})

test('A plugin naming a built-in setting owns no knob: the plugin\'s declaration never lands on the engine\'s own cell', async () => {
  const folders = [{
    name: 'shadowing', folder: '/plugins/shadowing', problems: [],
    decl: { requires: ['code'], knobs: { max_agents: { kind: 'integer', default: 9, summary: 's' } } },
  }]

  assert.equal(knobOwnersOf(folders).has('max_agents'), false, 'a name the engine\'s own list holds belongs to no plugin')
  /* And the merge keeps the built-in cell, so there is no plugin declaration for those cells to describe either. */
  assert.equal(knobSpecs(declaredKnobSpecs(folders))['max_agents']?.default, 3, 'the built-in cell stays in force')
})

test('The plugin and requires cells lay onto printed entries only, like options and layers', async () => {
  /* The lay-on is what this case holds: a cell the table carries rides the entry the reading printed. */
  const knobs = await knobsDeclared
  const entries = withDeclaredKnobs(
    parseConfigList('{"issue_pool_weight_limit": {"value": 40, "source": "project"}}'),
    knobs,
  )
  const declared = knobs['issue_pool_weight_limit']
  assert.deepEqual(entries['issue_pool_weight_limit'], {
    value: 40, layer: 'project',
    layers: declared.layers, plugin: declared.plugin, requires: declared.requires,
  }, 'the plugin\'s own cells ride the entry the reading holds')

  /* Cells ride on readings and never stand alone: a key the tool did not print gets no entry. */
  assert.deepEqual(withDeclaredKnobs({}, knobs), {})
})

test('Cells are laid onto the parsed entries: only keys the declaration knows, nothing fabricated for the rest', async () => {
  const knobs = await knobsDeclared
  const entries = withDeclaredKnobs(parseConfigList(LISTED), knobs)
  assert.deepEqual(entries['worktree_mode'], {
    value: 'off', layer: 'project', options: knobs['worktree_mode'].options, layers: knobs['worktree_mode'].layers,
  })
  assert.deepEqual(entries['test_tier'], {
    value: 'full', layer: 'project', options: knobs['test_tier'].options, layers: knobs['test_tier'].layers,
    plugin: knobs['test_tier'].plugin,
  }, 'a plugin-declared key carries the plugin cell beside its vocabulary; a built-in one carries none')
  assert.deepEqual(entries['max_agents'], {
    value: 1, layer: 'project', layers: knobs['max_agents'].layers,
  }, 'a key with no declared vocabulary carries no candidates, and its layers still ride')
  assert.deepEqual(entries['issue_repair'], { value: 'on', layer: 'builtin' }, 'a key the tool printed but the declaration does not know is untouched')
  /* A key the declaration knows but the tool never printed gets no entry: cells ride on readings, never stand alone. */
  assert.deepEqual(withDeclaredKnobs({}, knobs), {})
})

test('A read answers `config list` at this workspace root; the table is the lines it printed', async () => {
  const stage = await sharedReadProject()
  const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
  const reading = await gateway.readConfig('s1', '')

  assert.equal(reading.ok, true, reading.refusal?.detail)
  assert.equal(reading.workspaceRoot, stage.root, 'reads this session\'s own root')
  assert.equal(reading.refusal, null, 'the success branch carries no refusal')
  assert.deepEqual(
    reading.entries['worktree_mode'],
    {
      value: 'off', layer: 'project', options: (await knobsDeclared)['worktree_mode'].options, layers: (await knobsDeclared)['worktree_mode'].layers,
    },
    'init lands general preset fields on project layer, and the declaration\'s cells ride along',
  )
  assert.equal(reading.entries['max_agents']?.layer, 'builtin')
  assert.equal(reading.entries['max_agents']?.options, undefined, 'a key with no declared vocabulary carries no candidates')
})

test('A failed read: it says so plainly, invents no line, and the reason is still the engine\'s own', async () => {
  await withStage(await project(), async (stage) => {
    /* A project settings file that is not JSON: the engine refuses, and its sentence is the detail. */
    writeFileSync(join(stage.root, '.superworker', 'config.json'), '{ this is not json')
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    const reading = await gateway.readConfig('s1', '')

    /* The reason is a code, and the engine's own words ride along as the detail: those words are not
     * this plugin's to translate, and the panel prints them as they came. */
    assert.equal(reading.ok, false)
    assert.equal(reading.text, '', 'on failure nothing goes into text — that sentence has no language')
    assert.equal(reading.refusal?.code, 'tool-refused')
    assert.ok((reading.refusal?.detail ?? '').length > 0, 'the engine said why; the reason is in detail')
    assert.deepEqual(reading.entries, {})
  })
})

/** A line laid down in state.json, the target of the line door's reads and writes. */
function seedLine(root, cycleId) {
  writeFileSync(join(root, '.superworker', 'state.json'), JSON.stringify({
    cycles: [{
      id: cycleId, title: `cycle ${cycleId}`, holding: [], path: [],
      created_at: '2020-01-01T00:00:00Z', updated_at: '2020-01-01T00:00:00Z',
    }],
  }, null, 2), 'utf8')
}

test('The line door reads what one line sees, and the write lands in that line\'s own slot', async () => {
  await withStage(await project(), async (stage) => {
    seedLine(stage.root, 'c1')
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)

    const write = await gateway.setLineConfig('s1', '', 'c1', 'parallel', '2')
    assert.equal(write.ok, true, write.detail)
    const reading = await gateway.readLineConfig('s1', '', 'c1')
    assert.equal(reading.ok, true, reading.refusal?.detail)
    assert.deepEqual(reading.entries['parallel'], {
      value: 2, layer: 'cycle', layers: (await knobsDeclared)['parallel'].layers,
    }, 'the line layer speaks, and the knob\'s own cells ride')

    // The record slot is the landing spot: the same one the planner folds.
    const state = JSON.parse(readFileSync(join(stage.root, '.superworker', 'state.json'), 'utf8'))
    assert.deepEqual(state.cycles[0].policies, { parallel: 2 })

    const clear = await gateway.unsetLineConfig('s1', '', 'c1', 'parallel')
    assert.equal(clear.ok, true, clear.detail)
    const cleared = JSON.parse(readFileSync(join(stage.root, '.superworker', 'state.json'), 'utf8'))
    assert.deepEqual(cleared.cycles[0].policies, {})
  })
})

test('The project door takes one entry off, so the wider layer answers again', async () => {
  await withStage(await project(), async (stage) => {
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    const write = await gateway.setConfig('s1', '', 'worktree_mode', 'reuse')
    assert.equal(write.ok, true, write.detail)
    assert.equal((await gateway.readConfig('s1', '')).entries['worktree_mode']?.layer, 'project')

    /* The one road off this layer: a knob whose absence is a reading (the route) has no other way back
     * to what the layer below says, and a knob with a factory value proves it lands where it should. */
    const clear = await gateway.unsetConfig('s1', '', 'worktree_mode')
    assert.equal(clear.ok, true, clear.detail)
    const after = await gateway.readConfig('s1', '')
    assert.equal(after.entries['worktree_mode']?.layer, 'builtin', 'the factory cell shows through again')
    const file = JSON.parse(readFileSync(join(stage.root, '.superworker', 'config.json'), 'utf8'))
    assert.equal('worktree_mode' in file, false, 'the entry is gone from the project file, not set to a word')
  })
})

test('The route row arrives with the reading: this host\'s own routes, grouped by the provider that runs them', async () => {
  const stage = await sharedReadProject()
  /* The registry is a host service, read structurally: the two list verbs are all this half asks of
   * it. One provider refuses its list, and its silence takes no other provider's routes with it. */
  const llm = {
    listProviders: () => [{ id: 'zai', name: 'Z.ai' }, { id: 'google', name: 'Google' }, { id: 'dead', name: 'Down' }],
    listModels: async (provider) => {
      if (provider === 'dead') throw new Error('no credential')
      return provider === 'zai'
        ? [{ id: 'glm-5.4', name: 'GLM-5.4' }]
        : [{ id: 'flash', name: 'Flash-Lite' }, { id: 'pro', name: 'Pro' }]
    },
  }
  const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root, services: { llm } }).ctx)
  const reading = await gateway.readConfig('s1', '')
  assert.deepEqual(reading.routes, [
    { provider: 'zai', model: 'glm-5.4', name: 'GLM-5.4', providerName: 'Z.ai' },
    { provider: 'google', model: 'flash', name: 'Flash-Lite', providerName: 'Google' },
    { provider: 'google', model: 'pro', name: 'Pro', providerName: 'Google' },
  ], 'the ids are the value, the names are the label, and one dead provider costs nobody else a route')

  /* A host with no registry answers no routes at all: the row still stands on the route in force and
   * still takes a typed one, so nothing becomes unreachable. */
  const bare = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
  assert.deepEqual((await bare.readConfig('s1', '')).routes, [])
})

test('A line the record does not have is the engine\'s refusal, on the same reading shape', async () => {
  const stage = await sharedReadProject()
  const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
  const reading = await gateway.readLineConfig('s1', '', 'nope')
  assert.equal(reading.ok, false)
  assert.ok((reading.refusal?.detail ?? '').length > 0, 'the engine said why')
  assert.deepEqual(reading.entries, {})
})

/** A node laid on the graph, the target of the node door's reads and writes. */
function seedNode(root, nodeId) {
  const path = join(root, '.superworker', 'ideas.json')
  const held = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
  held.nodes = { ...(held.nodes ?? {}), [nodeId]: { status: 'todo', title: `cell ${nodeId}`, mode: 'auto', dependencies: [] } }
  writeFileSync(path, JSON.stringify(held), 'utf8')
}

test('The node door reads what one node sees, and the write lands in that node\'s own slot', async () => {
  await withStage(await project(), async (stage) => {
    seedNode(stage.root, 'n-1')
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)

    const write = await gateway.setNodeConfig('s1', '', 'n-1', 'host', 'antigravity')
    assert.equal(write.ok, true, write.detail)
    const reading = await gateway.readNodeConfig('s1', '', 'n-1')
    assert.equal(reading.ok, true, reading.refusal?.detail)
    assert.equal(reading.entries['host']?.layer, 'node', 'the node layer speaks')

    // The node's own config.json is the landing spot: the same one dispatch routing folds.
    const ownPath = join(stage.root, '.superworker', 'nodes', 'n-1', 'config.json')
    assert.deepEqual(JSON.parse(readFileSync(ownPath, 'utf8')), { host: 'antigravity' })

    const clear = await gateway.unsetNodeConfig('s1', '', 'n-1', 'host')
    assert.equal(clear.ok, true, clear.detail)
    const cleared = await gateway.readNodeConfig('s1', '', 'n-1')
    assert.equal(cleared.entries['host']?.layer, 'builtin', 'the factory cell shows through again')
    assert.equal('host' in JSON.parse(readFileSync(ownPath, 'utf8')), false, 'the entry is gone from the node file, not set to a word')
  })
})

test('A node the graph does not have is the engine\'s refusal, and no node layer is minted for it', async () => {
  const stage = await sharedReadProject()
  const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
  const reading = await gateway.readNodeConfig('s1', '', 'nope')
  assert.equal(reading.ok, false)
  assert.ok((reading.refusal?.detail ?? '').length > 0, 'the engine said why')
  assert.deepEqual(reading.entries, {})
  const write = await gateway.setNodeConfig('s1', '', 'nope', 'host', 'antigravity')
  assert.equal(write.ok, false, 'the write refuses too')
  assert.equal(existsSync(join(stage.root, '.superworker', 'nodes', 'nope')), false, 'no directory for a stranger')
})

test('The global door reads the machine layer alone, and the write lands in the home copy', async () => {
  await withStage(await project(), async (stage) => {
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    const reading = await gateway.readGlobalConfig('s1', '')
    assert.equal(reading.ok, true, reading.refusal?.detail)
    // Both `when_shelved` and `parallel` take the wide layers too, so they read here at their factory values.
    assert.equal(reading.entries['when_shelved']?.layer, 'builtin')
    assert.equal(reading.entries['parallel']?.layer, 'builtin')
    assert.equal(reading.entries['answer']?.layer, 'builtin')

    const write = await gateway.setGlobalConfig('s1', '', 'max_agents', '5')
    assert.equal(write.ok, true, write.detail)
    const after = await gateway.readGlobalConfig('s1', '')
    assert.deepEqual(after.entries['max_agents'], {
      value: 5, layer: 'global', layers: (await knobsDeclared)['max_agents'].layers,
    })
    assert.equal((await gateway.readConfig('s1', '')).entries['max_agents']?.layer, 'global', 'the machine value shows through the wide reading too')
  })
})

test('The global door works without a session or a .superworker project directory', async () => {
  await withStage(bareStage('superworker-non-project-'), async (stage) => {
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    const reading = await gateway.readGlobalConfig('', '')
    assert.equal(reading.ok, true, reading.refusal?.detail)
    assert.ok(reading.entries['answer'] !== undefined, 'answer knob is present without a project record')

    const write = await gateway.setGlobalConfig('', '', 'answer', 'plain')
    assert.equal(write.ok, true, write.detail)
    const after = await gateway.readGlobalConfig('', '')
    assert.equal(after.ok, true, after.refusal?.detail)
    assert.equal(after.entries['answer']?.value, 'plain')
    assert.equal(after.entries['answer']?.layer, 'global')
  })
})

/* ---- the starter preset: the facts the project door carries, and the two writes ---- */

test('The project door carries the starter-preset facts, and a preset-born project matches the factory preset', async () => {
  const stage = await sharedReadProject()
  const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
  const reading = await gateway.readConfig('s1', '')
  assert.equal(reading.ok, true, reading.refusal?.detail)
  assert.equal(reading.preset?.globalPreset, 'general', 'with no machine layer the factory starter is in force')
  assert.equal(reading.preset?.projectPreset, 'general', 'init landed the preset fields, and the project states that preset whole')
  assert.equal(reading.preset?.differsFromGlobal, false, 'no difference is the ordinary reading')
  assert.equal(reading.preset?.missingCode, false, 'the explicit code setting is there')
})

test('The facts answer the machine layer: switching the starter preset turns the standing into a difference, and the project keeps its birth preset', async () => {
  await withStage(await project(), async (stage) => {
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    const write = await gateway.applyGlobalPreset('s1', '', 'code')
    assert.equal(write.ok, true, write.detail)

    const reading = await gateway.readConfig('s1', '')
    assert.equal(reading.preset?.globalPreset, 'code', 'the machine layer now names code')
    assert.equal(reading.preset?.projectPreset, 'general', 'the project keeps the preset it was born with — a global change never reaches back')
    assert.equal(reading.preset?.differsFromGlobal, true, 'the difference is the fact the session notice and the panel banner are spelled from')
    assert.equal(reading.preset?.missingCode, false, 'a difference is not a missing code setting: the two facts stand apart')
  })
})

test('A project config without an explicit code setting reads as the legacy shape: missing, and stating no whole preset', async () => {
  await withStage(await project(), async (stage) => {
    writeFileSync(join(stage.root, '.superworker', 'config.json'), '{"review_auto":"on"}', 'utf8')
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    const reading = await gateway.readConfig('s1', '')
    assert.equal(reading.ok, true, reading.refusal?.detail)
    assert.equal(reading.preset?.missingCode, true, 'no explicit code word is the legacy shape')
    assert.equal(reading.preset?.projectPreset, null, 'a partial config states no whole preset')
    assert.equal(reading.preset?.differsFromGlobal, true, 'a field the project does not state differs from the preset in force')
  })
})

test('The line door and the machine door carry no preset facts: neither names a project', async () => {
  await withStage(await project(), async (stage) => {
    writeFileSync(join(stage.root, '.superworker', 'state.json'), JSON.stringify({
      cycles: [{ id: 'c1', title: 'one line', holding: [], path: [], created_at: '2020-01-01T00:00:00Z', updated_at: '2020-01-01T00:00:00Z' }],
    }), 'utf8')
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    assert.equal('preset' in (await gateway.readLineConfig('s1', '', 'c1')), false, 'the line door names a line, not a project standing')
    assert.equal('preset' in (await gateway.readGlobalConfig('s1', '')), false, 'the machine door names no project at all')
  })
})

test('The starter-preset write lands on the machine layer, and a word outside the two presets writes nothing', async () => {
  await withStage(await project(), async (stage) => {
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    /* The machine layer's starter cell as this case finds it (an earlier case may have written it):
     * the refused word is judged against this snapshot, not against any assumed factory state. */
    const before = (await gateway.readGlobalConfig('s1', '')).entries['starter_preset']

    /* The closed two-word vocabulary is the engine's own: the words layer judges the value, so a
     * foreign word answers as its refusal and nothing lands. */
    const refused = await gateway.setGlobalConfig('s1', '', 'starter_preset', 'studio')
    assert.equal(refused.ok, false, 'the words layer refuses a word outside the two presets')
    assert.deepEqual((await gateway.readGlobalConfig('s1', '')).entries['starter_preset'], before, 'the refused word changed nothing on the machine layer')

    const write = await gateway.setGlobalConfig('s1', '', 'starter_preset', 'general')
    assert.equal(write.ok, true, write.detail)
    const knobs = await knobsDeclared
    assert.deepEqual((await gateway.readGlobalConfig('s1', '')).entries['starter_preset'], {
      value: 'general', layer: 'global', options: knobs['starter_preset'].options, layers: knobs['starter_preset'].layers,
    }, 'the machine layer carries the word')
    /* And the project file is not the landing spot: this knob takes the machine layer alone. */
    const file = JSON.parse(readFileSync(join(stage.root, '.superworker', 'config.json'), 'utf8'))
    assert.equal('starter_preset' in file, false, 'the project config states no starter preset')
  })
})

test('The one-click backfill lands the preset\'s fields on the project layer, keeps what it does not own, and refuses a foreign name whole', async () => {
  await withStage(await project(), async (stage) => {
    /* The machine layer is put back on the factory starter first, so this case's difference reading
     * is its own and not the previous case's leftover flip. */
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    assert.equal((await gateway.setGlobalConfig('s1', '', 'starter_preset', 'code')).ok, true)

    writeFileSync(join(stage.root, '.superworker', 'config.json'), '{"note":"keep"}', 'utf8')
    const refused = await gateway.backfillProjectPreset('s1', '', 'studio')
    assert.equal(refused.ok, false, 'the name is judged before the first field is written')
    assert.deepEqual(JSON.parse(readFileSync(join(stage.root, '.superworker', 'config.json'), 'utf8')), { note: 'keep' }, 'nothing landed')

    const write = await gateway.backfillProjectPreset('s1', '', 'general')
    assert.equal(write.ok, true, write.detail)
    assert.deepEqual(JSON.parse(readFileSync(join(stage.root, '.superworker', 'config.json'), 'utf8')), {
      note: 'keep', code: 'off', node_review_rounds: 0, worktree_mode: 'off',
    }, 'the preset\'s fields are the project layer\'s own settings now, and the cell they do not own stays')

    const reading = await gateway.readConfig('s1', '')
    assert.equal(reading.preset?.missingCode, false, 'the explicit code setting is in')
    assert.equal(reading.preset?.projectPreset, 'general', 'the project states the backfilled preset whole')
    assert.equal(reading.preset?.differsFromGlobal, true, 'the backfilled project keeps its own choice — it does not chase the machine layer')
  })
})

/* ---- the machine reset: cleared whole, or refused whole ---- */

test('The reset clears the whole machine layer unfiltered: a disabled plugin\'s historical global key goes with the rest', async () => {
  await withStage(await project(), async (stage) => {
    /* The panel's switch has the review plugin off, yet its `review_auto` key sits on the machine
     * layer anyway — history predating the switch. The reset's sweep names no disable list on
     * purpose: a filtered words layer would not know the key and would refuse it as unknown, and
     * the key would survive every reset the panel ever runs. */
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx, 'superworker', { disabledPlugins: ['review'] })
    mkdirSync(join(pinned.home, '.superworker'), { recursive: true })
    writeFileSync(join(pinned.home, '.superworker', 'config.json'), JSON.stringify({ starter_preset: 'code', review_auto: 'on' }), 'utf8')

    const outcome = await gateway.resetGlobalConfig('s1', '')
    assert.equal(outcome.ok, true, outcome.detail)
    assert.deepEqual(
      JSON.parse(readFileSync(join(pinned.home, '.superworker', 'config.json'), 'utf8')),
      {},
      'the disabled plugin\'s key was cleared with the rest, not left behind',
    )
  })
})

test('A machine layer that cannot be enumerated refuses the reset whole: a partial reset is not disguised as success', async () => {
  await withStage(await project(), async (stage) => {
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    mkdirSync(join(pinned.home, '.superworker'), { recursive: true })
    const machineConfig = join(pinned.home, '.superworker', 'config.json')

    /* The global file holds a JSON document that is not an object: the engine refuses the
     * enumeration, so the reset has no key set to clear — answering ok here would clear
     * `starter_preset` alone (the layer's write rewrites the broken document wholesale) and call
     * that a successful reset. */
    writeFileSync(machineConfig, '[1, 2]', 'utf8')
    const outcome = await gateway.resetGlobalConfig('s1', '')
    assert.equal(outcome.ok, false, 'a reset whose enumeration failed must not answer ok')
    assert.equal(outcome.code, 'tool-refused')
    assert.match(String(outcome.detail ?? ''), /enumerated/, 'the refusal names the failed enumeration')

    /* Nothing was cleared: the refusal came before the first unset, and the file is as it was. */
    assert.equal(readFileSync(machineConfig, 'utf8'), '[1, 2]', 'the refused reset cleared nothing')
  })
})

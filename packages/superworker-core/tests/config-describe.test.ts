import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { open } from '../src/open';
import { answer } from '../src/words/router';
import type { WordsIO } from '../src/words/types';
import { makePristineRig, type PristineRig } from './helpers/pristine';
import { makeTempRoots } from './helpers/temp-roots';
import { idOn } from './helpers/words';

/**
 * `config describe`: the zero-leak default listing (dormant knobs out, top switches in), the named
 * batch with its strict unknown-key refusal and its `(inactive: ...)` marks, `--all`, and the
 * `guides:` block that names only the documents really in force in the asked scope. The shipped
 * `code` and `pipeline` plugins ride along so the gates are judged against the declarations the
 * package really carries. Facts are pinned as invariants (a block carries kind, default, layers,
 * value and source; a dormant name is absent), never as whole-output snapshots.
 */

const SHIPPED = fileURLToPath(new URL('../plugins', import.meta.url));
/** The shipped set this suite installs: the kit and its children, plus the pipeline text carrier. */
const KIT = ['code', 'pipeline', 'file-split', 'issue', 'test-audit'] as const;

const roots = makeTempRoots();

/** The pristine template, built once for the whole file: one init-ed project carrying the shipped kit (`makePristineRig`). */
let template: PristineRig;

beforeAll(async () => {
  template = await makePristineRig('superworker-config-describe-tpl-', {
    home: true,
    preset: 'code',
    build: (root) => {
      for (const name of KIT) cpSync(join(SHIPPED, name), join(root, 'plugins', name), { recursive: true });
    },
  });
});

afterAll(() => {
  template.cleanup();
});

afterEach(() => {
  roots.cleanup();
});

/**
 * One project per case: the template's record tree copied in small, and the shipped kit read in
 * place from the package. Only a case that lays its own plugin folder into `plugins/` (the guide
 * carriers below) gets the kit copied beside it, so the folder holds both.
 */
async function kitProject(ownPlugins = false): Promise<{ root: string; home: string }> {
  const root = template.fresh('superworker-config-describe-', { plugins: ownPlugins });
  roots.keep(root);
  const home = join(root, '_home');
  mkdirSync(home, { recursive: true });
  return { root, home };
}

function io(root: string, home: string, extra: Partial<WordsIO> = {}): WordsIO {
  return {
    root,
    homeDir: home,
    pluginsDir: existsSync(join(root, 'plugins')) ? join(root, 'plugins') : SHIPPED,
    ...extra,
  };
}

/** One `config describe` line, answered the way the tool answers it. */
async function askDescribe(root: string, home: string, keys: string[] = [], extra: Partial<WordsIO> = {}) {
  return answer(['config', 'describe', ...keys], io(root, home, extra));
}

/** One settings write through the words layer itself, so the chain the reading answers from is the written one. */
async function setKnob(root: string, home: string, key: string, value: string, flags: string[] = []) {
  const result = await answer(['config', 'set', key, value, ...flags], io(root, home));
  expect(result.code, result.stderr).toBe(0);
}

/** A lab plugin that carries guides and nothing else, laid into the project's own plugins folder. */
function guidePlugin(root: string, name: string, docs: Record<string, string>, whenKnob?: string): void {
  const cell: Record<string, unknown> = { path: 'docs/{lang}/intro.md' };
  if (whenKnob !== undefined) cell.when_knob = whenKnob;
  const folder = join(root, 'plugins', name);
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, 'plugin.json'),
    JSON.stringify({ summary: 'a guide carrier', guides: { intro: cell } }, null, 2),
    'utf8',
  );
  writeFileSync(join(folder, 'impl.mjs'), 'export function offer() { return null; }\n', 'utf8');
  for (const [rel, content] of Object.entries(docs)) {
    const path = join(folder, ...rel.split('/'));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, 'utf8');
  }
}

describe('the default listing: every active knob, each with its facts', () => {
  it('a knob block carries name, kind with its vocabulary, default, layers, value and source — and no meaning', async () => {
    const { root, home } = await kitProject();
    const out = (await askDescribe(root, home)).stdout;
    expect(out).toMatch(/^code$/mu);
    // A switch carries no vocabulary cell: the kind itself is its two legal values; a word knob names its own.
    expect(out).toContain('  switch — default: off — layers: node, cycle, project, global');
    expect(out).toMatch(/  value: on \(from project \.superworker\/config\.json\)/u);
    expect(out).toMatch(/^test_tier$/mu);
    expect(out).toContain('  word: full / minimal — default: full');
    expect(out).toMatch(/  value: full \(from factory default\)/u);
    // The meaning is the half a caller asking for a value already has; `--verbose` is the read that
    // wants it, and it is the only read that prints it.
    expect(out).not.toContain('whether this workspace, line or node carries');
    expect(out).not.toContain('how this project is verified');
  });

  it('--verbose adds each knob\'s meaning back, and the summary beside a guide', async () => {
    const { root, home } = await kitProject();
    const out = (await answer(['config', 'describe', '--verbose'], io(root, home))).stdout;
    expect(out).toContain('code — whether this workspace, line or node carries');
    expect(out).toContain('test_tier — how this project is verified');
    expect(out).toContain("the kit's knob readings");
  });

  it('the top switch itself stays listed whatever it reads, and the built-ins stay active knobs', async () => {
    const { root, home } = await kitProject();
    const out = (await askDescribe(root, home)).stdout;
    expect(out).toMatch(/^node_review_rounds$/mu);
    expect(out).toMatch(/^worktree_mode$/mu);
    expect(out).toMatch(/  value: off \(from factory default\)/u); // worktree_mode: off in a non-git project
    expect(out).toMatch(/^on_review_limit$/mu);
  });

  it('a plugin whose own switch reads off hides its siblings but keeps the switch', async () => {
    const { root, home } = await kitProject();
    const out = (await askDescribe(root, home)).stdout;
    expect(out).toMatch(/^issue_pool$/mu); // the switch itself: factory off, still listed
    expect(out).not.toMatch(/^issue_pool_weight_limit/mu);
    const named = (await askDescribe(root, home, ['issue_pool_weight_limit'])).stdout;
    expect(named).toContain('issue_pool_weight_limit (inactive: issue_pool = off)');
    expect(named).toMatch(/  value: 40 \(from factory default\)/u);
  });
});

describe('the default hiding rules', () => {
  it('code = off hides the kit siblings and every child-plugin knob, and keeps the switch', async () => {
    const { root, home } = await kitProject();
    await setKnob(root, home, 'code', 'off');
    const out = (await askDescribe(root, home)).stdout;
    expect(out).toMatch(/^code$/mu);
    expect(out).toMatch(/  value: off \(from project/u);
    expect(out).not.toContain('test_tier');
    expect(out).not.toContain('doc_sync');
    expect(out).not.toContain('file_split');
    expect(out).not.toContain('split_line_threshold');
    expect(out).not.toContain('test_audit');
    expect(out).not.toContain('issue_pool');
  });

  it('node_review_rounds = 0 leaves on_review_limit out of the default listing', async () => {
    const { root, home } = await kitProject();
    await setKnob(root, home, 'node_review_rounds', '0');
    const out = (await askDescribe(root, home)).stdout;
    expect(out).toMatch(/^node_review_rounds$/mu);
    expect(out).not.toContain('on_review_limit');
  });

  it('a line layer set to 0 hides on_review_limit in that line\'s scope only', async () => {
    const { root, home } = await kitProject();
    expect((await answer(['cycle', 'create', 'c1'], io(root, home))).code).toBe(0);
    await setKnob(root, home, 'node_review_rounds', '0', ['--cycle', 'c1']);
    const scoped = (await answer(['config', 'describe', '--cycle', 'c1'], io(root, home))).stdout;
    expect(scoped).not.toContain('on_review_limit');
    const wide = (await askDescribe(root, home)).stdout;
    expect(wide).toMatch(/^on_review_limit$/mu);
  });
});

describe('a host-disabled plugin: its knobs are known but dormant', () => {
  it('the default listing keeps the disabled plugin entirely out — its knobs, its switch and its guides alike', async () => {
    const { root, home } = await kitProject();
    await setKnob(root, home, 'worktree_mode', 'fork');
    const out = (await askDescribe(root, home, [], { disabledPlugins: ['code'] })).stdout;
    expect(out).not.toMatch(/^test_tier /mu);
    expect(out).not.toMatch(/^doc_sync /mu);
    expect(out).not.toMatch(/^code /mu);
    expect(out).not.toContain('plugins/code/docs');
    expect(out).toContain('plugins/pipeline/skills/zh/sw-conduct/docs/git-and-worktree.md');
  });

  it('naming a disabled plugin\'s knob answers its facts with the mark naming the disabled plugin', async () => {
    const { root, home } = await kitProject();
    await setKnob(root, home, 'test_tier', 'minimal');
    const named = (await askDescribe(root, home, ['test_tier'], { disabledPlugins: ['code'] })).stdout;
    expect(named).toMatch(/^test_tier \(inactive: plugin code disabled by the host\)(?: —|$)/mu);
    expect(named).toContain('  word: full / minimal');
    // The value fact answers from the layers themselves, not from the loaded table.
    expect(named).toMatch(/  value: minimal \(from project \.superworker\/config\.json\)/u);
    const own = (await askDescribe(root, home, ['code'], { disabledPlugins: ['code'] })).stdout;
    expect(own).toMatch(/^code \(inactive: plugin code disabled by the host\)(?: —|$)/mu);
    expect(own).toContain('  switch — default: off');
  });

  it('--all lists a disabled plugin\'s knobs with the same mark', async () => {
    const { root, home } = await kitProject();
    const out = (await answer(['config', 'describe', '--all'], io(root, home, { disabledPlugins: ['code'] }))).stdout;
    expect(out).toMatch(/^test_tier \(inactive: plugin code disabled by the host\)(?: —|$)/mu);
    expect(out).toMatch(/^doc_sync \(inactive: plugin code disabled by the host\)(?: —|$)/mu);
    expect(out).toMatch(/^code \(inactive: plugin code disabled by the host\)(?: —|$)/mu);
  });

  it('an unknown name stays refused, and a disable list naming no bundled plugin changes nothing', async () => {
    const { root, home } = await kitProject();
    const refused = await askDescribe(root, home, ['nope_key'], { disabledPlugins: ['code'] });
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain("invalid choice: 'nope_key'");
    const absent = (await askDescribe(root, home, [], { disabledPlugins: ['no-such-kit'] })).stdout;
    expect(absent).toMatch(/^code$/mu);
  });
});

describe('naming keys: the batch, the refusal and the inactive marks', () => {
  it('a named batch answers exactly those knobs and nothing else', async () => {
    const { root, home } = await kitProject();
    const out = (await askDescribe(root, home, ['code', 'worktree_mode'])).stdout;
    expect(out).toMatch(/^code$/mu);
    expect(out).toMatch(/^worktree_mode$/mu);
    expect(out).not.toMatch(/^max_agents/mu);
    expect(out).not.toContain('test_tier');
  });

  it('an unknown key is refused at the line, not guessed at', async () => {
    const { root, home } = await kitProject();
    const result = await askDescribe(root, home, ['nope_key']);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("invalid choice: 'nope_key'");
  });

  it('naming a dormant key shows it marked with the reason it is dormant', async () => {
    const { root, home } = await kitProject();
    await setKnob(root, home, 'code', 'off');
    const tier = (await askDescribe(root, home, ['test_tier'])).stdout;
    expect(tier).toContain('test_tier (inactive: code = off)');
    expect(tier).toContain('  word: full / minimal');
    await setKnob(root, home, 'node_review_rounds', '0');
    const limit = (await askDescribe(root, home, ['on_review_limit'])).stdout;
    expect(limit).toContain('on_review_limit (inactive: node_review_rounds = 0)');
  });

  it('--all lists every known knob, the dormant ones marked', async () => {
    const { root, home } = await kitProject();
    await setKnob(root, home, 'code', 'off');
    const out = (await answer(['config', 'describe', '--all'], io(root, home))).stdout;
    expect(out).toContain('test_tier (inactive: code = off)');
    expect(out).toContain('file_split (inactive: requires code = off)');
    // The parent question first: with the kit off, the broken chain is the reason, not the pool's own switch.
    expect(out).toContain('issue_pool_weight_limit (inactive: requires code = off)');
    expect(out).toMatch(/^code$/mu);
  });

  it('every knob the node scope carries can be named there, the wide ones included', async () => {
    const { root, home } = await kitProject();
    expect((await answer(['cycle', 'create', 'c1'], io(root, home))).code).toBe(0);
    const node = await answer(['dag', 'add', 'a node', '--cycle', 'c1'], io(root, home));
    expect(node.code, node.stderr).toBe(0);
    const id = idOn(node.stdout ?? '');
    // The node's run sees the wide layers too, so its own scope answers those names — the values a
    // conductor needs before it can dispatch anything.
    for (const key of ['max_agents', 'worktree_mode', 'code', 'node_review_rounds', 'starter_preset']) {
      const named = await answer(['config', 'describe', '--node', id, key], io(root, home));
      expect(named.code, `${key}: ${named.stderr ?? ''}`).toBe(0);
      expect(named.stdout, key).toContain(key);
    }
    // The vocabulary is the chain's, not the layer's: what `list` prints for this scope is what can be
    // named here, so no name is answered by one word and refused by another.
    const listed = Object.keys(await open(root, { homeDir: home }).config.list({ node: id }));
    const nameable = await open(root, { homeDir: home }).config.keys({ node: id });
    expect(nameable).toEqual([...listed].sort());
  });
});

describe('the guides block', () => {
  it('lists the absolute paths of the guides in force, and no summary until --verbose', async () => {
    const { root, home } = await kitProject();
    await setKnob(root, home, 'worktree_mode', 'fork');
    const out = (await askDescribe(root, home)).stdout;
    expect(out).toContain('guides:');
    expect(out).toContain('plugins/code/docs/zh/code.md');
    expect(out).toContain('plugins/pipeline/skills/zh/sw-conduct/docs/review-fix.md');
    expect(out).toContain('plugins/pipeline/skills/zh/sw-conduct/docs/git-and-worktree.md');
    expect(out).not.toContain("the kit's knob readings");
    const verbose = (await answer(['config', 'describe', '--verbose'], io(root, home))).stdout;
    expect(verbose).toContain("the kit's knob readings");
  });

  it('a role card declared for a subagent stays out of the conductor\'s block', async () => {
    const { root, home } = await kitProject();
    await setKnob(root, home, 'worktree_mode', 'fork');
    // `doc-sync` is the close's subagent material: that session is handed the path when it is
    // dispatched, and the conductor's own context never carries it.
    const out = (await askDescribe(root, home)).stdout;
    expect(out).not.toContain('plugins/code/docs/zh/doc-sync.md');
    // The reader decides, not the depth: `--verbose` adds summaries, and this document still has no
    // place in this session's answer.
    const verbose = (await answer(['config', 'describe', '--verbose'], io(root, home))).stdout;
    expect(verbose).not.toContain('plugins/code/docs/zh/doc-sync.md');
  });

  it('a guide whose plugin is silent, or whose when_knob is dormant, or whose file is missing, is not listed', async () => {
    const { root, home } = await kitProject();
    await setKnob(root, home, 'worktree_mode', 'fork');
    await setKnob(root, home, 'code', 'off');
    let out = (await askDescribe(root, home)).stdout;
    expect(out).not.toContain('plugins/code/docs/zh/code.md');
    expect(out).not.toContain('plugins/code/docs/zh/doc-sync.md');
    expect(out).toContain('plugins/pipeline/skills/zh/sw-conduct/docs/review-fix.md');
    expect(out).toContain('plugins/pipeline/skills/zh/sw-conduct/docs/git-and-worktree.md');

    await setKnob(root, home, 'node_review_rounds', '0');
    out = (await askDescribe(root, home)).stdout;
    expect(out).not.toContain('review-fix.md');
    expect(out).toContain('plugins/pipeline/skills/zh/sw-conduct/docs/git-and-worktree.md');

    await setKnob(root, home, 'worktree_mode', 'off');
    out = (await askDescribe(root, home)).stdout;
    expect(out).not.toContain('git-and-worktree.md');
  });

  it('no guide in force, no guides: block at all', async () => {
    const { root, home } = await kitProject();
    await setKnob(root, home, 'code', 'off');
    await setKnob(root, home, 'node_review_rounds', '0');
    const out = (await askDescribe(root, home)).stdout;
    expect(out).not.toContain('guides:');
  });

  it('the {lang} path resolves wanted language first, falling back to what is on disk', async () => {
    const { root, home } = await kitProject(true);
    guidePlugin(root, 'guidey', { 'docs/en/intro.md': '# intro (en)\n' });
    // The host's wanted language ('zh' here) names nothing on disk: the fallback answers.
    const wanted = (await askDescribe(root, home, [], { language: 'zh' })).stdout;
    expect(wanted).toContain('guidey/docs/en/intro.md');
    // No wanted language at all (a CLI caller): the fallbacks answer alone.
    const plain = (await askDescribe(root, home)).stdout;
    expect(plain).toContain('guidey/docs/en/intro.md');
  });

  it('the wanted language is preferred when its file is on disk', async () => {
    const { root, home } = await kitProject(true);
    guidePlugin(root, 'guidey', {
      'docs/zh/intro.md': '# intro (zh)\n',
      'docs/en/intro.md': '# intro (en)\n',
    });
    const wanted = (await askDescribe(root, home, [], { language: 'en' })).stdout;
    expect(wanted).toContain('guidey/docs/en/intro.md');
    expect(wanted).not.toContain('guidey/docs/zh/intro.md');
  });

  it('a when_knob on the guide itself gates it against the asked scope', async () => {
    const { root, home } = await kitProject(true);
    guidePlugin(root, 'guidey', { 'docs/zh/intro.md': '# intro\n' }, 'code');
    const on = (await askDescribe(root, home)).stdout;
    expect(on).toContain('guidey/docs/zh/intro.md');
    await setKnob(root, home, 'code', 'off');
    const off = (await askDescribe(root, home)).stdout;
    expect(off).not.toContain('guidey/docs/zh/intro.md');
    expect(off).not.toContain('plugins/code/docs/zh/code.md');
  });

  it('doc-sync guide is omitted when doc_sync = off even while code = on', async () => {
    const { root, home } = await kitProject();
    await setKnob(root, home, 'doc_sync', 'off');
    const out = (await askDescribe(root, home)).stdout;
    expect(out).toContain('plugins/code/docs/zh/code.md');
    expect(out).not.toContain('plugins/code/docs/zh/doc-sync.md');
  });

  it('worktree guide follows the holding cycle override when described per node', async () => {
    const { root, home } = await kitProject();
    await setKnob(root, home, 'worktree_mode', 'fork');
    const ledger = open(root, { homeDir: home }).ledger;
    const nodeFork = await ledger.dag.add({ title: 'fork-node' });
    const nodeOff = await ledger.dag.add({ title: 'off-node' });
    await ledger.cycles.start({ id: 'c-fork', nodes: [nodeFork.id] });
    await ledger.cycles.start({ id: 'c-off', nodes: [nodeOff.id] });
    await answer(['config', 'set', 'worktree_mode', 'off', '--cycle', 'c-off'], io(root, home));

    const forkOut = (await answer(['config', 'describe', '--node', nodeFork.id, 'worktree_mode'], io(root, home))).stdout;
    expect(forkOut).toMatch(/value: fork \(from project/u);
    expect(forkOut).toContain('git-and-worktree.md');

    const offOut = (await answer(['config', 'describe', '--node', nodeOff.id, 'worktree_mode'], io(root, home))).stdout;
    expect(offOut).toMatch(/value: off \(from cycle c-off\)/u);
    expect(offOut).not.toContain('git-and-worktree.md');

    const currentOut = (await answer(['cycle', 'current'], io(root, home))).stdout;
    expect(await ledger.cycles.policies('c-fork')).toMatchObject({ worktree_mode: 'fork' });
    expect(await ledger.cycles.policies('c-off')).toMatchObject({ worktree_mode: 'off' });
    expect(currentOut).toContain('worktree_mode=fork');
    expect(currentOut).toContain('worktree_mode=off');
  });
});

describe('missing code notice', () => {
  it('emits notice when .superworker/config.json omits explicit code on project/default scope', async () => {
    const { root, home } = await kitProject();
    writeFileSync(join(root, '.superworker', 'config.json'), '{}', 'utf8');
    const out = (await askDescribe(root, home)).stdout;
    expect(out).toContain('notice:');
    expect(out).toContain('code = on');
    const globalOut = (await answer(['config', 'describe', '--global'], io(root, home))).stdout;
    expect(globalOut).not.toContain('notice:');
  });

  it('omits notice when code is explicitly set in .superworker/config.json', async () => {
    const { root, home } = await kitProject();
    const out = (await askDescribe(root, home)).stdout;
    expect(out).not.toContain('notice:');
  });
});

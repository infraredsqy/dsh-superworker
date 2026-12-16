import { mkdirSync } from 'node:fs';
import { assertLedgerInitialized } from '../initledger.ts';
import { atomicWriteJson, jsonOptionsForRecord } from '../jsonio.ts';
import { withLedgerLock } from '../ledgerlock.ts';
import { recordPaths, type RecordPaths } from '../paths.ts';
import { readNodeTable, type NodeTable } from '../graph.ts';

/**
 * What every graph verb group shares: where this project's record tree lives, the one write of
 * `ideas.json` (the whole document carried back as it was, only the nodes table changed), and the one
 * gate the write verbs go through — the init decision first (which creates no directory), then the
 * lock and the read-change-write.
 */
export interface DagCore {
  readonly root: string;
  readonly paths: RecordPaths;
  /** Write ideas.json: the whole document is written back as it was (only the nodes table is changed), in the ideas writer's key order (sorted deeply). */
  writeIdeas(ledger: NodeTable): Promise<void>;
  /** The one gate the verbs that change the graph share: the init decision first (which creates no directory), then the lock and the read-change-write. */
  mutate<T>(body: (ledger: NodeTable) => Promise<T>): Promise<T>;
}

/** Build the shared graph-verb core: one per project root. */
export function createDagCore(root: string): DagCore {
  const paths = recordPaths(root);

  async function writeIdeas(ledger: NodeTable): Promise<void> {
    mkdirSync(paths.nodesDir, { recursive: true });
    await atomicWriteJson(paths.ideasJson, ledger.data, jsonOptionsForRecord('ideas'));
  }

  function mutate<T>(body: (ledger: NodeTable) => Promise<T>): Promise<T> {
    assertLedgerInitialized(paths);
    return withLedgerLock(paths, async () => {
      const ledger = await readNodeTable(paths);
      return body(ledger);
    });
  }

  return { root, paths, writeIdeas, mutate };
}

import {
  formatRosterLines,
  readRoster,
  removeRosterEntry,
  ROSTER_MAX_ENTRIES,
  ROSTER_MAX_WIDTH,
  setRosterEntry,
  setRosterPolicy,
} from '../roster';
import { pyIndented, refuse, run } from './out';

function rosterText(roster: { readonly policy: string; readonly entries: readonly { readonly host: string; readonly model: string; readonly note: string }[] }): string {
  const lines = formatRosterLines(roster);
  if (lines.length === 0) {
    return 'global model roster is empty.';
  }
  return [`Global model roster (${roster.entries.length}/${ROSTER_MAX_ENTRIES}, max width ${ROSTER_MAX_WIDTH}):`, ...lines].join('\n');
}

export const rosterListVerb = run('roster list', async (call) => {
  const { values, io } = call;
  const roster = await readRoster(io.homeDir);
  if (values.json === true) {
    return {
      stdout: pyIndented({
        maxEntries: ROSTER_MAX_ENTRIES,
        maxWidth: ROSTER_MAX_WIDTH,
        policy: roster.policy,
        entries: roster.entries,
      }),
    };
  }
  return { stdout: rosterText(roster) };
});

export const rosterSetVerb = run('roster set', async (call) => {
  const { values, io } = call;
  const host = typeof values.host === 'string' ? values.host : '';
  const model = typeof values.model === 'string' ? values.model : '';
  const note = typeof values.note === 'string' ? values.note : '';
  try {
    const roster = await setRosterEntry({ host, model, note }, io.homeDir);
    if (values.json === true) {
      return {
        stdout: pyIndented({
          maxEntries: ROSTER_MAX_ENTRIES,
          maxWidth: ROSTER_MAX_WIDTH,
          policy: roster.policy,
          entries: roster.entries,
        }),
      };
    }
    return { stdout: `saved ${host.trim()} / ${model.trim()}.\n${rosterText(roster)}` };
  } catch (error) {
    return refuse(error instanceof Error ? error.message : String(error), 2);
  }
});

export const rosterRmVerb = run('roster rm', async (call) => {
  const { values, io } = call;
  const host = typeof values.host === 'string' ? values.host : '';
  const model = typeof values.model === 'string' ? values.model : '';
  try {
    const roster = await removeRosterEntry({ host, model }, io.homeDir);
    if (values.json === true) {
      return {
        stdout: pyIndented({
          maxEntries: ROSTER_MAX_ENTRIES,
          maxWidth: ROSTER_MAX_WIDTH,
          policy: roster.policy,
          entries: roster.entries,
        }),
      };
    }
    return { stdout: `removed ${host.trim()} / ${model.trim()} (if present).\n${rosterText(roster)}` };
  } catch (error) {
    return refuse(error instanceof Error ? error.message : String(error), 2);
  }
});

export const rosterPolicyVerb = run('roster policy', async (call) => {
  const { values, io } = call;
  const clear = values.clear === true;
  const hasText = typeof values.text === 'string';
  if (clear && hasText) {
    return refuse('pass either --text or --clear, not both.', 2);
  }
  if (!clear && !hasText) {
    const roster = await readRoster(io.homeDir);
    if (values.json === true) {
      return { stdout: pyIndented({ maxWidth: ROSTER_MAX_WIDTH, policy: roster.policy }) };
    }
    return { stdout: roster.policy.length === 0 ? '(no global routing policy set)' : roster.policy };
  }
  try {
    const roster = await setRosterPolicy(clear ? '' : String(values.text), io.homeDir);
    if (values.json === true) {
      return {
        stdout: pyIndented({
          maxEntries: ROSTER_MAX_ENTRIES,
          maxWidth: ROSTER_MAX_WIDTH,
          policy: roster.policy,
          entries: roster.entries,
        }),
      };
    }
    return {
      stdout: roster.policy.length === 0
        ? 'cleared global routing policy.'
        : `saved global routing policy.\n${rosterText(roster)}`,
    };
  } catch (error) {
    return refuse(error instanceof Error ? error.message : String(error), 2);
  }
});

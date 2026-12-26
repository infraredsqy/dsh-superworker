import type { HostModelsReading } from './types';

/**
 * The one reading of a host's served catalog: whether a model is listed, and which reasoning
 * efforts the host names for it. Both answers match the **whole** route word the host itself
 * spells — a `provider/model` id matches its own entry and nothing else — because the route is
 * a name only the serving host resolves, and one host (or one provider on a shared catalog)
 * never lends another an entry: two providers listing the same bare model name are two different
 * words here, judged by their own entries alone. A caller that reads a model and its effort asks
 * these two functions on **one** reading, so the pair is judged where the host stated it and
 * cannot drift onto a sibling entry.
 *
 * Both answers are narrow on purpose: an unlisted model and an effort with no list are facts the
 * caller reads as "unconfirmed here", never as failures — the lenient reading that never turns a
 * missing word into a false alarm.
 */

/**
 * The reasoning efforts one model lists in a catalog reading, or `undefined` when the host names
 * none for it: the model's own entry first, the default reading as the fall-through. An
 * `undefined` answer judges nobody — a host that states no list leaves a configured effort
 * unconfirmed, and no caller may read that silence as a confirmation.
 */
export function effortsOf(
  reading: HostModelsReading,
  modelId: string,
): readonly string[] | undefined {
  const listed = reading.models.find((entry) => entry.id === modelId);
  if (listed?.efforts !== undefined) return listed.efforts;
  if (reading.defaultModel?.id === modelId && reading.defaultModel.efforts !== undefined) {
    return reading.defaultModel.efforts;
  }
  return undefined;
}

/**
 * Whether the catalog names this model at all: its own list, or the default reading. The whole
 * route word again, and a caller that flags an unknown model from this answer first asks the
 * reading's own reach (`supported`, `complete`) — a truncated reading names less than the host
 * serves, and a degraded one names almost nothing, so neither may stand for "the host lacks it".
 */
export function modelListedIn(reading: HostModelsReading, modelId: string): boolean {
  if (reading.models.some((entry) => entry.id === modelId)) return true;
  return reading.defaultModel?.id === modelId;
}

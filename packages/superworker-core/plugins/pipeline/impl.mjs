/**
 * The pipeline plugin's implementation: the one gate its declaration has to name, answered with
 * nothing.
 *
 * This folder's whole content is instruction text (`skills/`), but the engine's declaration grammar
 * has no cell for "skills and nothing else": a declaration has to name a timing and an action, and a
 * folder whose declaration names one must carry the implementation entry that answers it. So this
 * file exists to answer `offer` — the insert gate at the close — and it always answers "nothing to
 * insert": no node is written, no session is opened, a close stays byte for byte what it was.
 * `offer_preview` is the rehearsal the timing owes; this plugin reads no record, so the two are one
 * line.
 */
export function offer() {
  return null;
}

export function offer_preview() {
  return null;
}
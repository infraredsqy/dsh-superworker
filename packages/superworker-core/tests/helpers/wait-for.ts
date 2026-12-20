/**
 * Bounded readiness polling, the shared spelling of the handshakes that have no callback to hang
 * on (a cross-process lock's holder, a plugin's first write): a look every 10 ms, `limitMs` at most,
 * then a timeout naming what was waited for.
 */

export function waitFor(condition: () => boolean, what: string, limitMs = 5000): Promise<void> {
  const deadline = Date.now() + limitMs;
  return new Promise((resolveWait, rejectWait) => {
    const tick = (): void => {
      if (condition()) {
        resolveWait();
        return;
      }
      if (Date.now() > deadline) {
        rejectWait(new Error(`timed out waiting for: ${what}`));
        return;
      }
      setTimeout(tick, 10);
    };
    tick();
  });
}

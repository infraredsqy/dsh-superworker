/**
 * The completion burst, as pure numbers: the plan a celebration spends and the step that draws it.
 *
 * The burst is finite by construction — a bounded set of particles, each with a bounded delay and
 * life, and one total deadline after which every particle is gone — so the overlay's drawing loop
 * can end on arithmetic rather than luck. Nothing here touches a canvas: the overlay
 * (`overview-finish.tsx`) turns these numbers into paint, and the unit suite reads them directly.
 *
 * The reach and the fade are the design's own ease — out fast, gone softly — and the stage's edges
 * thin the burst, so the copy in the middle never sits under confetti.
 */

/** One particle of the completion burst: where it starts, where it drifts, how long it lives. */
export interface BurstParticle {
  /** Which side of the centre it flies to. */
  readonly sign: 1 | -1
  /** How far across the stage it travels, as a fraction of the stage's width. */
  readonly drift: number
  /** Where it starts vertically, offset from the centre. */
  readonly y: number
  /** Its vertical pace. */
  readonly vy: number
  /** When it appears, in milliseconds from the burst's start. */
  readonly delay: number
  /** How long it lives, in milliseconds. */
  readonly life: number
  /** Its drawn size, in pixels. */
  readonly size: number
  /** Which of the three drawn shapes it is: a cross, a streak, a square. */
  readonly kind: 0 | 1 | 2
}

/** The burst's ceiling: a stage a thousand pixels wide spends at most this many particles. */
export const BURST_COUNT_MAX = 130
/** The latest moment any particle appears. */
export const BURST_DELAY_MAX = 690
/** The longest a particle lives. */
export const BURST_LIFE_MAX = 2200
/** The burst's own deadline: after this age every particle is gone and the loop stops. */
export const BURST_TOTAL = BURST_DELAY_MAX + BURST_LIFE_MAX

/**
 * The whole burst, planned once: a bounded set of particles (the stage's own width divides the
 * budget), each with a bounded delay and life. `rand` is injected, so a test can pin the plan.
 */
export function burstPlan(width: number, height: number, rand: () => number = Math.random): readonly BurstParticle[] {
  const count = Math.min(BURST_COUNT_MAX, Math.max(1, Math.ceil(width / 8)))
  const out: BurstParticle[] = []
  for (let i = 0; i < count; i += 1) {
    out.push({
      sign: i % 2 === 0 ? 1 : -1,
      drift: 0.16 + rand() * 0.46,
      y: (rand() - 0.5) * Math.min(height * 0.5, 120),
      vy: (rand() - 0.57) * Math.min(height * 0.98, 460),
      delay: 300 + rand() * (BURST_DELAY_MAX - 300),
      life: 850 + rand() * (BURST_LIFE_MAX - 850),
      size: 1.4 + rand() * 3.5,
      kind: (i % 7 < 1 ? 0 : i % 7 < 4 ? 1 : 2) as BurstParticle['kind'],
    })
  }
  return out
}

/** Where one live particle stands at `age`: its stage position and its own alpha. */
export interface BurstSpot {
  /** The particle this spot belongs to, so a drawing can shape it without a second index walk. */
  readonly part: BurstParticle
  readonly x: number
  readonly y: number
  readonly alpha: number
  readonly spin: number
}

/**
 * The burst at one moment: the particles alive at `age`, each with its stage position and alpha.
 * A particle past its life is simply absent; nothing here carries state between calls, so any age
 * answers on its own.
 */
export function burstAt(
  parts: readonly BurstParticle[],
  age: number,
  width: number,
  height: number,
): readonly BurstSpot[] {
  const spots: BurstSpot[] = []
  const reach = Math.min(width * 0.24, 108)
  const fade = Math.min(155, width * 0.33)
  for (const part of parts) {
    const t = (age - part.delay) / part.life
    if (t >= 1 || t < 0) continue
    const ease = 1 - (1 - t) ** 3
    const dx = reach + ease * width * part.drift
    spots.push({
      part,
      x: width / 2 + part.sign * dx,
      y: height / 2 + part.y + part.vy * (1 - (1 - t) ** 2) + t * t * 62,
      alpha: Math.min(1, t * 7) * (1 - t * t) * Math.min(1, Math.max(0, (dx - fade) / 35)),
      spin: part.y * 0.1 + t * 4,
    })
  }
  return spots
}

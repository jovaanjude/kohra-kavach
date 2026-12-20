/**
 * Drives the two Fog Theater simulations (network off / on) on one clock, so both
 * panes always show the same moment. Fixed 60 Hz steps; real time is accumulated.
 */
import { SIM, createSim, defaultSimOptions, stepSim, type SimOptions, type SimState } from '@kk/geo';

/**
 * realtime: follows the wall clock. fixed: one step per frame. manual: only `step()`
 * advances it (frame-perfect captures, e.g. the landing-page hero video, UI.md).
 */
export type ClockMode = 'realtime' | 'fixed' | 'manual';

export class TheaterRunner {
  off!: SimState;
  on!: SimState;
  readonly durationS: number;
  private acc = 0;
  /** At most this many sim steps per call, so a slow frame never freezes the page. */
  static readonly MAX_STEPS = 8;

  constructor(opts: Partial<SimOptions> = {}, durationS: number = SIM.durationS) {
    this.durationS = durationS;
    this.reset(opts);
  }

  reset(opts: Partial<SimOptions>): void {
    const base = defaultSimOptions(opts);
    this.off = createSim({ ...base, network: false });
    this.on = createSim({ ...base, network: true });
    this.acc = 0;
  }

  /** Advance exactly n steps regardless of the clock (manual mode). */
  step(n: number): number {
    let k = 0;
    for (; k < n && !this.finished; k++) {
      stepSim(this.off);
      stepSim(this.on);
    }
    return k;
  }

  get t(): number {
    return this.off.t;
  }

  get finished(): boolean {
    return this.off.t >= this.durationS - SIM.dt / 2;
  }

  /**
   * Advance by real elapsed seconds ('realtime') or by exactly one step ('fixed', for
   * frame-perfect recordings). Returns the number of steps taken.
   */
  advance(realDtS: number, mode: ClockMode = 'realtime'): number {
    if (this.finished) return 0;
    let steps = 0;
    if (mode === 'manual') return 0;
    if (mode === 'fixed') {
      steps = 1;
    } else {
      this.acc += Math.min(realDtS, 0.25);
      steps = Math.min(TheaterRunner.MAX_STEPS, Math.floor(this.acc / SIM.dt + 1e-9));
      this.acc -= steps * SIM.dt;
      if (steps === TheaterRunner.MAX_STEPS) this.acc = 0;
    }
    for (let i = 0; i < steps && !this.finished; i++) {
      stepSim(this.off);
      stepSim(this.on);
    }
    return steps;
  }
}

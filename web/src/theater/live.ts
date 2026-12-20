/**
 * Live mode (SPEC §11): the breakdown truck's brake goes through the real backend.
 * Up to 12 "ghost" connections stand in for the truck and the cars nearest behind it.
 * The simulated drivers react when the first real hazard message arrives, not before.
 */
import { ABUSE, FANOUT, pointAt, SIM, simChainage, type RoadFile, type SimState } from '@kk/geo';

export type LiveStatus =
  | { phase: 'connecting' }
  | { phase: 'ready'; cars: number }
  | { phase: 'sent'; cars: number }
  /** ms until the last of the cars had the warning */
  | { phase: 'received'; cars: number; of: number; ms: number }
  | { phase: 'failed'; reason: string };

const ROAD = 'YEW-S';
/** ms between opening connections: a new AWS account runs at most 10 Lambdas at once. */
const STAGGER_MS = 120;
const POSITION_EVERY_MS = 3000;
/** ms to wait for a connection, and for the warning, before falling back. */
const CONNECT_TIMEOUT_MS = 10_000;
/** A replay may start before the last run's connection slots are free again. */
const CONNECT_TRIES = 6;
const RETRY_MS = 1000;
const ANSWER_TIMEOUT_MS = 5000;

interface Ghost {
  carId: number;
  ws: WebSocket;
  deviceId: string;
  sentAt: number;
  hazardMs: number | null;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class LiveRun {
  status: LiveStatus = { phase: 'connecting' };
  private ghosts: Ghost[] = [];
  private brakeAt: number | null = null;
  private closed = false;

  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly road: RoadFile,
    private readonly sim: SimState,
  ) {
    // No warning until the backend sends one.
    sim.hazardPostedAt = Infinity;
    void this.connect();
  }

  /** The simulation waits at t = 0 until the cars are connected. */
  get holding(): boolean {
    return this.status.phase === 'connecting';
  }

  private async connect() {
    const truck = this.sim.cars[this.sim.triggerId]!;
    const followers = this.sim.cars
      .filter((c) => c.x < truck.x - 50 && c.x > truck.x - FANOUT.warnRangeM)
      .sort((a, b) => b.x - a.x)
      .slice(0, ABUSE.maxGhosts - 1);
    const run = crypto.randomUUID().replaceAll('-', '').slice(0, 16);
    const opening: Promise<void>[] = [];
    for (const car of [truck, ...followers]) {
      if (this.closed) return;
      opening.push(this.open(car.id, run));
      await wait(STAGGER_MS);
    }
    await Promise.race([Promise.all(opening), wait(CONNECT_TIMEOUT_MS)]);
    if (this.closed) return;
    // The truck first: it is the one that brakes.
    this.ghosts.sort((a, b) => Number(b.carId === truck.id) - Number(a.carId === truck.id));
    const open = this.ghosts.filter((g) => g.ws.readyState === WebSocket.OPEN);
    if (open[0]?.carId !== truck.id || open.length < 2) {
      this.fail('could not connect');
      return;
    }
    this.status = { phase: 'ready', cars: open.length - 1 };
  }

  private async open(carId: number, run: string): Promise<void> {
    for (let i = 0; i < CONNECT_TRIES && !this.closed; i++) {
      if (i > 0) await wait(RETRY_MS);
      if (await this.tryOpen(carId, run)) return;
    }
  }

  private tryOpen(carId: number, run: string): Promise<boolean> {
    const ws = new WebSocket(`${this.url}?role=ghost&run=${run}&token=${this.token}`);
    const ghost: Ghost = { carId, ws, deviceId: crypto.randomUUID(), sentAt: -Infinity, hazardMs: null };
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { type?: string };
      if (m.type === 'hazard' && this.brakeAt !== null && ghost.hazardMs === null) {
        ghost.hazardMs = performance.now() - this.brakeAt;
        this.received();
      }
    };
    return new Promise((done) => {
      ws.onopen = () => {
        if (this.closed) ws.close();
        else this.ghosts.push(ghost);
        done(true);
      };
      ws.onerror = () => done(false);
    });
  }

  private received() {
    const times = this.ghosts.flatMap((g) => (g.hazardMs === null ? [] : [g.hazardMs]));
    if (this.sim.hazardPostedAt === Infinity) this.sim.hazardPostedAt = this.sim.t;
    this.status = {
      phase: 'received',
      cars: times.length,
      of: this.ghosts.filter((g) => g.ws.readyState === WebSocket.OPEN).length - 1,
      ms: Math.round(Math.max(...times)),
    };
  }

  private fail(reason: string) {
    this.status = { phase: 'failed', reason };
    // Carry on with the default delay so the run still finishes; the screen says so.
    this.sim.hazardPostedAt = Math.max(this.sim.t, SIM.triggerAtS + SIM.detectDelayS + SIM.latencyMs / 1000);
    this.close();
  }

  private message(g: Ghost) {
    const car = this.sim.cars[g.carId]!;
    return {
      deviceId: g.deviceId,
      carriagewayId: ROAD,
      chainage: Math.round(simChainage(car.x)),
      speedKmh: Math.round(car.v * 3.6),
      ts: Date.now(),
    };
  }

  /** Call every frame. Sends positions, then the truck's brake once its phone has noticed it. */
  update() {
    if (this.closed || this.holding) return;
    const now = performance.now();
    const truck = this.ghosts[0]!;

    if (this.brakeAt === null) {
      for (const [i, g] of this.ghosts.entries()) {
        // Spread out, as real phones are.
        if (g.sentAt === -Infinity) g.sentAt = now - POSITION_EVERY_MS + i * STAGGER_MS;
        if (now - g.sentAt < POSITION_EVERY_MS || g.ws.readyState !== WebSocket.OPEN) continue;
        g.sentAt = now;
        g.ws.send(JSON.stringify({ action: 'position', ...this.message(g) }));
      }
      if (this.sim.hazardX === null) return;
      const at = pointAt(this.road, simChainage(this.sim.hazardX));
      truck.ws.send(
        JSON.stringify({
          action: 'brake',
          ...this.message(truck),
          chainage: Math.round(simChainage(this.sim.hazardX)),
          kind: 'SEVERE_BRAKE',
          lon: at.lon,
          lat: at.lat,
          heading: at.bearing,
          accuracyM: 5,
        }),
      );
      this.brakeAt = performance.now();
      this.status = { phase: 'sent', cars: this.ghosts.length - 1 };
      return;
    }
    const waited = now - this.brakeAt;
    if (this.status.phase === 'sent' && waited > ANSWER_TIMEOUT_MS) this.fail('no answer');
    // Free the connections for the next viewer.
    if (this.status.phase === 'received' && waited > 2 * ANSWER_TIMEOUT_MS) this.close();
  }

  close() {
    this.closed = true;
    for (const g of this.ghosts) g.ws.close();
  }
}

export function liveText(s: LiveStatus, backend: string): string {
  switch (s.phase) {
    case 'connecting':
      return `Connecting cars to ${backend}`;
    case 'ready':
      return `Truck and ${s.cars} cars connected to ${backend}`;
    case 'sent':
      return `Brake sent to ${backend}`;
    case 'received':
      return `Brake sent → warning received by ${s.cars} of ${s.of} cars in ${s.ms} ms (${backend})`;
    case 'failed':
      return `Live run stopped: ${s.reason}. Using a simulated ${SIM.latencyMs} ms delay instead.`;
  }
}

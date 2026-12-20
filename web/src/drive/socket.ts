/** A WebSocket that reconnects by itself (SPEC §13). */
import { CLIENT } from '@kk/geo';

export type ServerMessage =
  | {
      type: 'hazard';
      hazardId: string;
      carriagewayId: string;
      chainage: number;
      level: 'CAUTION' | 'DANGER';
      reports: number;
      firstTs: number;
      lastTs: number;
      serverTs: number;
      source: 'live' | 'demo' | 'sim';
    }
  | { type: 'hazard_clear'; hazardId: string };

/** ms before attempt n (0, 1, 2 …): 1 s, 2 s, 4 s … up to 30 s, with up to half taken off at random. */
export function backoffMs(attempt: number, random: number): number {
  const full = Math.min(CLIENT.reconnectMaxS, CLIENT.reconnectBaseS * 2 ** attempt) * 1000;
  return full * (1 - random / 2);
}

export class Connection {
  private ws: WebSocket | null = null;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;

  constructor(
    private readonly url: string,
    private readonly on: { status: (open: boolean) => void; message: (m: ServerMessage) => void },
  ) {
    this.open();
  }

  private open() {
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0;
      this.on.status(true);
    };
    ws.onmessage = (e) => {
      try {
        this.on.message(JSON.parse(String(e.data)) as ServerMessage);
      } catch {
        /* not JSON: ignore */
      }
    };
    ws.onclose = () => {
      if (this.closed) return;
      this.on.status(false);
      this.timer = setTimeout(() => this.open(), backoffMs(this.attempt++, Math.random()));
    };
  }

  /** false if the message could not be sent because the connection is down. */
  send(message: object): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(message));
    return true;
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    this.ws?.close();
  }
}

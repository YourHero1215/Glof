export type OmniTransportMode = 'ws' | 'http';

export interface OmniTransportHandlers {
  onMessage: (msg: Record<string, unknown>) => void;
  onDisconnect?: () => void;
}

interface SequencedEvent {
  seq: number;
  data: Record<string, unknown>;
}

function makeSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export class OmniUserClient {
  private mode: OmniTransportMode | null = null;
  private ws: WebSocket | null = null;
  private sessionId = makeSessionId();
  private eventSource: EventSource | null = null;
  private pollTimer: number | null = null;
  private lastSeq = 0;
  private closed = false;
  private handlers: OmniTransportHandlers;
  private connectPromise: Promise<OmniTransportMode> | null = null;

  constructor(handlers: OmniTransportHandlers) {
    this.handlers = handlers;
  }

  public getMode(): OmniTransportMode | null {
    return this.mode;
  }

  public isConnected(): boolean {
    if (this.closed) return false;
    if (this.mode === 'ws') {
      return this.ws?.readyState === WebSocket.OPEN;
    }
    return this.mode === 'http';
  }

  public async connect(): Promise<OmniTransportMode> {
    if (this.isConnected() && this.mode) {
      return this.mode;
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.closed = false;
    this.connectPromise = (async () => {
      // 1. Try WebSocket primary transport with fast timeout
      const wsOk = await this.tryConnectWebSocket(2200);
      if (wsOk) {
        this.mode = 'ws';
        return 'ws';
      }

      // 2. Fall back to HTTP + SSE + Poll transport (works across all proxies/iframes)
      const httpOk = await this.tryConnectHttp();
      if (httpOk) {
        this.mode = 'http';
        return 'http';
      }

      throw new Error('Unable to connect to OmniUser server.');
    })();

    try {
      return await this.connectPromise;
    } finally {
      this.connectPromise = null;
    }
  }

  private tryConnectWebSocket(timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (typeof WebSocket === 'undefined') {
        resolve(false);
        return;
      }

      let settled = false;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      let ws: WebSocket;
      try {
        ws = new WebSocket(`${proto}//${window.location.host}/ws/omniuser`);
      } catch {
        resolve(false);
        return;
      }

      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          ws.close();
        } catch {
          // ignore
        }
        resolve(false);
      }, timeoutMs);

      ws.onopen = () => {
        if (settled) {
          ws.close();
          return;
        }
        settled = true;
        window.clearTimeout(timer);
        this.ws = ws;

        ws.onmessage = (evt) => {
          try {
            const msg = JSON.parse(String(evt.data)) as Record<string, unknown>;
            this.handlers.onMessage(msg);
          } catch {
            // ignore malformed JSON
          }
        };

        ws.onclose = () => {
          if (this.ws === ws) {
            this.ws = null;
            if (this.mode === 'ws') {
              this.mode = null;
            }
            if (!this.closed) {
              this.handlers.onDisconnect?.();
            }
          }
        };

        resolve(true);
      };

      ws.onerror = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        try {
          ws.close();
        } catch {
          // ignore
        }
        resolve(false);
      };

      ws.onclose = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(false);
      };
    });
  }

  private async tryConnectHttp(): Promise<boolean> {
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (!res.ok) return false;
      const data = (await res.json()) as { ok?: boolean };
      if (!data?.ok) return false;
    } catch {
      return false;
    }

    this.startHttpEventStream();
    return true;
  }

  private processSequencedEvents(events?: SequencedEvent[]) {
    if (!Array.isArray(events)) return;
    for (const ev of events) {
      if (typeof ev?.seq === 'number' && ev.seq > this.lastSeq) {
        this.lastSeq = ev.seq;
        if (ev.data && typeof ev.data === 'object') {
          this.handlers.onMessage(ev.data);
        }
      }
    }
  }

  private startHttpEventStream() {
    this.stopHttpEventStream();

    if (typeof EventSource !== 'undefined') {
      try {
        const url = `/api/omniuser/events?sessionId=${encodeURIComponent(this.sessionId)}&afterSeq=${this.lastSeq}`;
        const es = new EventSource(url);
        this.eventSource = es;
        es.onmessage = (evt) => {
          try {
            const parsed = JSON.parse(evt.data) as SequencedEvent;
            this.processSequencedEvents([parsed]);
          } catch {
            // ignore
          }
        };
      } catch {
        // Poll fallback below handles delivery
      }
    }

    // Backup adaptive poll ensures delivery even if an intermediary proxy buffers SSE
    this.pollTimer = window.setInterval(async () => {
      if (this.closed || this.mode !== 'http') return;
      try {
        const res = await fetch(
          `/api/omniuser/poll?sessionId=${encodeURIComponent(this.sessionId)}&afterSeq=${this.lastSeq}`,
          { cache: 'no-store' },
        );
        if (!res.ok) return;
        const json = (await res.json()) as { events?: SequencedEvent[] };
        this.processSequencedEvents(json.events);
      } catch {
        // transient network hiccup; retry on next tick
      }
    }, 1100);
  }

  private stopHttpEventStream() {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  public async send(message: Record<string, unknown>): Promise<void> {
    if (this.closed) return;

    if (!this.isConnected()) {
      await this.connect();
    }

    if (this.mode === 'ws' && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
      return;
    }

    // HTTP action transport (also handles silent fallback if WS dropped mid-session)
    const res = await fetch('/api/omniuser/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: this.sessionId, message }),
    });
    if (!res.ok) {
      throw new Error('Unable to communicate with OmniUser server.');
    }
    const json = (await res.json()) as { events?: SequencedEvent[] };
    this.processSequencedEvents(json.events);
  }

  public close() {
    this.closed = true;
    const prevMode = this.mode;
    this.mode = null;

    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'leave_room' }));
        }
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    if (prevMode === 'http') {
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
          const blob = new Blob([JSON.stringify({ sessionId: this.sessionId })], {
            type: 'application/json',
          });
          navigator.sendBeacon('/api/omniuser/leave', blob);
        } else {
          fetch('/api/omniuser/leave', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId: this.sessionId }),
          }).catch(() => {});
        }
      } catch {
        // ignore
      }
    }

    this.stopHttpEventStream();
    this.lastSeq = 0;
    this.sessionId = makeSessionId();
  }
}

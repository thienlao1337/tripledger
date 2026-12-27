import { backoffDelayMs } from './backoff';
import { LiveMessageSchema } from './wire';

export type SocketHandlers = {
  readonly onOpen: () => void;
  readonly onMessage: (data: unknown) => void;
  readonly onClose: () => void;
};
export type LiveSocket = { send(data: string): void; close(): void };

/** Adapter for the global `WebSocket` of browsers, React Native and Node. */
export function openWebSocket(url: string, handlers: SocketHandlers): LiveSocket {
  const socket = new WebSocket(url);
  socket.onopen = () => handlers.onOpen();
  socket.onmessage = (event) => handlers.onMessage(event.data);
  socket.onclose = () => handlers.onClose(); // also after an error
  return socket;
}

export type LiveConnectionDeps = {
  /** `wss://host/v1/live` */
  readonly url: string;
  readonly token: string;
  /** Something changed on the server, or changes may have been missed while disconnected. */
  readonly onChange: () => void;
  readonly openSocket?: (url: string, handlers: SocketHandlers) => LiveSocket;
  readonly random?: () => number;
  readonly setTimer?: (callback: () => void, ms: number) => () => void;
};

/**
 * Nudges the sync engine when another device changes a shared trip. Purely an accelerator:
 * the socket carries no data, so losing it (or never getting one) costs freshness, not
 * correctness. Reconnects with the same jittered backoff as the outbox.
 */
export class LiveConnection {
  private socket: LiveSocket | null = null;
  private cancelTimer: (() => void) | null = null;
  private attempt = 0;
  private wanted = false;

  constructor(private readonly deps: LiveConnectionDeps) {}

  /** Opens the connection, or retries at once if it is waiting to reconnect. */
  open(): void {
    this.wanted = true;
    this.attempt = 0;
    if (!this.socket) this.connect();
  }

  close(): void {
    this.wanted = false;
    this.cancelTimer?.();
    this.cancelTimer = null;
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }

  private connect(): void {
    this.cancelTimer?.();
    this.cancelTimer = null;
    const isCurrent = () => this.socket === socket;
    const socket = (this.deps.openSocket ?? openWebSocket)(this.deps.url, {
      onOpen: () => socket.send(JSON.stringify({ token: this.deps.token })),
      onMessage: (data) => {
        if (!isCurrent() || !isLiveMessage(data)) return;
        this.attempt = 0;
        this.deps.onChange(); // `ready` counts too: changes may have happened before we subscribed
      },
      onClose: () => {
        if (!isCurrent()) return;
        this.socket = null;
        if (this.wanted) this.reconnectLater();
      },
    });
    this.socket = socket;
  }

  private reconnectLater(): void {
    const delay = backoffDelayMs(this.attempt++, this.deps.random ?? Math.random);
    const setTimer =
      this.deps.setTimer ??
      ((callback: () => void, ms: number) => {
        const handle = setTimeout(callback, ms);
        return () => clearTimeout(handle);
      });
    this.cancelTimer = setTimer(() => this.connect(), delay);
  }
}

function isLiveMessage(data: unknown): boolean {
  if (typeof data !== 'string') return false;
  try {
    return LiveMessageSchema.safeParse(JSON.parse(data)).success;
  } catch {
    return false;
  }
}

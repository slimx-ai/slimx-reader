import { ReadFailure } from '@engine';
import {
  API_VERSION,
  isConnect,
  parseHostMessage,
  type Actions,
  type HostMessage,
  type HostMessages,
  type ReaderMessages,
} from './protocol';

// The frame's side of the connection.

type Waiting = { resolve(data: unknown): void; reject(error: Error): void };

export class HostSession {
  private readonly waiting = new Map<string, Waiting>();
  private readonly noted = new Set<string>();
  private listener: ((message: HostMessage) => void) | null = null;

  constructor(
    private readonly port: MessagePort,
    private readonly sessionId: string,
  ) {
    port.onmessage = (event) => this.receive(event.data);
  }

  /** From here on messages arrive. Those sent earlier are delivered now. */
  listen(listener: (message: HostMessage) => void): void {
    this.listener = listener;
    this.port.start();
  }

  send<T extends keyof ReaderMessages>(type: T, payload: ReaderMessages[T]): void {
    this.port.postMessage({ apiVersion: API_VERSION, sessionId: this.sessionId, type, payload });
  }

  /** Ask the host for something. There is no time limit: the host answers every request. */
  request<A extends keyof Actions>(documentKey: string, action: A, args: Actions[A]['args']): Promise<Actions[A]['data']> {
    const requestId = requestIdentifier();
    return new Promise((resolve, reject) => {
      this.waiting.set(requestId, { resolve: resolve as (data: unknown) => void, reject });
      this.send('request', { documentKey, requestId, action, args } as ReaderMessages['request']);
    });
  }

  private receive(data: unknown): void {
    const parsed = parseHostMessage(data, this.sessionId);
    if (!parsed) return;
    if (parsed.problem) {
      if (!this.noted.has(parsed.problem)) console.warn(`Reader: dropped a malformed "${parsed.problem}".`);
      this.noted.add(parsed.problem);
    }
    if (!parsed.message) return;
    if (parsed.message.type === 'result') this.settle(parsed.message.payload);
    else this.listener?.(parsed.message);
  }

  private settle(result: HostMessages['result']): void {
    const request = this.waiting.get(result.requestId);
    this.waiting.delete(result.requestId);
    if (result.ok) request?.resolve(result.data);
    else request?.reject(new ReadFailure(result.message, { status: result.status, code: result.code }));
  }
}

/** `crypto.randomUUID` needs a secure page, and a host may be served over plain HTTP in a local network. */
function requestIdentifier(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

/** Wait for the page around the frame to connect. Only the first connection counts. */
export function waitForHost(page: Window): Promise<HostSession> {
  return new Promise((resolve) => {
    const onMessage = (event: MessageEvent) => {
      const port = event.ports[0];
      if (event.source !== page.parent || !port || !isConnect(event.data)) return;
      page.removeEventListener('message', onMessage);
      resolve(new HostSession(port, event.data.sessionId));
    };
    page.addEventListener('message', onMessage);
  });
}

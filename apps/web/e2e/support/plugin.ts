import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect, Reader, test as base } from './reader';

type Payload = Record<string, any>;
type Message = { apiVersion: number; sessionId: string; type: string; payload: Payload };
type Answer = { data?: Payload; message?: string; code?: string; status?: number } | null;
declare const host: {
  sent: Message[]; file: ArrayBuffer; documentKey: string; sessionId: string; scroll: string; answer(request: Payload): Answer;
  say(type: string, payload: Payload, envelope?: Payload): void; result(requestId: string, answer: Answer): void; connect(src: string): void;
};

/** The built plugin in a sandboxed frame, and the application around it. */
export class PluginHost extends Reader {
  readonly console: string[] = [];

  constructor(page: Page) {
    super(page, page.frameLocator('iframe'));
    page.on('console', (message) => this.console.push(message.text()));
  }

  async connect(folder = 'reader') {
    await this.page.goto('/');
    await this.page.evaluate((src) => host.connect(src), `/${folder}/index.html`);
    await expect.poll(() => this.sent('ready')).toHaveLength(1);
  }

  /** Opens a document under a new key, which is returned. */
  async show(document: Payload & { file?: Buffer }, marks: Payload[] = []): Promise<string> {
    const { file, ...rest } = document;
    return this.page.evaluate(({ bytes, rest, marks, key }) => {
      if (bytes) host.file = Uint8Array.from(atob(bytes), (letter) => letter.charCodeAt(0)).buffer;
      host.documentKey = key;
      host.scroll = rest.scroll ?? 'reader';
      host.say('document', {
        title: 'Document', kind: 'pdf', ...(bytes && { bytes: { length: host.file.byteLength } }),
        scroll: 'reader', bar: 'reader', preferences: {}, images: 'ask', ...rest,
      });
      host.say('marks', { revision: 1, items: marks });
      return key;
    }, { bytes: file?.toString('base64'), rest, marks, key: randomUUID() });
  }

  say = (type: string, payload: Payload = {}, envelope?: Payload) =>
    this.page.evaluate(([t, p, e]) => host.say(t as string, p as Payload, e as Payload), [type, payload, envelope] as const);
  sent = async (type: string): Promise<Payload[]> =>
    this.page.evaluate((wanted) => host.sent.filter((message) => message.type === wanted).map(({ payload }) => payload), type);
  requests = async (action: string) => (await this.sent('request')).filter((request) => request.action === action);
  last = async (type: string): Promise<Payload | undefined> => (await this.sent(type)).at(-1);
  forget = () => this.page.evaluate(() => { host.sent.length = 0; });

  /** Replaces how the host answers. The function runs in the host's page. */
  answer = (answer: (request: Payload) => Answer) =>
    this.page.evaluate((source) => { host.answer = new Function('request', `return (${source}).call(host, request)`) as typeof host.answer; }, String(answer));
}

export const test = base.extend<{ host: PluginHost }>({
  host: async ({ page }, use) => {
    const plugin = new PluginHost(page);
    await plugin.block();
    await use(plugin);
  },
});
export { expect };

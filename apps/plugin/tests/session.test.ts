import { expect, it, vi } from 'vitest';
import { HostSession } from '../src/session';

const KEY = 'abcdefgh-1234';

function connected() {
  const port = { onmessage: null as ((event: { data: unknown }) => void) | null, start: vi.fn(), postMessage: vi.fn() };
  const session = new HostSession(port as unknown as MessagePort, 's');
  const say = (type: string, payload: object) => port.onmessage!({ data: { apiVersion: 1, sessionId: 's', type, payload } });
  return { session, say, sent: () => port.postMessage.mock.calls.map(([message]) => message) };
}

it('gives every answer to the request it belongs to, in any order', async () => {
  const { session, say, sent } = connected();
  const reads = [0, 10].map((start) => session.request(KEY, 'bytes.read', { start, end: start + 10 }));
  const [first, second] = sent().map((message) => message.payload.requestId);
  expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  say('result', { requestId: second, ok: true, data: { bytes: 'second' } });
  say('result', { requestId: first, ok: false, message: 'Gone.', status: 404 });
  say('result', { requestId: first, ok: true, data: { bytes: 'too late' } });
  await expect(reads[1]).resolves.toEqual({ bytes: 'second' });
  await expect(reads[0]).rejects.toMatchObject({ message: 'Gone.', status: 404 });
});

it('drops a malformed message, and says so once', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const { session, say } = connected();
  const heard = vi.fn();
  session.listen(heard);
  say('viewport', { documentKey: KEY, top: 'high', height: 1 });
  say('viewport', { documentKey: KEY, top: 'high', height: 1 });
  say('viewport', { documentKey: KEY, top: 0, height: 1 });
  expect(heard).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledTimes(1);
});

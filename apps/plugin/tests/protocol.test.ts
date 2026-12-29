import { describe, expect, it } from 'vitest';
import { isConnect, parseHostMessage, themeColor } from '../src/protocol';

const KEY = 'abcdefgh-1234';
const say = (type: string, payload: object, envelope: object = {}) =>
  parseHostMessage({ apiVersion: 1, sessionId: 's', type, payload: { documentKey: KEY, ...payload }, ...envelope }, 's');
const PDF = { title: 'A', kind: 'pdf', bytes: { length: 10 }, scroll: 'reader', bar: 'reader', preferences: {}, images: 'ask' };
const MARK = { id: 'm', kind: 'highlight', quote: 'x' };

describe('a message of the host', () => {
  it('is accepted with unknown fields and with absent or null optional ones', () => {
    expect(say('document', { ...PDF, later: 1 })).toHaveProperty('message.type', 'document');
    expect(say('marks', { revision: 1, items: [{ ...MARK, start: null, pdf: null, color: null }] })).toHaveProperty('message');
  });

  it('accepts both numbered and legacy zoom commands', () => {
    for (const id of ['zoom-in', 'zoom-out', 'zoom-reset']) {
      expect(say('control', { id })).toHaveProperty('message.type', 'control');
      expect(say('control', { id, zoomId: 4 })).toHaveProperty('message.payload.zoomId', 4);
    }
  });

  it.each([
    ['another session', { sessionId: 'other' }],
    ['another version', { apiVersion: 2 }],
    ['an unknown type', { type: 'constructor' }],
  ])('is ignored from %s', (_, envelope) => {
    expect(say('marks', { revision: 1, items: [] }, envelope)).toBeNull();
  });

  it.each([
    ['document', { ...PDF, bytes: undefined }],
    ['document', { ...PDF, bytes: { length: 0 } }],
    ['document', { ...PDF, kind: 'markdown' }],
    ['document', { ...PDF, scroll: 'both' }],
    ['document', { ...PDF, documentKey: 'short' }],
    ['marks', { revision: 1, items: 'all' }],
    ['focus', { token: 't' }],
    ['control', { id: 'zoom-in', zoomId: 0 }],
    ['control', { id: 'zoom-out', zoomId: 1.5 }],
    ['control', { id: 'zoom-reset', zoomId: '2' }],
    ['control', { id: 'find', zoomId: 1 }],
    ['viewport', { top: Number.NaN, height: 1 }],
    ['result', { requestId: 'r', ok: false }],
  ])('of type %s with a wrong field is dropped whole', (type, payload) => {
    expect(say(type, payload)).toEqual({ problem: type });
  });
});

it.each([
  ['an id with a space', { id: 'two words' }],
  ['a rectangle without numbers', { pdf: { pageStart: 1, pageEnd: 1, rects: [{ page: 1, x: 'left' }] } }],
  ['an unknown kind', { kind: 'note' }],
])('drops a mark with %s, and keeps the others', (_, wrong) => {
  expect(say('marks', { revision: 1, items: [{ ...MARK, ...wrong }, MARK] })).toMatchObject({
    message: { payload: { revision: 1, items: [MARK] } },
    problem: 'mark',
  });
});

it('connects only for version 1', () => {
  expect(isConnect({ type: 'slimx.reader.connect', apiVersion: 1, sessionId: 's' })).toBe(true);
  expect(isConnect({ type: 'slimx.reader.connect', apiVersion: 2, sessionId: 's' })).toBe(false);
});

it('takes a colour, and nothing that could load an address', () => {
  expect(['#fff', ' rgb(1, 2, 3)', 'hsla(10deg 20% 30% / .5)'].map(themeColor)).not.toContain(null);
  expect(['url(https://x.example/a)', 'red; background: url(x)', 'var(--x)', undefined].map(themeColor)).toEqual([null, null, null, null]);
});

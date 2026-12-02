import { describe, it, expect } from 'vitest';
import { createJson } from '../../src/kernel';
import { parsePlugin } from '../../src/plugins/core/parse.plugin';
import { stringifyPlugin } from '../../src/plugins/core/stringify.plugin';
import {
  JsonParseError,
  MaxDepthError,
  MaxLengthError,
  CircularReferenceError,
} from '../../src/errors';

const json = createJson();
json.use(parsePlugin, stringifyPlugin);

// Inline subset of the JSONTestSuite (nst/JSONTestSuite) edge cases.
const ACCEPT = [
  '[]',
  '{}',
  '[1e400]',
  '[-0]',
  '[0.5e-10]',
  '9007199254740993',
  '-9007199254740993',
  '123456789012345678901234567890',
  '[1E+2]',
  '["\\ud800"]',
  '["\\udc00\\ud800"]',
  '["\\ud83d\\ude00"]',
  '{"a":1,"a":2}',
  ' \t\r\n[1]\n',
  '"\\u0000"',
  '"\\/"',
  '[[[[[]]]]]',
  '{"__proto__":1}',
  '{"constructor":{"prototype":{"x":1}}}',
  '"  "',
  '[true,false,null]',
];
const REJECT = [
  '',
  ' ',
  '[',
  '[1,]',
  '{"a":1,}',
  '[01]',
  '[1.]',
  '[.5]',
  '[+1]',
  '[1e]',
  '[-]',
  '[NaN]',
  '[Infinity]',
  "['a']",
  '{a:1}',
  '"\\x41"',
  '"\\u12"',
  '"a\nb"',
  '"a\tb"',
  '"\u0001"',
  '[1] x',
  '{"a" 1}',
  '[1 2]',
  'tru',
  'nul',
  '[1]]',
  '"abc',
  '/* c */ 1',
  ' 1',
  '[0x10]',
];

describe('parse matches JSON.parse on edge cases', () => {
  for (const text of ACCEPT) {
    it(`accepts ${JSON.stringify(text)}`, () => {
      const ours = json.parse(text);
      const native = JSON.parse(text);
      expect(ours).toEqual(native);
      expect(Object.is(ours, native) || typeof native === 'object').toBe(true);
    });
  }

  for (const text of REJECT) {
    it(`rejects ${JSON.stringify(text)}`, () => {
      expect(() => JSON.parse(text)).toThrow();
      expect(() => json.parse(text)).toThrow(JsonParseError);
    });
  }

  it('keeps lone surrogates exactly like JSON.parse', () => {
    expect(json.parse('"\\ud800x"')).toBe(JSON.parse('"\\ud800x"'));
  });

  it('rounds numbers beyond 2^53 like JSON.parse', () => {
    expect(json.parse('[9007199254740993]')).toEqual([9007199254740992]);
  });

  it('uses the last value for duplicate keys', () => {
    expect(json.parse('{"a":1,"a":2}')).toEqual({ a: 2 });
  });

  it('creates "__proto__" as an own property instead of replacing the prototype', () => {
    const value = json.parse('{"__proto__":{"isAdmin":true}}') as Record<string, unknown>;
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    expect(value.isAdmin).toBeUndefined();
    expect(Object.keys(value)).toEqual(['__proto__']);
    expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();
  });

  it('throws MaxDepthError (not a stack overflow) for very deep nesting', () => {
    expect(() => json.parse('['.repeat(100_000) + ']'.repeat(100_000))).toThrow(MaxDepthError);
    expect(json.parse('['.repeat(512) + ']'.repeat(512))).toBeDefined();
  });

  it('reports MAX_LENGTH_ERROR and stays an instance of JsonParseError', () => {
    try {
      json.parse('[1,2,3]', { maxLength: 3 });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(MaxLengthError);
      expect(e).toBeInstanceOf(JsonParseError);
      expect((e as MaxLengthError).code).toBe('MAX_LENGTH_ERROR');
    }
  });

  it('rejects non-string input with JsonParseError', () => {
    expect(() => json.parse(undefined as unknown as string)).toThrow(JsonParseError);
    expect(json.safeParse(42 as unknown as string).ok).toBe(false);
  });

  it('applies the reviver with JSON.parse semantics', () => {
    const text = '{"a":1,"b":[1,2,3],"c":{"d":4}}';
    const reviver = function (this: unknown, key: string, value: unknown) {
      if (key === 'a' || key === '1') return undefined;
      if (key === 'd') return (this as Record<string, number>).d! * 10;
      return value;
    };
    expect(json.parse(text, { reviver })).toEqual(JSON.parse(text, reviver));
    expect(Object.keys(json.parse(text, { reviver }) as object)).toEqual(['b', 'c']);
  });
});

describe('stringify', () => {
  it('serializes shared (non-circular) references', () => {
    const shared = { x: 1 };
    expect(json.stringify({ p: shared, q: [shared, shared] })).toBe(
      '{"p":{"x":1},"q":[{"x":1},{"x":1}]}'
    );
  });

  it('still detects real cycles, including through Maps', () => {
    const obj: Record<string, unknown> = { a: 1 };
    obj.self = obj;
    expect(() => json.stringify(obj)).toThrow(CircularReferenceError);
    expect(json.stringify(obj, { circular: '[Circular]' })).toBe('{"a":1,"self":"[Circular]"}');
    const map = new Map<string, unknown>();
    map.set('m', map);
    expect(() => json.stringify(map)).toThrow(CircularReferenceError);
  });

  it('reports the key path of a cycle', () => {
    const inner: Record<string, unknown> = {};
    const obj = { a: { b: inner } };
    inner.c = obj.a;
    try {
      json.stringify(obj);
      expect.unreachable();
    } catch (e) {
      expect((e as CircularReferenceError).context).toEqual({ path: '.a.b.c' });
    }
  });

  it('honours toJSON and omits functions/symbols/undefined like JSON.stringify', () => {
    const value = {
      date: new Date(0),
      custom: { toJSON: (key: string) => `custom:${key}` },
      fn() {},
      sym: Symbol('s'),
      undef: undefined,
      list: [undefined, () => 1, 1],
      boxed: [new Number(1), new String('s'), new Boolean(false)],
    };
    expect(json.stringify(value)).toBe(JSON.stringify(value));
  });

  it('escapes lone surrogates like ES2019 JSON.stringify', () => {
    for (const s of ['\ud800', 'a\udc00b', '😀', '\udc00\ud800', '\u0000\u001f"\\']) {
      expect(json.stringify(s)).toBe(JSON.stringify(s));
    }
  });

  it('calls the replacer with the holder as `this`', () => {
    const holders: unknown[] = [];
    const value = { a: { b: 1 } };
    json.stringify(value, {
      replacer(this: unknown, _key: string, v: unknown) {
        holders.push(this);
        return v;
      },
    });
    expect(holders[1]).toBe(value);
    expect(holders[2]).toBe(value.a);
  });

  it('matches JSON.stringify for random JSON values (indent 0 and 2)', () => {
    let seed = 42;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const strings = ['', 'a', 'é', '\n', '"', '\\', '\ud800', '😀', ' '];
    const gen = (depth: number): unknown => {
      const r = rnd();
      if (depth > 4 || r < 0.4) {
        return [null, true, false, 0, -1.5, 1e21, strings[Math.floor(rnd() * strings.length)]][
          Math.floor(rnd() * 7)
        ];
      }
      if (r < 0.7) return Array.from({ length: Math.floor(rnd() * 4) }, () => gen(depth + 1));
      const o: Record<string, unknown> = {};
      for (const k of strings) if (rnd() < 0.3) o[k] = gen(depth + 1);
      return o;
    };
    for (let i = 0; i < 300; i++) {
      const value = gen(0);
      expect(json.stringify(value)).toBe(JSON.stringify(value));
      expect(json.stringify(value, { indent: 2 })).toBe(JSON.stringify(value, null, 2));
      expect(json.parse(json.stringify(value))).toEqual(value);
    }
  });
});

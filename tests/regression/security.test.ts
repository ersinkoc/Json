import { describe, it, expect, afterEach } from 'vitest';
import { createJson } from '../../src/kernel';
import { corePlugins } from '../../src/plugins';
import { transformPlugin } from '../../src/plugins/optional/transform.plugin';
import { diffPlugin, patchPlugin } from '../../src/plugins/optional/diff.plugin';
import { immutablePlugin } from '../../src/plugins/optional/immutable.plugin';
import { json5Plugin } from '../../src/plugins/optional/json5.plugin';
import { schemaPlugin } from '../../src/plugins/optional/schema.plugin';
import { typePlugin } from '../../src/plugins/optional/type.plugin';
import { deepClone } from '../../src/utils';

const json = createJson();
json.use(
  corePlugins,
  transformPlugin,
  diffPlugin,
  patchPlugin,
  immutablePlugin,
  json5Plugin,
  schemaPlugin,
  typePlugin
);

const proto = Object.prototype as Record<string, unknown>;

afterEach(() => {
  delete proto.polluted;
  delete proto.isAdmin;
});

function expectNotPolluted(): void {
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();
  expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'toString')).toBe(true);
}

const attackJson = '{"__proto__":{"polluted":true,"isAdmin":true}}';

describe('prototype pollution', () => {
  it('unflatten: "constructor.prototype.*" and "__proto__.*" stay plain data', () => {
    const a = json.unflatten({ 'constructor.prototype.polluted': 'yes' }) as Record<string, any>;
    const b = json.unflatten({ '__proto__.polluted': 'yes' }) as Record<string, any>;
    expectNotPolluted();
    expect(a.constructor.prototype.polluted).toBe('yes');
    expect(Object.getPrototypeOf(b)).toBe(Object.prototype);
    expect(Object.keys(b)).toEqual(['__proto__']);
  });

  it('merge: parsed "__proto__" keys never change the result prototype', () => {
    const merged = json.merge({}, JSON.parse(attackJson)) as Record<string, unknown>;
    const deep = json.merge({ a: {} }, { a: JSON.parse(attackJson) }) as Record<string, any>;
    expectNotPolluted();
    expect(merged.isAdmin).toBeUndefined();
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
    expect(deep.a.isAdmin).toBeUndefined();
  });

  it('set/immutableSet: "__proto__" and "constructor.prototype" paths', () => {
    for (const fn of ['set', 'immutableSet'] as const) {
      const r1 = json[fn]({}, '__proto__.polluted', true) as Record<string, unknown>;
      const r2 = json[fn]({}, 'constructor.prototype.polluted', true) as Record<string, any>;
      expectNotPolluted();
      expect(r1.polluted).toBeUndefined();
      expect(Object.getPrototypeOf(r1)).toBe(Object.prototype);
      expect(r2.constructor.prototype.polluted).toBe(true);
    }
  });

  it('get/has never read inherited members', () => {
    expect(json.get({}, 'constructor')).toBeUndefined();
    expect(json.get({}, '__proto__')).toBeUndefined();
    expect(json.has({}, 'toString')).toBe(false);
    expect(json.get({}, 'toString', 'fallback')).toBe('fallback');
  });

  it('patch: no op can reach Object.prototype', () => {
    const attacks = [
      { op: 'replace', path: '/__proto__/polluted', value: true },
      { op: 'add', path: '/__proto__/polluted', value: true },
      { op: 'add', path: '/constructor/prototype/polluted', value: true },
      { op: 'remove', path: '/__proto__/toString' },
      { op: 'copy', from: '/__proto__', path: '/x' },
      { op: 'move', from: '/__proto__/toString', path: '/x' },
    ];
    for (const op of attacks) {
      try {
        json.patch({}, [op]);
      } catch {
        // rejecting is fine; polluting is not
      }
      expectNotPolluted();
    }
    // An own "__proto__" member is ordinary data.
    const doc = JSON.parse('{"__proto__":{"a":1}}');
    const out = json.patch(doc, [
      { op: 'add', path: '/__proto__/polluted', value: true },
    ]) as Record<string, any>;
    expectNotPolluted();
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(out, '__proto__')?.value).toEqual({
      a: 1,
      polluted: true,
    });
  });

  it('parse5 and parse with a reviver keep "__proto__" as own data', () => {
    const a = json.parse5('{__proto__: {isAdmin: true}}') as Record<string, unknown>;
    const b = json.parse(attackJson, { reviver: (_k: string, v: unknown) => v }) as Record<
      string,
      unknown
    >;
    expectNotPolluted();
    expect(a.isAdmin).toBeUndefined();
    expect(b.isAdmin).toBeUndefined();
    expect(Object.keys(b)).toEqual(['__proto__']);
  });

  it('deepClone/clone preserve an own "__proto__" key without changing the prototype', () => {
    const src = JSON.parse(attackJson);
    const copy = deepClone(src) as Record<string, unknown>;
    expect(copy.isAdmin).toBeUndefined();
    expect(Object.keys(copy)).toEqual(['__proto__']);
    expectNotPolluted();
  });

  it('pick/omit/sortKeys/mapValues treat dangerous keys as data', () => {
    const src = JSON.parse(attackJson);
    for (const out of [
      json.pick(src, ['__proto__', 'constructor']),
      json.omit(src, []),
      json.sortKeys(src),
      json.mapValues(src, (v: unknown) => v),
    ] as Record<string, unknown>[]) {
      expect(out.isAdmin).toBeUndefined();
      expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    }
    expect(json.pick({}, ['constructor'])).toEqual({});
    expectNotPolluted();
  });

  it('infer keeps a "__proto__" key as a property', () => {
    expect(json.infer(JSON.parse('{"__proto__":{"a":1},"b":2}'), { name: 'T' })).toBe(
      'interface T {\n  __proto__: { a: number };\n  b: number;\n}'
    );
    expect(json.infer(JSON.parse('{"__proto__":5}'), { name: 'T' })).toContain(
      '__proto__: number;'
    );
    expectNotPolluted();
  });

  it('schema keywords use own properties only', () => {
    expect(json.validate({}, { required: ['toString'] }).valid).toBe(false);
    expect(
      json.validate({ constructor: 1 }, { properties: {}, additionalProperties: false }).valid
    ).toBe(false);
  });
});

describe('regular expression denial of service', () => {
  it('format "email" rejects a long dotted domain in linear time', () => {
    const schema = { type: 'string', format: 'email' } as const;
    const value = 'a@' + '.'.repeat(30_000) + '\n';
    const start = performance.now();
    expect(json.validate(value, schema).valid).toBe(false);
    expect(performance.now() - start).toBeLessThan(200);
    expect(json.validate('a@...', schema).valid).toBe(true);
    expect(json.validate('a@b.', schema).valid).toBe(false);
  });

  it('parse5 rejects a long invalid number in linear time', () => {
    const start = performance.now();
    expect(() => json.parse5('[' + '1'.repeat(30_000) + 'e]')).toThrow(/Invalid number/);
    expect(performance.now() - start).toBeLessThan(200);
    expect(json.parse5('[5., .5, 1.5e3]')).toEqual([5, 0.5, 1500]);
  });
});

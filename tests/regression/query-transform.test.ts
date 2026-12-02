import { describe, it, expect } from 'vitest';
import { createJson } from '../../src/kernel';
import { corePlugins } from '../../src/plugins';
import { pathPlugin } from '../../src/plugins/optional/path.plugin';
import { transformPlugin } from '../../src/plugins/optional/transform.plugin';
import { immutablePlugin } from '../../src/plugins/optional/immutable.plugin';
import { JsonPathError } from '../../src/errors';

const json = createJson();
json.use(corePlugins, pathPlugin, transformPlugin, immutablePlugin);

function timed<T>(fn: () => T, maxMs: number): T {
  const start = performance.now();
  const result = fn();
  expect(performance.now() - start).toBeLessThan(maxMs);
  return result;
}

describe('get/set/has/remove/paths', () => {
  it('set keeps numeric-looking keys on existing objects', () => {
    expect(json.set({ ids: { 1: 'x' } }, 'ids.2', 'y')).toEqual({ ids: { 1: 'x', 2: 'y' } });
    expect(json.immutableSet({ ids: { 1: 'x' } }, 'ids.2', 'y')).toEqual({
      ids: { 1: 'x', 2: 'y' },
    });
    // Missing containers are still created as arrays for numeric segments.
    expect(json.set({}, 'items[1]', 'b')).toEqual({ items: [undefined, 'b'] });
  });

  it('set/remove return deep copies and never mutate the input', () => {
    const input = { a: { b: [1, 2] }, c: { d: 1 } };
    const out = json.set(input, 'a.b[0]', 9) as typeof input;
    out.c.d = 2;
    expect(input).toEqual({ a: { b: [1, 2] }, c: { d: 1 } });
    const removed = json.remove(input, 'a.b[0]') as typeof input;
    removed.c.d = 3;
    expect(input.c.d).toBe(1);
  });

  it('remove of a missing path does not create keys', () => {
    expect(json.remove({ a: 1 }, 'b.c')).toEqual({ a: 1 });
    expect(Object.keys(json.remove({ a: 1 }, 'b.c') as object)).toEqual(['a']);
    expect(json.immutableRemove({ a: 1 }, 'b.c')).toEqual({ a: 1 });
    expect(Object.keys(json.immutableRemove({ a: 1 }, 'b.c') as object)).toEqual(['a']);
  });

  it('paths() output always resolves back with get()', () => {
    const obj = {
      'a.b': { 'x"y': 1, 'p\\q': [true] },
      'a-b': 2,
      '0': { '[x]': 3 },
      plain: { ok: 4 },
    };
    const paths = json.paths(obj);
    for (const path of paths) {
      expect(json.has(obj, path), path).toBe(true);
    }
    expect(json.get(obj, paths.find((p: string) => p.includes('p\\\\q'))!)).toEqual([true]);
    expect(paths).toContain('plain.ok');
  });
});

describe('JSONPath', () => {
  it('$.. on circular input returns a finite result (cycles are not followed)', () => {
    const o: Record<string, unknown> = { x: 1, child: { x: 2 } };
    let reads = 0;
    // A getter that fails fast instead of letting a regression exhaust memory
    Object.defineProperty(o, 'self', {
      enumerable: true,
      get: () => {
        if (++reads > 1000) throw new Error('cycle followed');
        return o;
      },
    });
    (o.child as Record<string, unknown>).parent = o;
    expect(json.query(o, '$..x')).toEqual([1, 2]);
    const shared = { x: 9 };
    expect(json.query({ a: shared, b: shared }, '$..x')).toEqual([9, 9]);
  });

  const data = {
    store: {
      books: [
        { title: 'A', price: 10, tags: { cat: 'fiction' } },
        { title: 'B', price: 25, isbn: 'x' },
        { title: 'C', price: 15 },
      ],
    },
  };

  it('supports all comparison operators (<= and >= used to match nothing)', () => {
    expect(json.query(data, '$.store.books[?(@.price <= 15)].title')).toEqual(['A', 'C']);
    expect(json.query(data, '$.store.books[?(@.price >= 15)].title')).toEqual(['B', 'C']);
    expect(json.query(data, '$.store.books[?(@.price < 15)].title')).toEqual(['A']);
    expect(json.query(data, '$.store.books[?(@.price > 15)].title')).toEqual(['B']);
    expect(json.query(data, '$.store.books[?(@.price != 10)].title')).toEqual(['B', 'C']);
    expect(json.query(data, "$.store.books[?(@.title == 'C')].price")).toEqual([15]);
  });

  it('uses strict comparisons and supports nested and existence filters', () => {
    const items = [{ v: 0 }, { v: '' }, { v: false }, { v: '0' }, { v: null }, {}];
    expect(json.query(items, '$[?(@.v == 0)]')).toEqual([{ v: 0 }]);
    expect(json.query(items, '$[?(@.v == null)]')).toEqual([{ v: null }]);
    expect(json.query(items, "$[?(@.v < '1')]")).toEqual([{ v: '' }, { v: '0' }]);
    expect(json.query(data, '$.store.books[?(@.tags.cat == "fiction")].title')).toEqual(['A']);
    expect(json.query(data, '$.store.books[?(@.isbn)].title')).toEqual(['B']);
  });

  it('supports negative indexes, slices and unions', () => {
    const arr = { a: [0, 1, 2, 3, 4] };
    expect(json.query(arr, '$.a[-1]')).toEqual([4]);
    expect(json.query(arr, '$.a[-2:]')).toEqual([3, 4]);
    expect(json.query(arr, '$.a[:2]')).toEqual([0, 1]);
    expect(json.query(arr, '$.a[1:4:2]')).toEqual([1, 3]);
    expect(json.query(arr, '$.a[0,2,-1]')).toEqual([0, 2, 4]);
    expect(json.query({ x: 1, y: 2, z: 3 }, "$['x','z']")).toEqual([1, 3]);
    expect(json.query(arr, '$.a[9]')).toEqual([]);
  });

  it('descendant selectors work with names, wildcards and indexes', () => {
    const doc = { a: { b: { c: 1 }, c: 2 }, list: [{ c: 3 }] };
    expect(json.query(doc, '$..c')).toEqual([2, 1, 3]);
    expect(json.query(doc, '$..*').length).toBe(7);
    expect(json.query(doc, '$..[0].c')).toEqual([3]);
  });

  it('never returns inherited members', () => {
    expect(json.query({}, '$.constructor')).toEqual([]);
    expect(json.query({}, "$['__proto__']")).toEqual([]);
    expect(json.query([{}], '$..toString')).toEqual([]);
  });

  it('throws JsonPathError for unsupported or malformed syntax', () => {
    for (const expr of [
      '$.a-b',
      '$[',
      '$["a"',
      '$[?(@.a && @.b)]',
      '$[?(@.a == )]',
      '$.[1',
      '$[1:2:-1]',
      '$[?(@.a == unquoted)]',
    ]) {
      expect(() => json.query({}, expr), expr).toThrow(JsonPathError);
    }
  });

  it('adversarial expressions finish quickly (no ReDoS / deep recursion)', () => {
    timed(() => json.query({}, '$' + '.a'.repeat(100_000)), 2000);
    timed(
      () =>
        expect(() =>
          json.query(
            [],
            `$[?(@.a ${' '.repeat(50_000)}== ${'1'.repeat(10)}${' '.repeat(50_000)}x)]`
          )
        ).toThrow(),
      2000
    );
    timed(
      () =>
        expect(() => json.query([], '$[?(@' + '.a'.repeat(50_000) + ' ==)]')).toThrow(
          JsonPathError
        ),
      2000
    );
    // Deep data with a descendant query: iterative traversal, no stack overflow.
    let deep: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 20_000; i++) deep = { n: deep };
    expect(timed(() => json.query(deep, '$..leaf'), 2000)).toEqual([1]);
    const wide = { items: Array.from({ length: 50_000 }, (_, i) => ({ v: i })) };
    expect(timed(() => json.query(wide, '$.items[?(@.v >= 49998)].v'), 2000)).toEqual([
      49998, 49999,
    ]);
  });
});

describe('transform', () => {
  it('unflatten(flatten(x)) restores arrays and empty objects/arrays', () => {
    const value = { list: [1, { n: 2 }], empty: {}, none: [], deep: { m: [[3], []] } };
    expect(json.flatten(value)).toMatchObject({
      'list[0]': 1,
      'list[1].n': 2,
      empty: {},
      none: [],
      'deep.m[0][0]': 3,
    });
    expect(json.unflatten(json.flatten(value))).toEqual(value);
    expect(json.unflatten(json.flatten([1, [2]]))).toEqual([1, [2]]);
    // dotted keys still unflatten to objects, numeric names included
    expect(json.unflatten({ 'a.0': 1 })).toEqual({ a: { '0': 1 } });
  });

  it('arrayMerge works for nested arrays (it used to be ignored)', () => {
    expect(json.merge({ items: [1] }, { items: [2] }, { arrayMerge: 'concat' })).toEqual({
      items: [1, 2],
    });
    expect(json.merge({ a: [{ x: 1 }, 2] }, { a: [{ y: 1 }] }, { arrayMerge: 'merge' })).toEqual({
      a: [{ x: 1, y: 1 }, 2],
    });
    expect(json.merge({ a: [1, 2] }, { a: [3] })).toEqual({ a: [3] });
    expect(json.merge([1], [2], { arrayMerge: 'concat' })).toEqual([1, 2]);
  });

  it('merge does not treat a data object containing "deep" as options unless it is own', () => {
    expect(json.merge({ a: 1 }, { b: 2 })).toEqual({ a: 1, b: 2 });
    expect(json.merge({ a: { x: 1 } }, { a: { y: 2 } }, { deep: false })).toEqual({ a: { y: 2 } });
  });

  it('mapValues/filterValues pass the property key (documented example)', () => {
    expect(
      json.filterValues({ foo: 1, bar: 2, baz: 3 }, (_v: unknown, k: string) => k.startsWith('b'))
    ).toEqual({ bar: 2, baz: 3 });
    const seen: string[] = [];
    json.mapValues({ a: 1, b: { c: 2 }, d: [3] }, (v: unknown, k: string) => {
      seen.push(k);
      return v;
    });
    expect(seen).toEqual(['a', 'c', '0']);
  });

  it('unflatten ignores empty segments and overwrites primitives with containers', () => {
    expect(json.unflatten({ 'a.b': 1, 'a..c': 2 })).toEqual({ a: { b: 1, c: 2 } });
    expect(json.unflatten({ a: 1, 'a.b': 2 })).toEqual({ a: { b: 2 } });
  });
});

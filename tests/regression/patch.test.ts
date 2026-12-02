import { describe, it, expect } from 'vitest';
import { createJson } from '../../src/kernel';
import { corePlugins } from '../../src/plugins';
import { diffPlugin, patchPlugin, parsePointer } from '../../src/plugins/optional/diff.plugin';
import { JsonPatchError } from '../../src/errors';
import type { JsonPatchOperation } from '../../src/types';

const json = createJson();
json.use(corePlugins, diffPlugin, patchPlugin);

const patch = (doc: unknown, ops: unknown[]) => json.patch(doc, ops as JsonPatchOperation[]);

describe('JSON Pointer (RFC 6901)', () => {
  it('unescapes ~1 then ~0', () => {
    expect(parsePointer('')).toEqual([]);
    expect(parsePointer('/')).toEqual(['']);
    expect(parsePointer('/a~1b/m~0n/~01')).toEqual(['a/b', 'm~n', '~1']);
  });

  it('rejects malformed pointers', () => {
    expect(() => parsePointer('a/b')).toThrow(JsonPatchError);
    expect(() => parsePointer('/a~2')).toThrow(JsonPatchError);
  });

  it('resolves the RFC 6901 example document', () => {
    const doc = {
      foo: ['bar', 'baz'],
      '': 0,
      'a/b': 1,
      'c%d': 2,
      'e^f': 3,
      'g|h': 4,
      'i\\j': 5,
      'k"l': 6,
      ' ': 7,
      'm~n': 8,
    };
    const cases: Array<[string, unknown]> = [
      ['', doc],
      ['/foo', ['bar', 'baz']],
      ['/foo/0', 'bar'],
      ['/', 0],
      ['/a~1b', 1],
      ['/c%d', 2],
      ['/e^f', 3],
      ['/g|h', 4],
      ['/i\\j', 5],
      ['/k"l', 6],
      ['/ ', 7],
      ['/m~0n', 8],
    ];
    for (const [pointer, expected] of cases) {
      expect(patch(doc, [{ op: 'test', path: pointer, value: expected }])).toEqual(doc);
    }
  });
});

describe('JSON Patch (RFC 6902)', () => {
  it('RFC appendix examples', () => {
    expect(patch({ foo: 'bar' }, [{ op: 'add', path: '/baz', value: 'qux' }])).toEqual({
      foo: 'bar',
      baz: 'qux',
    });
    expect(patch({ foo: ['bar', 'baz'] }, [{ op: 'add', path: '/foo/1', value: 'qux' }])).toEqual({
      foo: ['bar', 'qux', 'baz'],
    });
    expect(patch({ foo: ['bar'] }, [{ op: 'add', path: '/foo/-', value: ['abc', 'def'] }])).toEqual(
      { foo: ['bar', ['abc', 'def']] }
    );
    expect(
      patch({ foo: { bar: 'baz', waldo: 'fred' }, qux: { corge: 'grault' } }, [
        { op: 'move', from: '/foo/waldo', path: '/qux/thud' },
      ])
    ).toEqual({ foo: { bar: 'baz' }, qux: { corge: 'grault', thud: 'fred' } });
    expect(
      patch({ foo: ['all', 'grass', 'cows', 'eat'] }, [
        { op: 'move', from: '/foo/1', path: '/foo/3' },
      ])
    ).toEqual({ foo: ['all', 'cows', 'eat', 'grass'] });
    expect(patch({ '/': 9, '~1': 10 }, [{ op: 'test', path: '/~01', value: 10 }])).toEqual({
      '/': 9,
      '~1': 10,
    });
    expect(() => patch({ '/': 9, '~1': 10 }, [{ op: 'test', path: '/~01', value: '10' }])).toThrow(
      JsonPatchError
    );
    expect(
      patch({ foo: 'bar' }, [{ op: 'add', path: '/child', value: { grandchild: {} } }])
    ).toEqual({ foo: 'bar', child: { grandchild: {} } });
  });

  it('test compares structurally (objects, arrays, key order)', () => {
    const doc = { a: { b: [1, { c: 2 }], d: null } };
    expect(patch(doc, [{ op: 'test', path: '/a', value: { d: null, b: [1, { c: 2 }] } }])).toEqual(
      doc
    );
    expect(() => patch(doc, [{ op: 'test', path: '/a/b', value: [1] }])).toThrow(JsonPatchError);
    expect(() => patch(doc, [{ op: 'test', path: '/missing', value: null }])).toThrow(
      JsonPatchError
    );
  });

  it('errors are JsonPatchError with the failing operation index', () => {
    try {
      patch({ a: 1 }, [
        { op: 'test', path: '/a', value: 1 },
        { op: 'replace', path: '/zzz', value: 1 },
      ]);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(JsonPatchError);
      expect((e as JsonPatchError).code).toBe('JSON_PATCH_ERROR');
      expect((e as JsonPatchError).context?.index).toBe(1);
    }
  });

  it('rejects invalid targets instead of corrupting the document', () => {
    const doc = { a: { b: 1 }, arr: [1, 2] };
    const invalid = [
      { op: 'add', path: '/x/y', value: 5 }, // missing parent (used to replace the whole doc)
      { op: 'move', from: '/a', path: '/a/c' }, // move into own child (used to drop data)
      { op: 'remove', path: '/arr/foo' }, // non-numeric index (used to remove arr[0])
      { op: 'remove', path: '/arr/-' },
      { op: 'remove', path: '/arr/01' },
      { op: 'add', path: '/arr/5', value: 0 }, // index > length
      { op: 'replace', path: '/arr/2', value: 0 },
      { op: 'replace', path: '/missing', value: 0 },
      { op: 'remove', path: '/missing' },
      { op: 'copy', from: '/missing', path: '/b' },
      { op: 'add', path: '/a/b/c', value: 1 }, // parent is a number
      { op: 'nope', path: '/a' },
      { op: 'add', path: '/b' }, // missing value
      { op: 'move', path: '/b' }, // missing from
    ];
    for (const op of invalid) {
      expect(() => patch(doc, [op]), JSON.stringify(op)).toThrow(JsonPatchError);
    }
    expect(doc).toEqual({ a: { b: 1 }, arr: [1, 2] });
  });

  it('is atomic and never mutates its input', () => {
    const doc = { a: [1, 2, 3], o: { x: 1 } };
    const snapshot = structuredClone(doc);
    expect(() =>
      patch(doc, [
        { op: 'remove', path: '/a/0' },
        { op: 'add', path: '/o/y', value: 2 },
        { op: 'test', path: '/o/x', value: 999 },
      ])
    ).toThrow(JsonPatchError);
    expect(doc).toEqual(snapshot);
    const value = { deep: { v: 1 } };
    const out = patch(doc, [{ op: 'add', path: '/v', value }]) as Record<string, any>;
    out.v.deep.v = 2;
    expect(value.deep.v).toBe(1);
  });

  it('copy and move into arrays insert (add semantics)', () => {
    expect(patch({ arr: [1, 2] }, [{ op: 'copy', from: '/arr/0', path: '/arr/1' }])).toEqual({
      arr: [1, 1, 2],
    });
    expect(patch({ arr: [1, 2], v: 9 }, [{ op: 'move', from: '/v', path: '/arr/-' }])).toEqual({
      arr: [1, 2, 9],
    });
    expect(patch({ a: 1 }, [{ op: 'move', from: '/a', path: '/a' }])).toEqual({ a: 1 });
  });

  it('"" addresses the whole document; "/" the member named ""', () => {
    expect(patch({ a: 1 }, [{ op: 'add', path: '', value: { b: 2 } }])).toEqual({ b: 2 });
    expect(patch({ a: 1 }, [{ op: 'replace', path: '', value: 3 }])).toBe(3);
    expect(patch({ a: 1 }, [{ op: 'add', path: '/', value: 2 }])).toEqual({ a: 1, '': 2 });
  });

  it('validatePatch reports malformed operations', () => {
    expect(json.validatePatch([{ op: 'add', path: '/a', value: 1 }])).toEqual({ valid: true });
    const result = json.validatePatch([null, { op: 'add', path: 'a', value: 1 }] as never);
    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(2);
  });
});

// Deterministic PRNG for property tests
function makeRandom(seed: number) {
  return () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
}
const KEYS = ['a', 'b', 'c/d', 'e~f', '~0', '__proto__', 'constructor', 'toString', '', '-', '0'];
function genValue(rnd: () => number, depth = 0): unknown {
  const r = rnd();
  if (depth > 3 || r < 0.3) return [1, 'x', null, true, 2.5, ''][Math.floor(rnd() * 6)];
  if (r < 0.6) return Array.from({ length: Math.floor(rnd() * 4) }, () => genValue(rnd, depth + 1));
  const o: Record<string, unknown> = {};
  for (const k of KEYS) {
    if (rnd() < 0.35) {
      Object.defineProperty(o, k, {
        value: genValue(rnd, depth + 1),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  return o;
}

describe('diff/patch properties', () => {
  it('patch(a, diff(a, b)) deep-equals b for random documents', () => {
    const rnd = makeRandom(7);
    for (let i = 0; i < 500; i++) {
      const a = genValue(rnd);
      const b = genValue(rnd);
      const ops = json.diff(a, b);
      const out = patch(a, ops);
      expect(out, `case ${i}`).toEqual(b);
    }
  });

  it('diff never uses inherited members and emits RFC root pointers', () => {
    expect(json.diff({ toString: 1 }, {})).toEqual([{ op: 'remove', path: '/toString' }]);
    expect(json.diff({}, { constructor: 1 })).toEqual([
      { op: 'add', path: '/constructor', value: 1 },
    ]);
    expect(json.diff(1, 2)).toEqual([{ op: 'replace', path: '', value: 2 }]);
    expect(json.diff({ 'a/b': 1 }, { 'a/b': 2 })).toEqual([
      { op: 'replace', path: '/a~1b', value: 2 },
    ]);
  });

  it('reversePatch(ops, a) applied to patch(a, ops) restores a', () => {
    const rnd = makeRandom(11);
    for (let i = 0; i < 300; i++) {
      const a = genValue(rnd);
      const b = genValue(rnd);
      const ops = json.diff(a, b);
      const reversed = json.reversePatch(ops, a);
      expect(patch(patch(a, ops), reversed), `case ${i}`).toEqual(a);
    }
  });

  it('reversePatch handles move, copy, "-" and overwrites', () => {
    const a = { arr: [1, 2, 3], o: { k: 'old' }, v: 'moved' };
    const ops = [
      { op: 'move', from: '/arr/0', path: '/arr/-' },
      { op: 'copy', from: '/o', path: '/o2' },
      { op: 'add', path: '/o/k', value: 'new' },
      { op: 'move', from: '/v', path: '/o/k' },
      { op: 'add', path: '/arr/-', value: 4 },
    ] as JsonPatchOperation[];
    const reversed = json.reversePatch(ops, a);
    expect(patch(patch(a, ops), reversed)).toEqual(a);
  });
});

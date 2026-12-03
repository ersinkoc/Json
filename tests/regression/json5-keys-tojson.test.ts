/**
 * Regression (after 1.3.1):
 * - parse5 accepted only ASCII unquoted keys; JSON5 keys are ECMAScript 5.1
 *   IdentifierNames, so `{ café: 1 }` and `{ ab: 1 }` are valid.
 * - stringify5 ignored toJSON() (a Date became `{}`) and wrote a BigInt as `null`.
 */
import { describe, it, expect } from 'vitest';
import { CircularReferenceError, createJson } from '../../src/index';
import { json5Plugin } from '../../src/plugins';

describe('json5 keys and toJSON', () => {
  const j = createJson();
  j.use(json5Plugin);

  it('parses Unicode and escaped unquoted keys', () => {
    expect(j.parse5('{ café: 1, ключ: 2, \\u0061b: 3 }')).toEqual({ café: 1, ключ: 2, ab: 3 });
    expect(() => j.parse5('{ \\u0020: 1 }')).toThrow(/Invalid character in key/);
  });

  it('applies toJSON and writes a BigInt as a number', () => {
    expect(j.stringify5({ d: new Date(0), n: 12n })).toBe('{d:"1970-01-01T00:00:00.000Z",n:12}');
  });
});

describe('stringify5 follows JSON.stringify and the JSON5 grammar', () => {
  const j = createJson();
  j.use(json5Plugin);

  it('never writes \\0 before a digit (a forbidden legacy octal escape)', () => {
    expect(j.stringify5('\u00001')).toBe('"\\x001"');
    expect(j.stringify5('\u0000a')).toBe('"\\0a"');
    expect(j.parse5(j.stringify5('\u00001'))).toBe('\u00001');
  });

  it('leaves out undefined, function and symbol members; writes them as null in arrays', () => {
    expect(j.stringify5({ a: undefined, f: () => 1, s: Symbol('s'), b: 1 })).toBe('{b:1}');
    expect(j.stringify5([undefined, () => 1])).toBe('[null,null]');
  });

  it('throws CircularReferenceError for a cycle, but accepts a shared reference', () => {
    const o: Record<string, unknown> = {};
    o.self = o;
    expect(() => j.stringify5(o)).toThrow(CircularReferenceError);
    const shared = { x: 1 };
    expect(j.stringify5({ a: shared, b: [shared] })).toBe('{a:{x:1},b:[{x:1}]}');
  });

  it('honours the ascii and space options', () => {
    expect(j.stringify5('ü😀', { ascii: true })).toBe('"\\u00fc\\ud83d\\ude00"');
    expect(j.stringify5('ü')).toBe('"ü"');
    expect(j.stringify5({ a: 1 }, { space: '  ' })).toBe('{\n  a: 1\n}');
    expect(j.stringify5({ a: 1 }, { indent: 1, space: '    ' })).toBe('{\n a: 1\n}');
  });
});

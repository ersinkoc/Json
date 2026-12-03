/**
 * Regression (after 1.3.1):
 * - parse5 accepted only ASCII unquoted keys; JSON5 keys are ECMAScript 5.1
 *   IdentifierNames, so `{ café: 1 }` and `{ ab: 1 }` are valid.
 * - stringify5 ignored toJSON() (a Date became `{}`) and wrote a BigInt as `null`.
 */
import { describe, it, expect } from 'vitest';
import { createJson } from '../../src/index';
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

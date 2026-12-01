/**
 * Regression (1.1.3): JSON5 allows a backslash followed by any line terminator
 * inside a string as a line continuation. `\` + CRLF threw "Unescaped line
 * terminator in string" (the CR was consumed as the continuation, then the LF
 * was seen as a raw newline). Files with Windows line endings hit this.
 */
import { describe, it, expect } from 'vitest';
import { createJson } from '../../src/index';
import { json5Plugin } from '../../src/plugins';

describe('parse5 line continuations', () => {
  const j = createJson();
  j.use(json5Plugin);

  it.each([
    ['LF', '\n'],
    ['CRLF', '\r\n'],
    ['CR', '\r'],
    ['LS', ' '],
    ['PS', ' '],
  ])('joins the lines of a %s continuation', (_name, eol) => {
    expect(j.parse5(`{a: 'x\\${eol}y', b: "1\\${eol}2"}`)).toEqual({ a: 'xy', b: '12' });
  });

  it('keeps only one terminator per continuation (a raw CRLF after it still fails)', () => {
    expect(() => j.parse5("'x\\\r\n\r\ny'")).toThrow(/Unescaped line terminator/);
  });
});

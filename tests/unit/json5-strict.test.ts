import { describe, it, expect, beforeAll } from 'vitest';
import { json } from '../../src/index';
import { JsonParseError, MaxDepthError } from '../../src/errors';
import { json5Plugin } from '../../src/plugins/optional/json5.plugin';

describe('JSON5 plugin: escapes, errors and round-trips', () => {
  beforeAll(() => {
    json.use(json5Plugin);
  });

  describe('parse5 string escapes', () => {
    it('decodes every single-character escape', () => {
      const text = String.raw`"\'\"\\\/\b\f\n\r\t\v\0"`;
      expect(json.parse5(text)).toBe('\'"\\/\b\f\n\r\t\v\0');
    });

    it('decodes \\x and \\u escapes', () => {
      expect(json.parse5(String.raw`'\x41é€'`)).toBe('Aé€');
    });

    it('keeps the character for an unknown escape', () => {
      expect(json.parse5(String.raw`'\q\%'`)).toBe('q%');
    });

    it('treats an escaped line terminator as a line continuation', () => {
      expect(json.parse5("'a\\\nb\\\rc\\\u2028d\\\u2029e'")).toBe('abcde');
    });

    it('rejects malformed hex escapes', () => {
      expect(() => json.parse5(String.raw`'\x4'`)).toThrow(/Invalid \\x escape/);
      expect(() => json.parse5(String.raw`'\uZZZZ'`)).toThrow(/Invalid \\u escape/);
    });

    it('rejects raw line terminators and unterminated strings', () => {
      expect(() => json.parse5("'a\nb'")).toThrow(/Unescaped line terminator/);
      expect(() => json.parse5("'a\rb'")).toThrow(/Unescaped line terminator/);
      expect(() => json.parse5("'abc")).toThrow(/Unterminated string/);
    });
  });

  describe('parse5 structure errors', () => {
    it('rejects non-string input', () => {
      expect(() => (json.parse5 as (t: unknown) => unknown)(null)).toThrow(/got null/);
      expect(() => (json.parse5 as (t: unknown) => unknown)(42)).toThrow(/got number/);
    });

    it('rejects unterminated block comments', () => {
      expect(() => json.parse5('/* never closed')).toThrow(/Unterminated block comment/);
    });

    it('does not treat a lone slash as a comment', () => {
      expect(() => json.parse5('1 /')).toThrow(JsonParseError);
    });

    it('accepts other JSON5 whitespace', () => {
      expect(json.parse5('\v\f   [1]')).toEqual([1]);
    });

    it('reports missing colons, commas and keys', () => {
      expect(() => json.parse5('{a 1}')).toThrow(/Expected ":"/);
      expect(() => json.parse5('{a: 1 b: 2}')).toThrow(/Expected "," or "}"/);
      expect(() => json.parse5('{: 1}')).toThrow(/Expected key/);
      expect(() => json.parse5('[1 2]')).toThrow(/Expected "," or "]"/);
    });

    it('accepts empty containers and quoted keys', () => {
      expect(json.parse5('{ }')).toEqual({});
      expect(json.parse5('[ ]')).toEqual([]);
      expect(json.parse5(`{'a b': 1, "c": 2, d1: 3}`)).toEqual({ 'a b': 1, c: 2, d1: 3 });
    });

    it('enforces maxDepth for objects and arrays', () => {
      expect(() => json.parse5('[[[1]]]', { maxDepth: 2 })).toThrow(MaxDepthError);
      expect(() => json.parse5('{a:{b:{c:1}}}', { maxDepth: 2 })).toThrow(MaxDepthError);
      expect(json.parse5('[[1]]', { maxDepth: 2 })).toEqual([[1]]);
    });
  });

  describe('parse5 numbers and literals', () => {
    it('parses signed Infinity and NaN', () => {
      expect(json.parse5('+Infinity')).toBe(Infinity);
      expect(json.parse5('-Infinity')).toBe(-Infinity);
      expect(json.parse5('-NaN')).toBeNaN();
      expect(json.parse5('+NaN')).toBeNaN();
    });

    it('parses signed hexadecimal and exponents', () => {
      expect(json.parse5('-0x1F')).toBe(-31);
      expect(json.parse5('0XfF')).toBe(255);
      expect(json.parse5('1e+3')).toBe(1000);
      expect(json.parse5('-2.5E-1')).toBe(-0.25);
    });

    it('rejects malformed numbers', () => {
      expect(() => json.parse5('0x')).toThrow(/Invalid hexadecimal number/);
      expect(() => json.parse5('1.2.3')).toThrow(/Invalid number/);
      expect(() => json.parse5('-')).toThrow(/Invalid number/);
      expect(() => json.parse5('[1-2]')).toThrow(JsonParseError);
    });

    it('parses and rejects boolean literals', () => {
      expect(json.parse5('false')).toBe(false);
      expect(json.parse5('true')).toBe(true);
      expect(() => json.parse5('fals')).toThrow(/Unexpected character/);
      expect(() => json.parse5('tru')).toThrow(/Unexpected character/);
    });

    it('rejects unknown leading characters', () => {
      expect(() => json.parse5('@')).toThrow(/Unexpected character '@'/);
      expect(() => json.parse5('Infinit')).toThrow(/Unexpected character/);
    });
  });

  describe('stringify5 escapes', () => {
    it('escapes control characters, backslashes and the active quote', () => {
      const value = '\b\f\n\r\t\v\0\\"\'';
      expect(json.stringify5(value)).toBe('"\\b\\f\\n\\r\\t\\v\\0\\\\\\"\'"');
      expect(json.stringify5(value, { quote: "'" })).toBe("'\\b\\f\\n\\r\\t\\v\\0\\\\\"\\''");
    });

    it('round-trips escaped strings through parse5', () => {
      const value = {
        'not an identifier': 'x\b\f\n\r\t\v\0\\"\'y',
        list: [true, false, null, -Infinity],
      };
      expect(json.parse5(json.stringify5(value))).toEqual(value);
      expect(json.parse5(json.stringify5(value, { indent: '\t', quote: "'" }))).toEqual(value);
    });
  });
});

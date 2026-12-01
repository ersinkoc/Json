/**
 * Regression (1.1.2): with the query plugin loaded (the default `json`),
 * `get(name)` / `has(name)` — typed on `JsonInstance` as the kernel's method
 * lookup — were treated as `get(obj, path)` / `has(obj, path)` with no path:
 * `json.has('nope')` returned true and `json.get('parse')` returned the
 * string 'parse'. One string argument now means the method lookup again.
 */
import { describe, it, expect } from 'vitest';
import json, { createJson } from '../../src/index';
import { queryPlugin } from '../../src/plugins';

describe('get(name) / has(name) with the query plugin loaded', () => {
  it('has(name) reports whether a method is registered', () => {
    expect(json.has('parse')).toBe(true);
    expect(json.has('get')).toBe(true);
    expect(json.has('nope')).toBe(false);
  });

  it('get(name) returns the registered method, or undefined', () => {
    expect(typeof json.get('parse')).toBe('function');
    expect(json.get<(s: string) => unknown>('parse')!('{"a":1}')).toEqual({ a: 1 });
    expect(json.get('nope')).toBeUndefined();
  });

  it('get(obj, path[, fallback]) / has(obj, path) still query objects', () => {
    expect(json.get({ a: { b: 1 } }, 'a.b')).toBe(1);
    expect(json.get({ a: {} }, 'a.b', 'x')).toBe('x');
    expect(json.has({ a: { b: 1 } }, 'a.b')).toBe(true);
    expect(json.has({ a: 1 }, 'b')).toBe(false);
  });

  it('works the same on a fresh instance with only the query plugin', () => {
    const j = createJson();
    j.use(queryPlugin);
    expect(j.has('get')).toBe(true);
    expect(j.has('parse')).toBe(false);
    expect(typeof j.get('has')).toBe('function');
  });
});

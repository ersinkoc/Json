/**
 * Every example in README.md, executed against the public entry points
 * (src/index.ts and src/plugins/index.ts) with the README's claimed results.
 * This file is also type-checked (tsconfig.test.json), so the README snippets
 * must compile for TypeScript users.
 */
import { describe, it, expect } from 'vitest';
import { json, createJson, JsonParseError } from '../src/index';
import {
  pathPlugin,
  transformPlugin,
  schemaPlugin,
  diffPlugin,
  patchPlugin,
  repairPlugin,
  json5Plugin,
  typePlugin,
  streamPlugin,
  immutablePlugin,
  preset,
} from '../src/plugins/index';

describe('README examples', () => {
  it('Quick Start', () => {
    const data = json.parse('{"name": "Alice", "age": 30}');
    expect(data).toEqual({ name: 'Alice', age: 30 });

    const result = json.safeParse('{"valid": true}');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({ valid: true });
    }

    expect(json.get(data, 'name')).toBe('Alice');
    expect(json.get({ users: [{ email: 'a@b.c' }] }, 'users[0].email')).toBe('a@b.c');

    const updated = json.set(data, 'age', 31);
    expect(updated).toEqual({ name: 'Alice', age: 31 });
    expect(data).toEqual({ name: 'Alice', age: 30 });

    expect(json.stringify(data, { indent: 2 })).toBe('{\n  "name": "Alice",\n  "age": 30\n}');
  });

  it('Core API', () => {
    const obj = { a: { b: [1, 2] } };
    expect(json.has(obj, 'a.b[1]')).toBe(true);
    expect(json.remove(obj, 'a.b[0]')).toEqual({ a: { b: [2] } });
    expect(json.paths(obj)).toEqual(['a', 'a.b', 'a.b[0]', 'a.b[1]']);
    expect(json.get(obj, 'a.x', 'fallback')).toBe('fallback');
    expect(() => json.parse('{bad')).toThrow(JsonParseError);
  });

  it('Plugins and presets (spread and non-spread)', () => {
    const k = createJson();
    k.use(pathPlugin, transformPlugin);
    expect(k.has('query')).toBe(true);
    for (const p of [
      preset.full,
      preset.minimal,
      preset.validation,
      preset.manipulation,
      preset.formats,
      preset.streaming,
    ]) {
      const a = createJson();
      a.use(...p);
      const b = createJson();
      b.use(p);
      expect(a.listPlugins()).toEqual(b.listPlugins());
    }
    expect(streamPlugin.name).toBe('stream');
    expect(immutablePlugin.name).toBe('immutable');
  });

  it('JSONPath', () => {
    const j = createJson();
    j.use(pathPlugin);
    const data = {
      store: {
        books: [
          { title: 'Book A', price: 10 },
          { title: 'Book B', price: 25 },
        ],
      },
    };
    expect(j.query(data, '$.store.books[*].title')).toEqual(['Book A', 'Book B']);
    expect(j.query(data, '$.store.books[?(@.price < 15)]')).toEqual([
      { title: 'Book A', price: 10 },
    ]);
  });

  it('Transform', () => {
    const j = createJson();
    j.use(transformPlugin);
    expect(j.merge({ a: 1 }, { b: 2 })).toEqual({ a: 1, b: 2 });
    expect(j.flatten({ a: { b: { c: 1 } } })).toEqual({ 'a.b.c': 1 });
    expect(j.pick({ a: 1, b: 2, c: 3 }, ['a', 'b'])).toEqual({ a: 1, b: 2 });
    expect(j.omit({ a: 1, b: 2 }, ['b'])).toEqual({ a: 1 });
  });

  it('Schema', () => {
    const j = createJson();
    j.use(schemaPlugin);
    const schema = {
      type: 'object',
      required: ['name', 'email'],
      properties: {
        name: { type: 'string' },
        email: { type: 'string', format: 'email' },
      },
    };
    expect(j.validate({ name: 'Alice', email: 'a@b.com' }, schema)).toEqual({
      valid: true,
      errors: [],
    });
    const invalid = j.validate({ name: 'Alice', email: 'nope' }, schema);
    expect(invalid.valid).toBe(false);
    expect(invalid.errors.length).toBeGreaterThan(0);

    const validate = j.compile(schema);
    expect(validate({ name: 'A', email: 'a@b.co' }).valid).toBe(true);
  });

  it('Diff & Patch', () => {
    const j = createJson();
    j.use(diffPlugin, patchPlugin);
    const before = { name: 'Alice', age: 30 };
    const after = { name: 'Alice', age: 31, email: 'a@b.com' };
    const diff = j.diff(before, after);
    expect(diff).toEqual([
      { op: 'replace', path: '/age', value: 31 },
      { op: 'add', path: '/email', value: 'a@b.com' },
    ]);
    expect(j.patch(before, diff)).toEqual(after);
  });

  it('Repair', () => {
    const j = createJson();
    j.use(repairPlugin);
    const broken = '{name: "test", items: [1, 2, 3,],}';
    const fixed = j.repair(broken);
    expect(fixed).toBe('{"name": "test", "items": [1, 2, 3]}');
    expect(JSON.parse(fixed)).toEqual({ name: 'test', items: [1, 2, 3] });
  });

  it('JSON5', () => {
    const j = createJson();
    j.use(json5Plugin);
    const json5 = `
{
  // Comments allowed
  name: 'Unquoted keys',
  items: [1, 2, 3,],  // Trailing comma
}
`;
    expect(j.parse5(json5)).toEqual({ name: 'Unquoted keys', items: [1, 2, 3] });
  });

  it('TypeScript inference', () => {
    const j = createJson();
    j.use(typePlugin);
    expect(j.infer({ name: 'Alice', age: 30 }, { name: 'Person' })).toBe(
      'interface Person {\n  name: string;\n  age: number;\n}'
    );
    expect(j.infer([{ id: 1, name: 'Alice' }], { name: 'Users', export: true })).toBe(
      'export type Users = { id: number; name: string }[];'
    );
    expect(j.infer([1, 2])).toBe('number[]');
    expect(j.infer({ id: 1, tags: ['a'], owner: { name: 'Alice' } }, { name: 'Item' })).toBe(
      'interface Item {\n  id: number;\n  tags: string[];\n  owner: { name: string };\n}'
    );
    expect(() => j.infer({ id: 1 }, { name: 'my-type' })).toThrow(TypeError);
  });

  it('Options tables', () => {
    expect(() => json.parse('[[1]]', { maxDepth: 1 })).toThrow(
      expect.objectContaining({ code: 'MAX_DEPTH_ERROR' })
    );
    expect(() => json.parse('[1]', { maxLength: 2 })).toThrow(
      expect.objectContaining({ code: 'MAX_LENGTH_ERROR' })
    );
    expect(
      json.parse('{"d":"x"}', { reviver: (k: string, v: unknown) => (k === 'd' ? 1 : v) })
    ).toEqual({ d: 1 });
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(json.stringify(circular, { circular: '[Circular]' })).toBe('{"self":"[Circular]"}');
    expect(json.stringify({ b: 1, a: 2 }, { sortKeys: true })).toBe('{"a":2,"b":1}');
    expect(
      json.stringify(
        { a: 1, p: 's' },
        { replacer: (k: string, v: unknown) => (k === 'p' ? undefined : v) }
      )
    ).toBe('{"a":1}');
  });
});

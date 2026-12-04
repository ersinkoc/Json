import { describe, it, expect, vi } from 'vitest';
import { Readable } from 'node:stream';
import { readFileSync } from 'node:fs';
import { createJson } from '../../src/kernel';
import { corePlugins, preset, parsePlugin, createPreset } from '../../src/plugins';
import { schemaPlugin } from '../../src/plugins/optional/schema.plugin';
import { repairPlugin } from '../../src/plugins/optional/repair.plugin';
import { json5Plugin } from '../../src/plugins/optional/json5.plugin';
import { typePlugin } from '../../src/plugins/optional/type.plugin';
import { streamPlugin } from '../../src/plugins/optional/stream.plugin';
import {
  CircularReferenceError,
  JsonParseError,
  MaxDepthError,
  PluginError,
} from '../../src/errors';
import { VERSION } from '../../src/version';
import type { JsonPlugin } from '../../src/types';

const json = createJson();
json.use(corePlugins, schemaPlugin, repairPlugin, json5Plugin, typePlugin, streamPlugin);

describe('schema', () => {
  it('minLength/maxLength count code points; multipleOf is exact for integers and decimal divisors', () => {
    expect(json.validate('😀', { maxLength: 1 }).valid).toBe(true);
    expect(json.validate('😀', { minLength: 2 }).valid).toBe(false);
    expect(json.validate(1e20, { multipleOf: 3 }).valid).toBe(false);
    expect(json.validate(2 ** 60 + 2 ** 10, { multipleOf: 3 }).valid).toBe(false);
    expect(json.validate(1e20, { multipleOf: 4 }).valid).toBe(true);
    expect(json.validate(0.07, { multipleOf: 0.01 }).valid).toBe(true);
    expect(json.validate(19.99, { multipleOf: 0.01 }).valid).toBe(true);
    expect(json.validate(0.125, { multipleOf: 0.25 }).valid).toBe(false);
  });

  it('values that are not JSON (undefined, functions, NaN, ...) never match a JSON Schema type', () => {
    const body = { type: 'object', required: ['id'] };
    for (const value of [undefined, () => 1, NaN, Symbol('s'), 10n]) {
      expect(json.validate(value, body).valid).toBe(false);
    }
    expect(json.validate(undefined, body).errors[0]?.message).toBe(
      'Expected type object, got undefined'
    );
    expect(json.validate(NaN, { type: 'number' }).valid).toBe(false);
    expect(json.validate({ id: 1 }, body).valid).toBe(true);
  });

  it('format date / date-time reject days that do not exist', () => {
    const date = (s: string) => json.validate(s, { type: 'string', format: 'date' }).valid;
    const dateTime = (s: string) => json.validate(s, { type: 'string', format: 'date-time' }).valid;
    expect(date('2024-02-29')).toBe(true);
    expect(date('2000-02-29')).toBe(true);
    expect(date('2023-02-29')).toBe(false);
    expect(date('1900-02-29')).toBe(false);
    expect(date('2024-02-30')).toBe(false);
    expect(date('2024-04-31')).toBe(false);
    expect(dateTime('2024-04-30T10:00:00Z')).toBe(true);
    expect(dateTime('2024-04-31T10:00:00Z')).toBe(false);
  });

  it('format ipv6 requires eight groups (or one "::") and accepts a trailing IPv4 address', () => {
    const ipv6 = (s: string) => json.validate(s, { type: 'string', format: 'ipv6' }).valid;
    for (const s of [
      '::',
      '::1',
      '1::',
      '2001:db8::1',
      '1:2:3:4:5:6:7:8',
      '::ffff:192.0.2.1',
      '1:2:3:4:5:6:1.2.3.4',
    ]) {
      expect([s, ipv6(s)]).toEqual([s, true]);
    }
    for (const s of [
      '1:',
      ':1',
      '1:2',
      '1:2:3',
      '1:2:3:4:5:6:7',
      '1:2:3:4:5:6:7:8:9',
      '1:2:3:4:5:6:7:8::',
      '2001::db8::1',
      '::ffff:256.0.0.1',
    ]) {
      expect([s, ipv6(s)]).toEqual([s, false]);
    }
  });

  it('resolves local $ref (definitions, $defs, recursive) instead of accepting everything', () => {
    const schema = {
      definitions: { n: { type: 'number' } },
      $defs: {
        node: {
          type: 'object',
          properties: { next: { $ref: '#/$defs/node' }, v: { $ref: '#/definitions/n' } },
        },
      },
      properties: { a: { $ref: '#/definitions/n' }, tree: { $ref: '#/$defs/node' } },
    };
    expect(json.validate({ a: 1 }, schema).valid).toBe(true);
    expect(json.validate({ a: 'x' }, schema).valid).toBe(false);
    expect(json.validate({ tree: { next: { next: { v: 1 } } } }, schema).valid).toBe(true);
    expect(json.validate({ tree: { next: { next: { v: 'bad' } } } }, schema).errors[0]?.path).toBe(
      '/tree/next/next/v'
    );
  });

  it('fails closed on unresolvable or looping $ref', () => {
    const r = json.validate(1, { $ref: 'https://example.com/schema.json' });
    expect(r.valid).toBe(false);
    expect(r.errors[0]?.keyword).toBe('$ref');
    expect(json.validate(1, { $ref: '#/nope' }).valid).toBe(false);
    expect(json.validate(1, { $ref: '#' }).valid).toBe(false);
  });

  it('compares enum/const/uniqueItems structurally', () => {
    expect(json.validate({ a: 1 }, { enum: [{ a: 1 }] }).valid).toBe(true);
    expect(json.validate([1, 2], { const: [1, 2] }).valid).toBe(true);
    expect(json.validate([1, 3], { const: [1, 2] }).valid).toBe(false);
    expect(
      json.validate(
        [
          { a: 1, b: 2 },
          { b: 2, a: 1 },
        ],
        { uniqueItems: true }
      ).valid
    ).toBe(false);
    expect(json.validate([{ a: 1 }, { a: 2 }], { uniqueItems: true }).valid).toBe(true);
  });

  it('multipleOf tolerates floating point representation', () => {
    expect(json.validate(0.3, { multipleOf: 0.1 }).valid).toBe(true);
    expect(json.validate(19.99, { multipleOf: 0.01 }).valid).toBe(true);
    expect(json.validate(0.35, { multipleOf: 0.1 }).valid).toBe(false);
    expect(json.validate(7, { multipleOf: 2 }).valid).toBe(false);
  });

  it('tuple items + additionalItems, boolean schemas, propertyNames, dependencies', () => {
    const tuple = { items: [{ type: 'string' }, { type: 'number' }] };
    expect(json.validate(['a', 1, 'extra'], tuple).valid).toBe(true);
    expect(json.validate(['a', 1, 'extra'], { ...tuple, additionalItems: false }).valid).toBe(
      false
    );
    expect(
      json.validate(['a', 1, 2], { ...tuple, additionalItems: { type: 'number' } }).valid
    ).toBe(true);
    expect(json.validate({ a: 1 }, { properties: { a: false as never } }).valid).toBe(false);
    expect(json.validate({ a: 1 }, { properties: { a: true as never } }).valid).toBe(true);
    expect(json.validate({ Bad: 1 }, { propertyNames: { pattern: '^[a-z]+$' } }).valid).toBe(false);
    expect(json.validate({ card: 1 }, { dependencies: { card: ['billing'] } }).valid).toBe(false);
    expect(
      json.validate({ card: 1, billing: 2 }, { dependencies: { card: ['billing'] } }).valid
    ).toBe(true);
    expect(
      json.validate({ card: 1 }, { dependencies: { card: { required: ['zip'] } } }).valid
    ).toBe(false);
  });

  it('validates the uri format', () => {
    expect(json.validate('https://example.com/a?b=1', { format: 'uri' }).valid).toBe(true);
    expect(json.validate('not a uri', { format: 'uri' }).valid).toBe(false);
  });

  it('escapes JSON Pointer error paths', () => {
    const r = json.validate({ 'a/b': 'x' }, { properties: { 'a/b': { type: 'number' } } });
    expect(r.errors[0]?.path).toBe('/a~1b');
  });
});

describe('repair', () => {
  it('does not touch commas, brackets or slashes inside strings', () => {
    expect(JSON.parse(json.repair('{"a": "x,}", "b": "[1,]",}'))).toEqual({ a: 'x,}', b: '[1,]' });
    expect(JSON.parse(json.repair("{url: 'http://a.com/*x*/', n: 1,}"))).toEqual({
      url: 'http://a.com/*x*/',
      n: 1,
    });
  });

  it('escapes double quotes inside single-quoted strings', () => {
    expect(JSON.parse(json.repair(`{'a': 'say "hi"', 'b': 'it\\'s'}`))).toEqual({
      a: 'say "hi"',
      b: "it's",
    });
  });

  it('runs in linear time on large inputs', () => {
    const input = '[' + Array(200_000).fill('true').join(',') + ',]';
    const start = performance.now();
    const out = json.repair(input);
    expect(performance.now() - start).toBeLessThan(2000);
    expect(JSON.parse(out)).toHaveLength(200_000);
  });

  it('README example produces valid JSON', () => {
    expect(JSON.parse(json.repair('{name: "test", items: [1, 2, 3,],}'))).toEqual({
      name: 'test',
      items: [1, 2, 3],
    });
  });
});

describe('json5', () => {
  it('parses signed specials and validates numbers/escapes', () => {
    expect(json.parse5('+Infinity')).toBe(Infinity);
    expect(json.parse5('-Infinity')).toBe(-Infinity);
    expect(json.parse5('+NaN')).toBeNaN();
    expect(json.parse5('[.5, 5., +1, -0x1F, 1e3, 0xff]')).toEqual([0.5, 5, 1, -31, 1000, 255]);
    for (const bad of [
      '+',
      '-',
      '1e',
      '0x',
      '1.2.3',
      '"\\u12"',
      '"\\xZZ"',
      '"a\nb"',
      '1 /* open',
      '[1,,2]',
    ]) {
      expect(() => json.parse5(bad), bad).toThrow(JsonParseError);
    }
  });

  it('bounds nesting depth', () => {
    expect(() => json.parse5('['.repeat(100_000))).toThrow(MaxDepthError);
    expect(() => json.parse5('[[[1]]]', { maxDepth: 2 })).toThrow(MaxDepthError);
    expect(json.parse5('[[[1]]]', { maxDepth: 3 })).toEqual([[[1]]]);
  });

  it('README example', () => {
    const text = `
{
  // Comments allowed
  name: 'Unquoted keys',
  items: [1, 2, 3,],  // Trailing comma
}
`;
    expect(json.parse5(text)).toEqual({ name: 'Unquoted keys', items: [1, 2, 3] });
  });
});

describe('type inference', () => {
  it('quotes non-identifier keys as valid TypeScript', () => {
    const out = json.infer({ "it's": 1, 'a"b': 2, ok: 3 }, { name: 'T' });
    expect(out).toBe(`interface T {\n  "it's": number;\n  "a\\"b": number;\n  ok: number;\n}`);
  });

  it('parenthesizes a union element type of an array', () => {
    expect(json.infer([1, 'a'])).toBe('(number | string)[]');
    expect(json.infer({ xs: [1, null] }, { name: 'X' })).toBe(
      'interface X {\n  xs: (number | null)[];\n}'
    );
    expect(json.infer([[1, 'a'], 2])).toBe('((number | string)[] | number)[]');
    expect(json.infer([1, 2])).toBe('number[]');
  });

  it('names an array or primitive root as a type alias instead of dropping the name', () => {
    const users = [
      { id: 1, name: 'a' },
      { id: 2, name: 'b' },
    ];
    expect(json.infer(users, { name: 'Users' })).toBe(
      'type Users = { id: number; name: string }[];'
    );
    // What the CLI's `infer --name Users` passes
    expect(json.infer(users, { name: 'Users', export: true })).toBe(
      'export type Users = { id: number; name: string }[];'
    );
    expect(json.infer([1, 'a'], { export: true })).toBe('export type Root = (number | string)[];');
    expect(json.infer('x', { name: 'Name' })).toBe('type Name = string;');
    // Without a name or export: the bare type, as before
    expect(json.infer(users)).toBe('{ id: number; name: string }[]');
  });

  it('rejects a name that is not a valid TypeScript type name', () => {
    const roots = [{ a: 1 }, [{ a: 1 }], 'x'];
    for (const name of ['my-type', '1abc', 'a b', 'class', 'let', 'await', 'string', 'undefined'])
      for (const data of roots) {
        expect(() => json.infer(data, { name, export: true }), name).toThrow(TypeError);
        expect(() => json.infer(data, { name }), name).toThrow(`Invalid type name "${name}"`);
      }
    expect(() => json.infer({}, { name: 1 as unknown as string })).toThrow(TypeError);
    // Valid names, including non-ASCII, `_`, `$` and contextual keywords
    for (const name of ['User', 'Café', '_x', '$y', 'type'])
      expect(json.infer({ a: 1 }, { name })).toBe(`interface ${name} {\n  a: number;\n}`);
    // An empty name means the default, for every root
    expect(json.infer({ a: 1 }, { name: '' })).toBe('interface Root {\n  a: number;\n}');
    expect(json.infer([1], { name: '', export: true })).toBe('export type Root = number[];');
    expect(json.infer([1], { name: '' })).toBe('number[]');
  });
});

describe('kernel', () => {
  it('unload removes the methods immediately', () => {
    const k = createJson();
    k.use(parsePlugin);
    expect(k.parse('1')).toBe(1);
    k.unload('parse');
    expect(k.has('parse')).toBe(false);
    // 1.1.1: the method is gone; calling it says which plugin to load
    expect(() => k.parse('1')).toThrow(PluginError);
    expect(() => k.parse('1')).toThrow('"parse" plugin, which is not loaded');
  });

  it('re-registering a method is visible immediately', () => {
    const k = createJson();
    k.register('m', () => 1);
    expect(k.m()).toBe(1);
    k.register('m', () => 2);
    expect(k.m()).toBe(2);
    k.unregister('m');
    expect(k.m).toBeUndefined();
  });

  it('accepts preset arrays with or without spreading', () => {
    const a = createJson();
    a.use(...preset.full);
    const b = createJson();
    b.use(preset.full);
    for (const k of [a, b]) {
      for (const m of [
        'query',
        'merge',
        'diff',
        'patch',
        'validate',
        'repair',
        'parse5',
        'infer',
        'freeze',
        'stream',
      ]) {
        expect(k.has(m), m).toBe(true);
      }
    }
    for (const name of [
      'minimal',
      'validation',
      'manipulation',
      'formats',
      'streaming',
      'processing',
    ] as const) {
      expect(Array.isArray(preset[name]), name).toBe(true);
    }
    const custom = createJson();
    custom.use(createPreset([parsePlugin]));
    expect(custom.parse('[1]')).toEqual([1]);
  });

  it('rejects invalid plugins with PluginError', () => {
    const k = createJson();
    expect(() => k.use({} as JsonPlugin)).toThrow(PluginError);
  });

  it('reports plugin reinstall failures instead of swallowing them', () => {
    const onError = vi.fn();
    const k = createJson({ onError });
    let calls = 0;
    const flaky: JsonPlugin = {
      name: 'flaky',
      version: '1.0.0',
      install(kernel) {
        if (calls++ > 0) throw new Error('boom');
        kernel.register('f', () => 1);
      },
    };
    k.use(parsePlugin, flaky);
    k.unload('parse');
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]![0]).toBeInstanceOf(PluginError);
  });
});

describe('stream', () => {
  it('stringify / stringifyLines use json.stringify semantics', async () => {
    const write = async (fn: (w: WritableStream<Uint8Array>) => Promise<void>) => {
      let out = '';
      await fn(
        new WritableStream<Uint8Array>({ write: (c) => void (out += new TextDecoder().decode(c)) })
      );
      return out;
    };
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    await expect(write((w) => json.stream.stringify(circular, w))).rejects.toBeInstanceOf(
      CircularReferenceError
    );
    expect(await write((w) => json.stream.stringify(undefined, w))).toBe('null');
    expect(await write((w) => json.stream.stringify({ n: 10n }, w))).toBe('{\n  "n": 10\n}');
    expect(await write((w) => json.stream.stringifyLines([1, undefined], w))).toBe('1\nnull\n');
  });

  async function collect(iter: AsyncIterable<unknown>): Promise<unknown[]> {
    const out: unknown[] = [];
    for await (const v of iter) out.push(v);
    return out;
  }

  it('parses values that span chunk boundaries', async () => {
    const chunks = ['{"a":', '1}{"b"', ':[1,', '2]}', ' [3', ']\n{"s":"}{\\""}'];
    expect(
      await collect(json.stream.parse(Readable.from(chunks.map((c) => Buffer.from(c)))))
    ).toEqual([{ a: 1 }, { b: [1, 2] }, [3], { s: '}{"' }]);
  });

  it('handles multi-byte characters split across chunks (web streams too)', async () => {
    const bytes = Buffer.from('{"e":"é😀"}\n{"x":1}\n');
    const web = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const b of bytes) controller.enqueue(new Uint8Array([b]));
        controller.close();
      },
    });
    expect(await collect(json.stream.parseLines(web))).toEqual([{ e: 'é😀' }, { x: 1 }]);
  });

  it('throws on invalid input by default, skips with skipInvalid', async () => {
    const lines = () => Readable.from(['{"a":1}\n{oops\n{"b":2}']);
    await expect(collect(json.stream.parseLines(lines()))).rejects.toThrow(/line 2/);
    expect(await collect(json.stream.parseLines(lines(), { skipInvalid: true }))).toEqual([
      { a: 1 },
      { b: 2 },
    ]);
    const values = () => Readable.from(['{"a":1}{"b":}{"c":3}']);
    await expect(collect(json.stream.parse(values()))).rejects.toThrow(JsonParseError);
    expect(await collect(json.stream.parse(values(), { skipInvalid: true }))).toEqual([
      { a: 1 },
      { c: 3 },
    ]);
    await expect(collect(json.stream.parse(Readable.from(['{"a":'])))).rejects.toThrow(
      /end of stream/
    );
  });

  it('stringify / stringifyLines write to Node and web streams', async () => {
    const { Writable } = await import('node:stream');
    const chunks: string[] = [];
    const node = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(String(chunk));
        cb();
      },
    });
    await json.stream.stringify({ a: [1] }, node);
    await json.stream.stringifyLines([{ a: 1 }, 2], node);
    expect(chunks.join('')).toBe('{\n  "a": [\n    1\n  ]\n}{"a":1}\n2\n');

    const received: Uint8Array[] = [];
    const web = () =>
      new WritableStream<Uint8Array>({
        write(c) {
          received.push(c);
        },
      });
    await json.stream.stringify([1, 2], web());
    await json.stream.stringifyLines([{ b: 2 }], web());
    expect(Buffer.concat(received).toString()).toBe('[\n  1,\n  2\n]{"b":2}\n');
  });

  it('propagates source stream errors instead of hanging or truncating silently', async () => {
    const source = new Readable({ read() {} });
    setTimeout(() => {
      source.push('{"a":1}\n');
      source.destroy(new Error('boom'));
    }, 5);
    await expect(collect(json.stream.parseLines(source))).rejects.toThrow('boom');
  });
});

describe('version', () => {
  it('VERSION matches package.json', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    expect(VERSION).toBe(pkg.version);
  });
});

describe('async plugin hooks and event handlers that reject', () => {
  it('report through onError / console.error instead of an unhandled rejection', async () => {
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    const unhandled: unknown[] = [];
    const probe = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', probe);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const onError = vi.fn();
      const json = createJson({ onError });
      await json.init();
      json.use({
        name: 'failing',
        version: '1.0.0',
        install() {},
        onInit: () => Promise.reject(new Error('init failed')),
        onDestroy: () => Promise.reject(new Error('destroy failed')),
      } satisfies JsonPlugin);
      await tick();
      json.unload('failing');
      const handlerError = new Error('handler failed');
      json.on('custom', () => Promise.reject(handlerError));
      json.emit('custom');
      await tick();
      await tick();
      expect(unhandled).toEqual([]);
      expect(onError.mock.calls.map(([e]) => (e as Error).message)).toEqual([
        'Plugin "failing" onInit failed: init failed',
        'Plugin "failing" onDestroy failed: destroy failed',
      ]);
      expect(errSpy).toHaveBeenCalledWith(
        '[@oxog/json] Error in event handler for "custom":',
        handlerError
      );
    } finally {
      errSpy.mockRestore();
      process.off('unhandledRejection', probe);
    }
  });
});

describe('errors from plugin hooks and onError', () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

  it('are logged instead of dropped or left unhandled', async () => {
    const unhandled: unknown[] = [];
    const probe = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', probe);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const failing: JsonPlugin = {
        name: 'failing',
        version: '1.0.0',
        install() {},
        onInit: () => Promise.reject(new Error('init failed')),
      };
      const silent = createJson();
      await silent.init();
      silent.use(failing);
      const throwing = createJson({
        onError: () => {
          throw new Error('handler failed');
        },
      });
      await throwing.init();
      throwing.use(failing);
      await tick();

      expect(unhandled).toEqual([]);
      expect(errSpy).toHaveBeenCalledWith('[@oxog/json]', expect.any(PluginError));
      expect(errSpy).toHaveBeenCalledWith(
        '[@oxog/json] Error in onError handler:',
        expect.objectContaining({ message: 'handler failed' })
      );
    } finally {
      process.off('unhandledRejection', probe);
      errSpy.mockRestore();
    }
  });

  it('unload() removes a plugin whose onDestroy throws, then rethrows', () => {
    const j = createJson();
    j.use({
      name: 'p',
      version: '1.0.0',
      install(kernel) {
        kernel.register('hello', () => 'hi', 'p');
      },
      onDestroy: () => {
        throw new Error('destroy failed');
      },
    } satisfies JsonPlugin);

    expect(() => j.unload('p')).toThrow('destroy failed');
    expect(j.listPlugins()).toEqual([]);
    expect(j.has('hello')).toBe(false);
  });
});

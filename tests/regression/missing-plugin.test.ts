/**
 * Regression (1.1.1): the `JsonInstance` type promises every bundled plugin's
 * methods, but before 1.1.1 using one whose plugin was not loaded failed with
 * "j.parse is not a function" / "json.diff is not a function" (or, for
 * `get`/`has`, silently returned undefined/false). They now throw a
 * `PluginError` that names the plugin to load.
 */
import { describe, it, expect } from 'vitest';
import json, { createJson, PluginError } from '../../src/index';
import * as plugins from '../../src/plugins';
import type { JsonMethods, JsonPlugin } from '../../src/types';

// Every method typed on JsonInstance (compile error if JsonMethods gains one that is not listed).
const typedMethods = [
  'parse',
  'safeParse',
  'stringify',
  'set',
  'remove',
  'paths',
  'query',
  'merge',
  'flatten',
  'unflatten',
  'pick',
  'omit',
  'sortKeys',
  'mapValues',
  'filterValues',
  'diff',
  'patch',
  'validatePatch',
  'reversePatch',
  'validate',
  'compile',
  'is',
  'repair',
  'parse5',
  'stringify5',
  'infer',
  'stream',
  'freeze',
  'immutableSet',
  'immutableRemove',
  'clone',
  'isFrozen',
] as const satisfies readonly (keyof JsonMethods)[];
type Unlisted = Exclude<keyof JsonMethods, (typeof typedMethods)[number]>;
const allListed: [Unlisted] extends [never] ? true : Unlisted = true;

const bundled: Array<[exportName: string, plugin: JsonPlugin]> = Object.entries(plugins).filter(
  (entry): entry is [string, JsonPlugin] =>
    /Plugin$/.test(entry[0]) && !entry[0].startsWith('create')
);

function thrown(fn: () => unknown): PluginError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(PluginError);
    return e as PluginError;
  }
  throw new Error('expected a PluginError');
}

describe('using a plugin method before loading its plugin', () => {
  it('createJson() without plugins: parse() names the parse plugin', () => {
    const j = createJson();
    const error = thrown(() => j.parse('1'));
    expect(error.code).toBe('PLUGIN_ERROR');
    expect(error.context).toMatchObject({ pluginName: 'parse', method: 'parse' });
    expect(error.message).toContain('parse() is provided by the "parse" plugin');
    expect(error.message).toContain('.use(parsePlugin) or .use(corePlugins)');
  });

  it('default json export: diff() and patch() name the plugins to load', () => {
    expect(thrown(() => json.diff({ a: 1 }, { a: 2 })).message).toContain(
      "Load it first with .use(diffPlugin) (import { diffPlugin } from '@oxog/json/plugins')"
    );
    expect(thrown(() => json.patch({}, [])).message).toContain('.use(diffPlugin, patchPlugin)');
    expect(thrown(() => json.call('diff', {}, {})).message).toMatch(
      /^Method "diff" not found: diff\(\) is provided/
    );
    // core methods keep working
    expect(json.parse('[1]')).toEqual([1]);
    expect(json.get({ a: { b: 1 } }, 'a.b')).toBe(1);
  });

  it('stream methods name the stream plugin', () => {
    const j = createJson();
    expect(thrown(() => j.stream.parse(null as never)).message).toContain(
      'stream.parse() is provided by the "stream" plugin'
    );
    expect(thrown(() => j.stream.stringifyLines([], null as never)).context).toMatchObject({
      pluginName: 'stream',
    });
  });

  it('get(obj, path) / has(obj, path) without the query plugin throw instead of returning undefined/false', () => {
    const j = createJson();
    expect(thrown(() => j.get({ a: 1 }, 'a')).context).toMatchObject({
      pluginName: 'query',
      method: 'get',
    });
    expect(thrown(() => j.has({ a: 1 }, 'a')).context).toMatchObject({
      pluginName: 'query',
      method: 'has',
    });
    // the kernel lookups by name are unchanged
    expect(j.get('parse')).toBeUndefined();
    expect(j.has('parse')).toBe(false);
  });

  it('maps every method a bundled plugin registers to that plugin', () => {
    expect(allListed).toBe(true);
    const covered = new Set<string>();
    for (const [exportName, plugin] of bundled) {
      const loaded = createJson();
      if (plugin.dependencies?.includes('diff')) loaded.use(plugins.diffPlugin);
      const before = new Set<string>((loaded.methods as Map<string, unknown>).keys());
      loaded.use(plugin);
      const registered = [...(loaded.methods as Map<string, unknown>).keys()].filter(
        (name) => !before.has(name)
      );
      expect(registered.length).toBeGreaterThan(0);
      for (const name of registered) {
        covered.add(name);
        if (name === 'get' || name === 'has') continue; // kernel methods too; covered above
        const fresh = createJson();
        const call = () =>
          name === 'stream' ? fresh.stream.parse(null as never) : (fresh[name] as () => unknown)();
        const error = thrown(call);
        expect(error.context).toMatchObject({ pluginName: plugin.name });
        expect(error.message).toContain(exportName);
      }
    }
    expect([...covered].sort()).toEqual([...typedMethods, 'get', 'has'].sort());
  });

  it('registered methods win, and unloading brings the error back', () => {
    const j = createJson();
    j.use(plugins.corePlugins);
    expect(j.parse('{"a":1}')).toEqual({ a: 1 });
    j.unload('parse');
    expect(thrown(() => j.parse('1')).context).toMatchObject({ pluginName: 'parse' });
    expect('parse' in j).toBe(false);
    expect('stringify' in j).toBe(true);
    expect('diff' in j).toBe(false);
    j.use(plugins.diffPlugin);
    expect('diff' in j).toBe(true);
    expect((j as Record<string, unknown>).notAMethod).toBeUndefined();
  });
});

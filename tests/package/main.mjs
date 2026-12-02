// Runs against the installed package (scripts/check-package.mjs).
import assert from 'node:assert/strict';
import json, {
  createJson,
  JsonError,
  JsonParseError,
  JsonPatchError,
  JsonKernelImpl,
  VERSION,
} from '@oxog/json';
import * as plugins from '@oxog/json/plugins';

// Core behaviour
assert.deepEqual(json.parse('{"a":[1,2]}'), { a: [1, 2] });
assert.equal(json.stringify({ b: 1, a: 2 }, { sortKeys: true }), '{"a":2,"b":1}');
assert.equal(json.get({ users: [{ email: 'x' }] }, 'users[0].email'), 'x');
assert.equal(
  VERSION,
  JSON.parse(
    await (
      await import('node:fs/promises')
    ).readFile(new URL('./node_modules/@oxog/json/package.json', import.meta.url), 'utf8')
  ).version
);

// README: presets from the /plugins entry work spread and unspread
const k = createJson();
k.use(...plugins.corePlugins, ...plugins.preset.full);
const k2 = createJson();
k2.use(plugins.preset.manipulation);
assert.deepEqual(k.query({ a: [{ b: 1 }, { b: 2 }] }, '$.a[?(@.b >= 2)].b'), [2]);
assert.deepEqual(k2.patch({ a: 1 }, k2.diff({ a: 1 }, { a: 2, c: [3] })), { a: 2, c: [3] });

// Cross-entry identity: plugins and the main entry share one copy of the
// kernel and the error classes (shared chunk, not two bundles).
assert.ok(k instanceof JsonKernelImpl);
assert.throws(
  () => k.parse('{bad'),
  (e) => e instanceof JsonParseError && e instanceof JsonError
);
assert.throws(
  () => k.patch({}, [{ op: 'remove', path: '/x' }]),
  (e) => e instanceof JsonPatchError
);
assert.equal(plugins.parsePlugin, plugins.corePlugins[0]);

// Prototype pollution guard
k.unflatten({ '__proto__.polluted': 1, 'constructor.prototype.polluted': 1 });
assert.equal({}.polluted, undefined);

console.log('ESM smoke ok');

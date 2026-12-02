// Runs against the installed package (scripts/check-package.mjs).
const assert = require('node:assert/strict');
const { json, createJson, JsonError, JsonSchemaError, JsonKernelImpl } = require('@oxog/json');
const plugins = require('@oxog/json/plugins');

assert.deepEqual(json.parse('[1,{"a":true}]'), [1, { a: true }]);
const k = createJson();
k.use(plugins.corePlugins, plugins.preset.full);
assert.ok(k instanceof JsonKernelImpl);
assert.throws(
  () => k.parse('[1,]'),
  (e) => e instanceof JsonError
);
assert.equal(typeof JsonSchemaError, 'function');
assert.equal(
  k.validate(
    { a: 'x' },
    { definitions: { n: { type: 'number' } }, properties: { a: { $ref: '#/definitions/n' } } }
  ).valid,
  false
);
assert.equal(k.repair("{a: 'b', c: [1,],}"), '{"a": "b", "c": [1]}');
console.log('CJS smoke ok');

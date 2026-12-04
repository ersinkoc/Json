# @oxog/json

Zero-dependency JSON Swiss Army Knife for TypeScript.

## Install

```bash
npm install @oxog/json
```

## Quick Start

```typescript
import { json } from '@oxog/json';

// Parse JSON
const data = json.parse('{"name": "Alice", "age": 30}');

// Safe parse (no throw)
const result = json.safeParse('{"valid": true}');
if (result.ok) {
  console.log(result.value);
}

// Deep property access
json.get(data, 'name');           // 'Alice'
json.get(data, 'users[0].email'); // Deep access

// Immutable updates
const updated = json.set(data, 'age', 31);

// Stringify with options
json.stringify(data, { indent: 2 });
```

## Core API

```typescript
// Always available, no plugins needed
json.parse(text, options?)
json.safeParse(text)
json.stringify(value, options?)
json.get(obj, path, fallback?)
json.set(obj, path, value)
json.has(obj, path)
json.remove(obj, path)
json.paths(obj)
```

## Plugins

```typescript
import {
  pathPlugin,       // JSONPath queries
  transformPlugin,  // merge, flatten, pick, omit
  schemaPlugin,     // JSON Schema validation
  diffPlugin,       // JSON diff
  patchPlugin,      // JSON patch
  repairPlugin,     // Fix broken JSON
  json5Plugin,      // JSON5 support
  typePlugin,       // TypeScript inference
  streamPlugin,     // Streaming JSON
  immutablePlugin,  // Immutable operations
  preset            // Pre-configured plugin sets
} from '@oxog/json/plugins';

// Load plugins
json.use(pathPlugin, transformPlugin);

// Or use presets (arrays of plugins; spreading is optional)
json.use(...preset.full);        // All plugins
json.use(...preset.minimal);     // transform + repair
json.use(...preset.validation);   // schema + type
json.use(...preset.manipulation); // path + transform + diff + patch
json.use(...preset.formats);      // json5 + repair
json.use(...preset.streaming);    // stream + immutable
json.use(...preset.processing);   // transform + diff + patch + stream
```

`@oxog/json` and `@oxog/json/plugins` share one copy of the kernel and the
error classes, so `instanceof JsonError` works for errors thrown by plugins.

The default `json` export comes with the core plugins (parse, stringify, query)
loaded. Instances from `createJson()` start with none:

```typescript
import { createJson } from '@oxog/json';
import { corePlugins, diffPlugin } from '@oxog/json/plugins';

const j = createJson({ parse: { maxDepth: 50 } });
j.use(corePlugins, diffPlugin);
```

The TypeScript types list every bundled plugin's methods, whether or not the
plugin is loaded. Calling one before its plugin is loaded throws a
`PluginError` (code `PLUGIN_ERROR`) that names the plugin to load, e.g.
`diff() is provided by the "diff" plugin, which is not loaded on this instance.
Load it first with .use(diffPlugin) ...`. Use `'diff' in j` to check whether a
method is available.

Errors from your plugins' hooks that nobody awaits (an `async` `onInit` of a
plugin loaded after `init()`, `onDestroy`, a failed reinstall during
`unload()`) go to the `onError` option of `createJson()`, else to the `'error'`
event, else to `console.error`. A synchronous `onDestroy` error is rethrown by
`unload()` after the plugin has been removed; errors thrown by event handlers
are logged with `console.error`.

### JSONPath

```typescript
json.use(pathPlugin);

const data = {
  store: {
    books: [
      { title: 'Book A', price: 10 },
      { title: 'Book B', price: 25 }
    ]
  }
};

json.query(data, '$.store.books[*].title'); // ['Book A', 'Book B']
json.query(data, '$.store.books[?(@.price < 15)]');
```

Supported syntax: `$`, `.name`, `['name']`, `.*`/`[*]`, `..` (descendants),
`[0]`, `[-1]`, `[start:end:step]`, unions (`[0,2]`, `['a','b']`) and filters
`[?(@.a.b op value)]` with `==`, `!=`, `<`, `<=`, `>`, `>=` (strict comparison)
or `[?(@.a)]` (existence). Only own properties are matched. Anything else
throws a `JsonPathError` instead of silently returning a wrong result.

### Transform

```typescript
json.use(transformPlugin);

json.merge({ a: 1 }, { b: 2 });              // { a: 1, b: 2 }
json.flatten({ a: { b: { c: 1 } } });        // { 'a.b.c': 1 }
json.pick({ a: 1, b: 2, c: 3 }, ['a', 'b']); // { a: 1, b: 2 }
json.omit({ a: 1, b: 2 }, ['b']);            // { a: 1 }
```

### Schema

```typescript
json.use(schemaPlugin);

const schema = {
  type: 'object',
  required: ['name', 'email'],
  properties: {
    name: { type: 'string' },
    email: { type: 'string', format: 'email' }
  }
};

const result = json.validate({ name: 'Alice', email: 'a@b.com' }, schema);
// { valid: true, errors: [] } or { valid: false, errors: [...] }

const validate = json.compile(schema);
validate(data); // Fast repeated validation
```

Supports the common draft-04…07 keywords, including local `$ref`
(`#`, `#/definitions/…`, `#/$defs/…`). Remote/`$id`-relative references are not
fetched: they produce a `$ref` validation error rather than passing silently.

### Diff & Patch

```typescript
json.use(diffPlugin, patchPlugin);

const before = { name: 'Alice', age: 30 };
const after = { name: 'Alice', age: 31, email: 'a@b.com' };

const diff = json.diff(before, after);
// [
//   { op: 'replace', path: '/age', value: 31 },
//   { op: 'add', path: '/email', value: 'a@b.com' }
// ]

const patched = json.patch(before, diff); // deep-equals `after`
```

`patch` implements RFC 6902 on top of RFC 6901 pointers (`""` is the whole
document, `~0`/`~1` escapes, `-` appends to arrays). It is atomic and never
mutates its input: an invalid operation (missing target, failed `test`,
moving a value into its own child, bad array index, …) throws a
`JsonPatchError` and nothing is applied. `json.reversePatch(ops, original)`
returns the inverse patch.

### Repair

```typescript
json.use(repairPlugin);

const broken = '{name: "test", items: [1, 2, 3,],}';
const fixed = json.repair(broken);
// '{"name": "test", "items": [1, 2, 3]}'  (original whitespace is kept)
```

### JSON5

```typescript
json.use(json5Plugin);

const json5 = `
{
  // Comments allowed
  name: 'Unquoted keys',
  items: [1, 2, 3,],  // Trailing comma
}
`;

const parsed = json.parse5(json5);
// { name: 'Unquoted keys', items: [1, 2, 3] }
json.parse5(text, { maxDepth: 100 }); // nesting limit (default 512)
```

### TypeScript Inference

```typescript
json.use(typePlugin);

const result = json.infer({ name: 'Alice', age: 30 }, { name: 'Person' });
// 'interface Person {\n  name: string;\n  age: number;\n}'

// An array (or primitive) root has no interface form: with a name or
// `export: true` it becomes a named type alias, otherwise a bare type.
json.infer([{ id: 1, name: 'Alice' }], { name: 'Users', export: true });
// 'export type Users = { id: number; name: string }[];'
json.infer([1, 2]);
// 'number[]'

// Nested objects are written inline; `name` must be a valid TypeScript type
// name (`my-type` or `class` throws a TypeError).
json.infer({ id: 1, tags: ['a'], owner: { name: 'Alice' } }, { name: 'Item' });
// 'interface Item {\n  id: number;\n  tags: string[];\n  owner: { name: string };\n}'
```

### Streaming

```typescript
json.use(streamPlugin);

for await (const record of json.stream.parseLines(fs.createReadStream('data.jsonl'))) {
  // ...
}
// Invalid lines throw a JsonParseError (with the line number) and source
// stream errors are re-thrown; pass { skipInvalid: true } to skip bad input.
```

## CLI

```bash
# Format JSON
npx @oxog/json format data.json

# Get value by path
npx @oxog/json get data.json "users[0].name"

# Diff two files
npx @oxog/json diff before.json after.json

# Validate against schema
npx @oxog/json validate data.json --schema schema.json

# Repair broken JSON
npx @oxog/json repair broken.json -o fixed.json

# Generate TypeScript types
npx @oxog/json infer data.json --name UserType
```

## Options

### ParseOptions

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `reviver` | `(key, value) => value` | - | Same semantics as the `JSON.parse` reviver |
| `maxDepth` | `number` | `512` | Maximum nesting depth |
| `maxLength` | `number` | `10MB` | Maximum input length |

### StringifyOptions

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `indent` | `number \| string` | - | Indentation |
| `replacer` | `(key, value) => value` | - | Transform values |
| `circular` | `string \| false` | `false` | Placeholder for circular refs (`false` throws `CircularReferenceError`) |
| `sortKeys` | `boolean` | `false` | Sort object keys |

Output matches `JSON.stringify` (honours `toJSON`, omits function/symbol/undefined
members, escapes lone surrogates) with two extensions: `BigInt` is written as a
number, and `Map`/`Set` are written as arrays. Shared (non-circular) references
are fine; only real cycles are reported.

## Error Codes

| Code | Description |
|------|-------------|
| `JSON_PARSE_ERROR` | Invalid JSON |
| `JSON_PATH_ERROR` | Invalid path |
| `JSON_SCHEMA_ERROR` | Validation failed |
| `JSON_PATCH_ERROR` | Invalid patch |
| `PLUGIN_ERROR` | Invalid plugin, missing plugin dependency, install failure, or a plugin method used before its plugin is loaded |
| `MAX_DEPTH_ERROR` | Depth exceeded |
| `MAX_LENGTH_ERROR` | Length exceeded (`MaxLengthError`, a `JsonParseError`) |
| `CIRCULAR_REFERENCE_ERROR` | Circular reference in `stringify` |

## Links

- **npm**: https://npmjs.com/package/@oxog/json
- **GitHub**: https://github.com/ersinkoc/Json
- **Website**: https://json.oxog.dev

## License

MIT © Ersin KOÇ

# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed
- Errors reported in the background (a rejecting `async` `onInit` of a plugin loaded after `init()`, a rejecting `onDestroy`, a failed plugin reinstall during `unload()`) were silently dropped when there was no `onError` option and no `'error'` listener; they are now logged with `console.error`. An `onError` option that threw or rejected caused an unhandled rejection (or made `unload()` throw halfway through reinstalling the other plugins); its errors are now logged instead.
- `unload()`: a plugin whose `onDestroy` threw synchronously stayed loaded with its methods registered. It is now removed and the remaining plugins are reinstalled before the error is rethrown.
- Event handler errors are logged with a `[@oxog/json]` prefix.

## [1.3.4] - 2026-12-04

### Fixed
- `infer` (and `oxog-json infer`) dropped a `"__proto__"` key of the data: `{"__proto__":{"a":1},"b":2}` produced a type with only `b`. The key is now kept like any other (`__proto__: { a: number };`), as `parse`, `clone` and `merge` already do.
- CLI: command names that are `Object.prototype` members were looked up as commands: `oxog-json help constructor` crashed with `TypeError: mainCmd.examples is not iterable`, and `oxog-json toString` failed with `command.handler is not a function` instead of `Unknown command: toString`. They are now unknown commands.
- An `async` plugin `onInit` (for a plugin added with `use()` after `init()`), an `async` `onDestroy` (on `unload()`) and an `async` handler registered with `json.on()` that rejected escaped as an unhandled promise rejection, which terminates Node.js by default. Hook failures now reach `config.onError` (or the `error` event) as a `PluginError` (`Plugin "name" onInit failed: ...`), and handler rejections are logged with `console.error` like handlers that throw.
- `infer` dropped the type name when the JSON root is an array or a primitive: `oxog-json infer users.json --name Users` (and `json.infer(data, { name: 'Users' })`) printed only `{ id: number; name: string }[]`, so no `Users` type existed and a file written with `-o types.ts` did not compile. A named or exported array/primitive root is now a type alias, `export type Users = { id: number; name: string }[];`; object roots and calls without `name`/`export` are unchanged.
- `infer` pasted any `name` into the declaration, so `oxog-json infer --name my-type` (or `1abc`, `class`, `string`, ...) printed TypeScript that does not compile and still exited 0; the same applied to `json.infer()` and the MCP server's `json_infer_type`. A name that is not a valid TypeScript type name now throws a `TypeError` (the CLI prints the error and exits 1). An empty name still means the default, now also for object roots, which printed `interface  {`.
- Docs: `InferOptions.union` is marked deprecated; it never had an effect. The `infer` examples now show nested objects inline on one line, as `infer` writes them.

## [1.3.3] - 2026-12-04

### Fixed
- `infer` wrote an array whose items have different types as `number | string[]`, which TypeScript reads as `number | (string[])`; union item types are now parenthesized: `(number | string)[]`.
- CLI: files and stdin that start with a UTF-8 byte order mark (as many Windows editors and PowerShell write them) failed with `Unexpected character '\uFEFF'`; a leading byte order mark is now ignored for every input file (`format`, `diff`, `patch`, `validate --schema`, `merge`, ...).

## [1.3.2] - 2026-12-03

### Security
- The schema plugin's `format: 'email'` check took quadratic time on a long value whose domain is made of many dots and fails at the end, so validating untrusted input could block the event loop for seconds. The check now runs in linear time and accepts exactly the same values.
- `parse5` took quadratic time to reject a long malformed number (a run of digits followed by an incomplete exponent), so parsing untrusted JSON5 could block the event loop for seconds. Numbers are now checked in linear time; the accepted number syntax is unchanged.

### Fixed
- `parse5` accepts the unquoted keys JSON5 allows (ECMAScript 5.1 identifier names): non-ASCII letters such as `{ café: 1 }` and `\uXXXX` escapes such as `{ \u0061b: 1 }` threw a `JsonParseError`.
- `stringify5` calls `toJSON()` like `stringify` does, so a `Date` is written as its ISO string instead of `{}`, and writes a `BigInt` as a number (as `stringify` does) instead of `null`.
- `stringify5` leaves out `undefined`, function and symbol members (writing them as `null` only in arrays) like `JSON.stringify`, instead of writing `null`; throws `CircularReferenceError` for a cycle instead of overflowing the stack; no longer writes `\0` before a digit (a legacy octal escape the JSON5 grammar forbids, now `\x00`); and honours its `ascii` (escape non-ASCII characters) and `space` (alias of `indent`) options, which were ignored.

## [1.3.1] - 2026-12-02

## [1.3.0] - 2026-12-02

### Fixed

- **`query(obj, '$..x')` never finished on circular input** (it ran until "Invalid array
  length"). A reference back to an object or array on the current path is no longer
  followed; shared, non-circular references are still visited each time.
- **`minLength` / `maxLength` counted UTF-16 code units**, so `'😀'` failed
  `maxLength: 1`. They now count Unicode code points, as JSON Schema defines string length.
- **`multipleOf` accepted large numbers that are not multiples** (`1e20` passed
  `multipleOf: 3`) because it compared the quotient with a fixed tolerance. Integer
  divisors are now checked exactly, and decimal divisors such as `0.01` are checked
  on numbers scaled to integers, so `0.07` and `19.99` still pass `multipleOf: 0.01`.
- **`unflatten(flatten(x))` lost arrays and empty containers.** `flatten` writes arrays as
  `items[0]`, which `unflatten` did not read (it created a key `"items[0]"`), and empty
  objects and arrays disappeared. `unflatten` now reads `[n]` as array indices, and
  `flatten` keeps empty objects and arrays as values. Dotted keys unflatten to objects as
  before (`a.0` still gives `{ a: { "0": … } }`).
- **`stream.stringify` / `stream.stringifyLines` used the native `JSON.stringify`**, unlike
  `json.stringify`: circular input threw a `TypeError` instead of `CircularReferenceError`,
  BigInt threw, and `undefined` wrote nothing (`stringify`) or the text `undefined`
  (`stringifyLines`). They now use `json.stringify`'s semantics (`undefined` → `null`).

## [1.2.1] - 2026-12-02

### Fixed

- **`validate` accepted non-JSON values as `type: "object"`.** `undefined`, functions,
  `NaN`, symbols and bigints were reported as objects, so e.g. a missing request body
  passed `{ type: "object", required: ["id"] }`. They now match no JSON Schema type
  (`Expected type object, got undefined`).
- **`format: "date"` / `"date-time"` accepted days that do not exist** such as
  `2023-02-29` or `2024-04-31` (`Date.parse` rolls them over). The day is now checked
  against the month and leap years.
- **`format: "ipv6"` accepted incomplete addresses** such as `1:2:3` or `1:` and rejected
  valid ones with a trailing IPv4 part such as `::ffff:192.0.2.1`. It now follows the
  RFC 4291 text forms (eight groups, or fewer with a single `::`).

## [1.2.0] - 2026-12-02

### Changed

- `package.json` gains `typesVersions`, so TypeScript's legacy `node10` module
  resolution finds the types of `@oxog/json/plugins`.

### Internal

- Tooling: adopted oxog-standard (ESLint 10 with typescript-eslint
  recommended-type-checked, TypeScript 5.9 with the shared strict base config, managed CI
  and Trusted Publishing release workflows, packed-archive checks with publint and Are The
  Types Wrong). Lint fixes in `src` are type-only, except that promises from plugin
  `onInit`/`onDestroy` hooks and the CLI's `main()` are now explicitly ignored with `void`
  (same behaviour as before).

## [1.1.3] - 2026-12-01

### Fixed

- **`parse5` rejected a line continuation followed by CRLF.** JSON5 allows a backslash
  followed by a line terminator inside a string to continue it on the next line. With
  Windows line endings (a backslash + CRLF) `parse5` threw "Unescaped line terminator in
  string"; the CRLF is now treated as one terminator, like LF, CR, U+2028 and U+2029.

## [1.1.2] - 2026-12-01

### Fixed

- **`get(name)` / `has(name)` with the query plugin loaded.** `JsonInstance` types
  these as the kernel's method lookup, but the query plugin's `get(obj, path)` /
  `has(obj, path)` shadowed them, so on the default `json` export
  `json.has('anything')` returned `true` and `json.get('parse')` returned the string
  `'parse'`. A call with a single string argument is the method lookup again
  (`json.has('nope')` → `false`, `json.get('parse')` → the parse function);
  `get(obj, path, fallback?)` / `has(obj, path)` are unchanged.

## [1.1.1] - 2026-12-01

### Fixed

- **Plugin methods used before their plugin is loaded now say which plugin to load.**
  The `JsonInstance` type lists every bundled plugin's methods, so
  `createJson().parse('1')` or `json.diff(a, b)` (without `diffPlugin`) type-checked
  but failed at runtime with `TypeError: j.parse is not a function`. They now throw a
  `PluginError` (code `PLUGIN_ERROR`, `context: { pluginName, method }`) such as
  `diff() is provided by the "diff" plugin, which is not loaded on this instance.
  Load it first with .use(diffPlugin) (import { diffPlugin } from '@oxog/json/plugins').`
  The same applies to `json.stream.*`, to `json.call('diff', ...)` (message still starts
  with `Method "diff" not found`), and to `get(obj, path)` / `has(obj, path)` on an
  instance without the query plugin, which silently returned `undefined` / `false`.
  The types are unchanged: narrowing them per loaded plugin is not possible with the
  imperative `json.use(plugin)` API without breaking existing code.

### Behavior changes you may notice

- On an instance where a bundled plugin is not loaded, its method names (e.g.
  `j.diff`) are now functions that throw, so `typeof j.diff` is `'function'`. Use
  `'diff' in j` (unchanged: `false` until the plugin is loaded) to check whether a
  method is available. Unknown property names are still `undefined`.

## [1.1.0] - 2026-11-30

### Security

- **Prototype pollution fixed.** `json.patch({}, [{ op: 'replace', path: '/__proto__/polluted', value: true }])`
  wrote to `Object.prototype` (and `remove /__proto__/toString` deleted
  `Object.prototype.toString`); `json.unflatten({ 'constructor.prototype.x': 1 })` and
  `{ '__proto__.x': 1 }` polluted `Object.prototype`. `parse`, `parse5`, `merge`, `set`,
  `immutableSet`, `pick`, `deepClone` and friends replaced the *result's* prototype when
  given a `"__proto__"` key. All of them now treat `__proto__`, `constructor` and
  `prototype` as ordinary own data, exactly like `JSON.parse`.
- `get`, `has`, JSONPath, `diff`, `patch` and the schema `required`/`properties`
  keywords no longer read inherited members (`json.has({}, 'constructor')` was `true`).
- Schemas using `$ref` were silently accepted for **any** data. Local references
  (`#`, `#/definitions/…`, `#/$defs/…`, recursive) are now resolved; unresolvable or
  remote references produce a `$ref` validation error instead of passing.

### Fixed

- `@oxog/json/plugins`: `preset.full`/`minimal`/`validation` were single plugin objects
  (so the README's `json.use(...preset.full)` threw) and `preset.manipulation`,
  `formats`, `streaming` were `undefined`. Presets are now arrays and `json.use()`
  accepts them spread or not.
- The two entry points bundled separate copies of the kernel and error classes, so
  errors thrown by plugins failed `instanceof JsonError` checks against the main entry.
  The build now shares one chunk.
- JSON Patch is now RFC 6902/6901 compliant and atomic: `test` compares structurally
  (it used `!==`, so objects/arrays never matched) and throws `JsonPatchError`;
  `add` to a missing parent no longer replaces the whole document; moving a value into
  its own child, removing a missing path, a non-numeric or out-of-range array index,
  and `replace` of a missing member now throw instead of silently dropping data or
  removing `arr[0]`; `copy`/`move` into arrays insert; `""` is the whole document.
  `reversePatch` now replays the patch, so the inverse is correct for sequences,
  `-` indexes and overwritten members.
- `diff` emitted inherited properties (e.g. a removed `toString` key became a
  `replace` with a function) and `"/"` instead of `""` for the root.
- `parse` accepted raw control characters inside strings, set the prototype for
  `"__proto__"` keys, and ignored `JSON.parse` reviver semantics (`this` = holder,
  returning `undefined` deletes). Input over `maxLength` now throws `MaxLengthError`
  (code `MAX_LENGTH_ERROR`, as documented; still an instance of `JsonParseError`).
- `stringify` threw `CircularReferenceError` for shared, non-circular references,
  ignored `toJSON`, wrote `null` for function/symbol members instead of omitting them,
  and emitted lone surrogates unescaped. Output now matches `JSON.stringify`.
- `set` turned existing objects into arrays for numeric-looking keys
  (`set({ ids: { 1: 'x' } }, 'ids.2', 'y')` lost `ids[1]`); `remove` of a missing
  nested path added an `undefined` key; `paths()` produced paths `get()` could not
  resolve for keys containing `.`, `[`, quotes or backslashes.
- JSONPath: `<=` and `>=` filters never matched; `[-1]` returned the second element;
  slices, unions and nested filter paths were mis-evaluated; unsupported syntax
  silently returned wrong results. Comparisons are now strict.
- `merge` ignored `arrayMerge` for nested arrays; `mapValues`/`filterValues` always
  passed `''` as the key (the documented `(v, k) => k.startsWith('b')` example
  returned `undefined`).
- `repair` corrupted strings containing `,}`/`,]` or `//` inside single quotes, did not
  escape `"` inside single-quoted strings, and was quadratic on large inputs (~12 s for
  a 50k-element array, now milliseconds).
- `parse5` crashed with `RangeError` on deep nesting (now `MaxDepthError`, configurable
  via `{ maxDepth }`), parsed `+Infinity` as an error, accepted invalid numbers/escapes,
  raw newlines in strings and unterminated block comments.
- `stream.parse` lost every value that spanned a chunk boundary and was quadratic;
  `stream.parseLines` hung forever (or truncated silently) when the source stream
  errored. Errors are now re-thrown.
- `infer` produced invalid TypeScript for keys containing quotes.
- Kernel: methods stayed callable after `unload()`/`unregister()` (stale proxy cache);
  plugin reinstall failures during `unload()` were swallowed (now reported via
  `onError`/`error` event); invalid plugins now throw `PluginError`.
- CLI: `-o`/`--output` never wrote files (short flags were ignored and `--output`
  crashed with "Dynamic require of fs"), `-i`/`--indent` values were used as literal
  strings, boolean flags consumed the next argument, `help <command>` was an unknown
  command, `--version` printed 1.0.1, and the shebang used `/bin/env` (missing on macOS).
- README examples corrected (`infer` returns a string, `repair` keeps whitespace,
  `validate` always returns `errors`).

### Added

- Typed method signatures for the built-in plugins on `JsonInstance` (the return
  type of `createJson()`), so callbacks such as `reviver`, `mapValues` and
  `json.is<T>()` type-check under `strict`.
- `stream.parse`/`parseLines` option `{ skipInvalid: true }`; `parse5` option `{ maxDepth }`.
- JSONPath negative indexes, `[start:end:step]` slices, unions, nested and existence filters.
- Schema keywords `propertyNames`, `dependencies`, `additionalItems`, boolean schemas;
  floating-point tolerant `multipleOf`; structural `enum`/`const`/`uniqueItems`.
- `VERSION` export, `MaxLengthError`, `./package.json` export.

### Changed

- **Behaviour changes you may notice:** invalid patches, malformed JSONPath
  expressions, invalid stream input and unresolvable `$ref`s now raise errors instead
  of returning a (wrong) result; `diff` uses `""` for the root and a patch path of `"/"`
  now means the member named `""` (RFC 6901); `stringify` omits function/symbol
  members; JSONPath `==` is strict (`'1' == 1` no longer matches); `paths()` brackets
  keys that are not identifiers (`["a-b"]`); the deprecated `ParseOptions.strict` flag
  never had an effect (parsing is always strict RFC 8259).
- Packaging: shared code split into one chunk for ESM and CJS; CLI built without a
  stray `.d.ts`; release checks (`npm run check`, `npm run test:package`) run before
  publishing; publishing moved to a manual, OIDC-based GitHub workflow.

## [1.0.2] - 2026-02-17

### Performance

- **Kernel**: Added method and property caching in proxy handler to avoid repeated Map.get() calls
- **Schema Plugin**: Pre-compiled regex patterns for format validators (email, date, uuid, ipv4, ipv6, hostname)
- **Query Plugin**: Added regex caching and path segment caching for improved performance
- **Diff Plugin**: Added JSON Pointer parsing cache to avoid repeated parsing
- **Path Parser**: Optimized string building with array.push/join instead of concatenation
- **Escape Utils**: Cached HEX_REGEX for better performance
- **Deep Clone**: Added circular reference detection using WeakMap

### Website

- Added CodeBlock lazy loading (374KB) - loads only when needed
- Added Service Worker (PWA) for offline support
- Added Google Fonts caching with CacheFirst strategy
- Added Playground JSON caching with useMemo
- Added vendor chunk splitting for better caching (React, Lucide, Codeshine)
- Added font preloading for faster FCP

### Code Quality

- Added method ownership tracking in kernel for better plugin management
- Improved TypeScript strict mode compliance
- Added path aliases (@/) for cleaner imports

## [1.0.1] - 2025-02-15

### Fixed

- Removed duplicate `deepClone` implementation in immutable plugin
- Fixed `any` type usage in parse plugin error handling
- Fixed non-null assertions in parse plugin (opts.maxDepth!, opts.maxLength!)
- Fixed non-null assertion in kernel event emitter
- Fixed non-null assertions in diff plugin path handling
- Added proper type definitions for CLI (CliKernel interface)
- Fixed type safety issues in CLI commands

### Security

- Comprehensive security audit completed
- Documented ReDoS prevention for schema regex patterns
- Documented prototype pollution protection in path operations
- Added input size limit recommendations
- Added safe regex handling guidelines

### Code Quality

- Removed code duplication
- Improved type safety across plugins
- Added proper null checks instead of non-null assertions
- Better error wrapping in safeParse

### Documentation

- Added complete API reference documentation
- Added migration guides (native JSON, JSON5, Lodash)
- Added troubleshooting guide with common issues
- Added FAQ section
- Added performance tuning guide with benchmarks
- Added framework integration guides (React, Vue, Express)
- Added plugin development guide
- Added browser and Web Worker support documentation
- Added memory profiling utilities documentation
- Added stress testing framework documentation

## [1.0.0] - 2026-02-12

### Added

#### Core Features

- `parse()` - Custom JSON parser with safe mode, depth limiting, reviver support
- `safeParse()` - Non-throwing parse returning Result type
- `stringify()` - Custom serializer with circular reference handling, pretty print, sorted keys
- `get()` - Deep property access with dot/bracket notation
- `set()` - Deep property setting (immutable)
- `has()` - Deep property existence check
- `remove()` - Deep property removal (immutable)
- `paths()` - List all dot-notation paths in an object

#### Optional Plugins

- `pathPlugin` - JSONPath expression engine for complex queries
- `transformPlugin` - merge, flatten, unflatten, pick, omit, sortKeys, mapValues, filterValues
- `diffPlugin` - Generate RFC 6902 JSON Patch from differences
- `patchPlugin` - Apply RFC 6902 JSON Patch operations
- `schemaPlugin` - JSON Schema validation (draft-07 compatible)
- `streamPlugin` - Streaming parse/stringify, JSONL/NDJSON support
- `repairPlugin` - Fix malformed JSON automatically
- `json5Plugin` - Full JSON5 parsing and serialization
- `typePlugin` - TypeScript type inference from JSON data
- `immutablePlugin` - Deep freeze and structural sharing

#### CLI Tool

- `format` - Pretty print JSON
- `minify` - Minify JSON
- `get` - Get value by path
- `query` - JSONPath query
- `diff` - Compare two JSON files
- `patch` - Apply JSON patch
- `validate` - Validate against schema
- `repair` - Fix broken JSON
- `infer` - Generate TypeScript types
- `flatten` - Flatten nested JSON
- `unflatten` - Unflatten dotted keys
- `merge` - Deep merge multiple files
- `lines` - Process JSONL files

#### Other

- Factory function `createJson()` for custom instances
- Preset system for loading plugin combinations
- MCP server for LLM integration
- Documentation website (React + Vite)
- 263 unit tests with 100% coverage target
- llms.txt for LLM optimization
- TypeScript strict mode enabled
- ESM + CJS dual build

### Technical Details

- Zero runtime dependencies
- Universal runtime support (Node.js 18+, browsers, edge)
- Tree-shakeable plugin architecture
- Full TypeScript support with strict types
- Source maps included

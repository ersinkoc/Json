import { useState } from 'react'
import { LazyCodeBlock } from '@/components/LazyCodeBlock'
import { ChevronRight, BookOpen, Puzzle, Box, AlertTriangle, Rocket } from 'lucide-react'

const THEME = 'tokyo-night'

/* ─── Sidebar Sections ─── */

const sections = [
  { id: 'getting-started', label: 'Getting Started', icon: Rocket },
  { id: 'core-api', label: 'Core API', icon: Box },
  { id: 'deep-access', label: 'Deep Access', icon: ChevronRight },
  { id: 'plugins', label: 'Plugins', icon: Puzzle },
  { id: 'presets', label: 'Presets', icon: BookOpen },
  { id: 'factory', label: 'Factory', icon: Box },
  { id: 'errors', label: 'Errors', icon: AlertTriangle },
]

/* ─── Docs Page ─── */

export default function Docs() {
  const [active, setActive] = useState('getting-started')

  const scrollTo = (id: string) => {
    setActive(id)
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className="container-custom py-16 sm:py-20">
      <div className="flex gap-12">
        {/* Sidebar */}
        <aside className="hidden lg:block w-56 shrink-0">
          <div className="sticky top-28">
            <h3 className="text-xs font-semibold text-zinc-500 uppercase tracking-wider mb-4">Documentation</h3>
            <nav className="space-y-1">
              {sections.map((s) => (
                <button
                  key={s.id}
                  onClick={() => scrollTo(s.id)}
                  className={`flex items-center gap-2 w-full text-left px-3 py-2 rounded-lg text-sm transition-all ${
                    active === s.id ? 'text-white bg-white/8' : 'text-zinc-500 hover:text-zinc-300 hover:bg-white/4'
                  }`}
                >
                  <s.icon size={14} />
                  {s.label}
                </button>
              ))}
            </nav>
          </div>
        </aside>

        {/* Content */}
        <div className="flex-1 min-w-0 max-w-3xl">
          <h1 className="text-3xl sm:text-4xl font-bold text-white mb-3">Documentation</h1>
          <p className="text-zinc-400 mb-14 text-base leading-relaxed">Complete API reference for @oxog/json</p>

          {/* Getting Started */}
          <section id="getting-started" className="mb-20 scroll-mt-28">
            <h2 className="text-2xl font-bold text-white mb-5 flex items-center gap-3">
              <Rocket size={20} className="text-cyan-400" /> Getting Started
            </h2>
            <p className="text-zinc-400 mb-8 leading-relaxed text-base">
              Install the package and start using it in your project. Zero dependencies, works everywhere.
            </p>
            <LazyCodeBlock code="npm install @oxog/json" language="bash" theme={THEME} copyButton />

            <div className="mt-8">
              <LazyCodeBlock
                code={`import { json } from '@oxog/json';

const data = json.parse('{"hello": "world"}');
console.log(data); // { hello: 'world' }`}
                language="typescript"
                theme={THEME}
                lineNumbers
                copyButton
              />
            </div>
          </section>

          {/* Core API */}
          <section id="core-api" className="mb-20 scroll-mt-28">
            <h2 className="text-2xl font-bold text-white mb-5 flex items-center gap-3">
              <Box size={20} className="text-violet-400" /> Core API
            </h2>
            <p className="text-zinc-400 mb-8 leading-relaxed text-base">
              Parse and stringify JSON with depth and size limits and circular reference handling. Parsing is
              strict RFC 8259 and stringify output matches <code className="text-cyan-300 font-mono text-sm">JSON.stringify</code>.
              Keys such as <code className="text-cyan-300 font-mono text-sm">__proto__</code> are kept as ordinary own
              properties, exactly like <code className="text-cyan-300 font-mono text-sm">JSON.parse</code>.
            </p>
            <LazyCodeBlock
              code={`import { json } from '@oxog/json';

const text = '{"name": "Alice", "tags": ["a", "b"]}';

// Parse with options (defaults: maxDepth 512, maxLength 10 MiB)
const data = json.parse(text, {
  maxDepth: 64,          // deeper input throws MaxDepthError
  maxLength: 1_000_000,  // longer input throws MaxLengthError
  reviver: (key, value) => value, // same semantics as JSON.parse
});

// Safe parse — never throws
const result = json.safeParse('{"a": 1,}');
// { ok: false, error: JsonParseError } — result.error.code === 'JSON_PARSE_ERROR'

// Stringify with options
json.stringify(data, {
  indent: 2,              // number of spaces, or an indent string
  sortKeys: true,         // sort object keys alphabetically
  circular: '[Circular]', // replace circular references instead of throwing
  replacer: (key, value) => value, // same semantics as JSON.stringify
});`}
              language="typescript"
              theme={THEME}
              lineNumbers
              copyButton
              showLanguageBadge
            />
          </section>

          {/* Deep Access */}
          <section id="deep-access" className="mb-20 scroll-mt-28">
            <h2 className="text-2xl font-bold text-white mb-5 flex items-center gap-3">
              <ChevronRight size={20} className="text-emerald-400" /> Deep Property Access
            </h2>
            <p className="text-zinc-400 mb-8 leading-relaxed text-base">
              Access deeply nested properties with dot or bracket paths (<code className="text-cyan-300 font-mono text-sm">users.0.name</code> and{' '}
              <code className="text-cyan-300 font-mono text-sm">users[0].name</code> are equivalent).{' '}
              <code className="text-cyan-300 font-mono text-sm">set</code> and <code className="text-cyan-300 font-mono text-sm">remove</code> return an
              updated copy and never mutate their input.
            </p>
            <LazyCodeBlock
              code={`import { json } from '@oxog/json';

const data = {
  users: [
    { name: 'Alice', settings: { theme: 'dark' } }
  ]
};

json.get(data, 'users[0].name');           // 'Alice'
json.get(data, 'users[0].email', 'N/A');   // 'N/A' (fallback)
json.has(data, 'users[0].settings.theme'); // true

const updated = json.set(data, 'users[0].role', 'admin');      // copy with role added
const trimmed = json.remove(data, 'users[0].settings.theme');  // copy without theme

json.paths(data);
// ['users', 'users[0]', 'users[0].name', 'users[0].settings', 'users[0].settings.theme']`}
              language="typescript"
              theme={THEME}
              lineNumbers
              copyButton
              showLanguageBadge
            />
          </section>

          {/* Plugins */}
          <section id="plugins" className="mb-20 scroll-mt-28">
            <h2 className="text-2xl font-bold text-white mb-5 flex items-center gap-3">
              <Puzzle size={20} className="text-rose-400" /> Plugins
            </h2>
            <p className="text-zinc-400 mb-8 leading-relaxed text-base">
              Extend functionality with plugins. Each plugin adds new methods to the json instance.{' '}
              <code className="text-cyan-300 font-mono text-sm">patchPlugin</code> depends on{' '}
              <code className="text-cyan-300 font-mono text-sm">diffPlugin</code>, so load diff first. Patches are
              applied atomically and never mutate the input: an invalid operation throws{' '}
              <code className="text-cyan-300 font-mono text-sm">JsonPatchError</code> and nothing is applied.
            </p>
            <LazyCodeBlock
              code={`import { json } from '@oxog/json';
import {
  pathPlugin,       // JSONPath: json.query(data, '$.store.books[*].title')
  transformPlugin,  // merge, flatten, unflatten, pick, omit, sortKeys, mapValues, filterValues
  diffPlugin,       // json.diff(before, after) → RFC 6902 operations
  patchPlugin,      // json.patch(obj, ops), json.reversePatch(ops, original) (requires diffPlugin)
  schemaPlugin,     // json.validate(data, schema), json.compile(schema), json.is(data, schema)
  streamPlugin,     // json.stream.parse(readable), json.stream.parseLines(readable)
  repairPlugin,     // json.repair(text) → repaired JSON text
  json5Plugin,      // json.parse5(text), json.stringify5(value)
  typePlugin,       // json.infer(data, { name }) → TypeScript interface
  immutablePlugin   // json.freeze(obj), json.immutableSet(obj, path, val)
} from '@oxog/json/plugins';

json.use(diffPlugin, patchPlugin, schemaPlugin, repairPlugin);

const before = { name: 'Alice', tags: ['a'] };
const after = { name: 'Alice', tags: ['a', 'b'] };

const changes = json.diff(before, after);
// [{ op: 'replace', path: '/tags', value: ['a', 'b'] }]
json.patch(before, changes);
// { name: 'Alice', tags: ['a', 'b'] } (before is unchanged)

json.validate(after, { type: 'object', required: ['name'] });
// { valid: true, errors: [] }

json.repair("{name: 'Alice', tags: ['a',],}");
// '{"name": "Alice", "tags": ["a"]}'`}
              language="typescript"
              theme={THEME}
              lineNumbers
              copyButton
              showLanguageBadge
            />
          </section>

          {/* Presets */}
          <section id="presets" className="mb-20 scroll-mt-28">
            <h2 className="text-2xl font-bold text-white mb-5 flex items-center gap-3">
              <BookOpen size={20} className="text-amber-400" /> Presets
            </h2>
            <p className="text-zinc-400 mb-8 leading-relaxed text-base">
              Pre-configured plugin bundles for common use cases. Presets are arrays of plugins: pass them
              directly or spread them. Loading a plugin that is already loaded is a no-op.
            </p>
            <LazyCodeBlock
              code={`import { json } from '@oxog/json';
import { preset } from '@oxog/json/plugins';

json.use(preset.full);          // all 10 optional plugins
json.use(...preset.minimal);    // transform + repair (spreading works too)
json.use(preset.validation);    // schema + type
json.use(preset.manipulation);  // path + transform + diff + patch
json.use(preset.formats);       // json5 + repair
json.use(preset.streaming);     // stream + immutable
json.use(preset.processing);    // transform + diff + patch + stream`}
              language="typescript"
              theme={THEME}
              lineNumbers
              copyButton
              showLanguageBadge
            />
          </section>

          {/* Factory */}
          <section id="factory" className="mb-20 scroll-mt-28">
            <h2 className="text-2xl font-bold text-white mb-5 flex items-center gap-3">
              <Box size={20} className="text-blue-400" /> Factory
            </h2>
            <p className="text-zinc-400 mb-8 leading-relaxed text-base">
              Create isolated json instances with custom default options. A new instance starts with no
              methods: load <code className="text-cyan-300 font-mono text-sm">corePlugins</code> (parse, stringify,
              get/set/has/remove/paths) plus any optional plugins you need. Calling a method before its plugin is
              loaded throws a <code className="text-cyan-300 font-mono text-sm">PluginError</code> that names the
              plugin to load.
            </p>
            <LazyCodeBlock
              code={`import { createJson } from '@oxog/json';
import { corePlugins, schemaPlugin } from '@oxog/json/plugins';

const j = createJson({
  parse: { maxDepth: 50 }
});
j.use(corePlugins, schemaPlugin);

j.parse('[[1]]'); // [[1]]; input nested deeper than 50 levels throws MaxDepthError

'diff' in j; // false: diffPlugin is not loaded
try {
  j.diff({ a: 1 }, { a: 2 });
} catch (e) {
  // PluginError (code PLUGIN_ERROR): diff() is provided by the "diff" plugin, which is not
  // loaded on this instance. Load it first with .use(diffPlugin) (import { diffPlugin } from '@oxog/json/plugins').
}`}
              language="typescript"
              theme={THEME}
              lineNumbers
              copyButton
              showLanguageBadge
            />
          </section>

          {/* Errors */}
          <section id="errors" className="mb-20 scroll-mt-28">
            <h2 className="text-2xl font-bold text-white mb-5 flex items-center gap-3">
              <AlertTriangle size={20} className="text-orange-400" /> Error Codes
            </h2>
            <p className="text-zinc-400 mb-8 leading-relaxed text-base">
              All errors extend <code className="text-cyan-300 font-mono text-sm">JsonError</code> and include a
              machine-readable <code className="text-cyan-300 font-mono text-sm">code</code>. Schema validation does not
              throw: <code className="text-cyan-300 font-mono text-sm">json.validate()</code> returns{' '}
              <code className="text-cyan-300 font-mono text-sm">{'{ valid, errors }'}</code>.
            </p>
            <div className="overflow-x-auto rounded-xl border border-white/8">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-white/8 bg-white/[0.03]">
                    <th className="text-left px-6 py-4 text-zinc-400 font-medium">Code</th>
                    <th className="text-left px-6 py-4 text-zinc-400 font-medium">Description</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ['JSON_PARSE_ERROR', 'Invalid JSON input (JsonParseError; context has position, line, column)'],
                    ['MAX_LENGTH_ERROR', 'Input longer than maxLength (MaxLengthError, also a JsonParseError)'],
                    ['MAX_DEPTH_ERROR', 'Input nested deeper than maxDepth (MaxDepthError)'],
                    ['CIRCULAR_REFERENCE_ERROR', 'stringify hit a circular reference and no circular option was set'],
                    ['JSON_PATH_ERROR', 'Invalid path or unsupported JSONPath syntax'],
                    ['JSON_PATCH_ERROR', 'Invalid or failed JSON Patch operation; nothing is applied'],
                    ['PLUGIN_ERROR', 'Invalid plugin, missing plugin dependency, install failure, or a plugin method used before its plugin is loaded'],
                  ].map(([code, desc]) => (
                    <tr key={code} className="border-b border-white/5 last:border-0">
                      <td className="px-6 py-4 font-mono text-cyan-300 text-xs">{code}</td>
                      <td className="px-6 py-4 text-zinc-400">{desc}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}

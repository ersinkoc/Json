// Runs the installed `oxog-json` bin (scripts/check-package.mjs).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const pkg = JSON.parse(readFileSync('node_modules/@oxog/json/package.json', 'utf8'));
const bin = join(
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'oxog-json.cmd' : 'oxog-json'
);
const run = (args, input) => {
  const r = spawnSync(bin, args, { input, encoding: 'utf8', shell: process.platform === 'win32' });
  return { code: r.status, out: r.stdout, err: r.stderr };
};

const dir = mkdtempSync(join(tmpdir(), 'oxog-json-cli-'));
try {
  assert.equal(run(['--version']).out.trim(), `@oxog/json v${pkg.version}`);
  assert.match(run(['--help']).out, /Commands:/);
  assert.match(run(['help', 'format']).out, /--indent/);

  const data = join(dir, 'd.json');
  writeFileSync(data, '{"b":1,"a":{"d":1,"c":2}}');
  // Short options map to their long names; numbers are parsed; booleans do not eat the next arg.
  assert.equal(
    run(['format', '-s', data, '-i', '4']).out,
    '{\n    "a": {\n        "c": 2,\n        "d": 1\n    },\n    "b": 1\n}\n'
  );
  assert.equal(
    run(['format', data, '--indent=1']).out,
    '{\n "b": 1,\n "a": {\n  "d": 1,\n  "c": 2\n }\n}\n'
  );

  // -o / --output write files (README: repair broken.json -o fixed.json)
  const broken = join(dir, 'broken.json');
  writeFileSync(broken, "{name: 'test', items: [1, 2, 3,],}");
  const fixed = join(dir, 'fixed.json');
  const r = run(['repair', broken, '-o', fixed]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(readFileSync(fixed, 'utf8')), { name: 'test', items: [1, 2, 3] });
  assert.equal(run(['minify', data, '--output', join(dir, 'min.json')]).code, 0);
  assert.equal(readFileSync(join(dir, 'min.json'), 'utf8'), '{"b":1,"a":{"d":1,"c":2}}\n');

  // stdin, query, infer
  assert.equal(run(['minify'], '[1, 2]').out, '[1,2]\n');
  assert.equal(run(['query', data, '$.a.c']).out, '[\n  2\n]\n');
  assert.match(run(['infer', data, '--name', 'UserType']).out, /export interface UserType/);
  assert.equal(
    run(['infer', '--name', 'Users'], '[{"id":1}]').out,
    'export type Users = { id: number }[];\n'
  );
  const badName = run(['infer', '--name', 'my-type'], '{"a":1}');
  assert.equal(badName.code, 1);
  assert.equal(badName.out, '');
  assert.match(badName.err, /Invalid type name "my-type"/);

  // A UTF-8 byte order mark (Windows editors, PowerShell) is not part of the JSON
  const bom = join(dir, 'bom.json');
  writeFileSync(bom, '\uFEFF{"b":1,"a":{"d":1,"c":2}}\r\n');
  assert.equal(run(['minify', bom]).out, '{"b":1,"a":{"d":1,"c":2}}\n');
  assert.equal(run(['minify'], '\uFEFF[1]').out, '[1]\n');
  assert.equal(run(['diff', bom, data, '-i', '0']).out, '[]\n');

  // Usage errors
  const bad = run(['format', data, '--bogus']);
  assert.equal(bad.code, 2);
  assert.match(bad.err, /Unknown option/);
  assert.equal(run(['nope']).code, 1);
  // Object.prototype names are not commands (they used to crash or print help for "Object")
  const ctor = run(['constructor']);
  assert.equal(ctor.code, 1);
  assert.match(ctor.err, /Unknown command: constructor/);
  const helpCtor = run(['help', 'toString']);
  assert.equal(helpCtor.code, 0, helpCtor.err);
  assert.match(helpCtor.out, /Commands:/);
  assert.equal(run(['format', join(dir, 'missing.json')]).code, 1);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('CLI smoke ok');

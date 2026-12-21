import {strict as assert} from 'node:assert';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const scanner = fileURLToPath(new URL('./p6-boundary-scan.mjs', import.meta.url));
const commit = '831bf7d451d11baac6194ca4e9dd87d9a89d13e0';

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'p6-boundary-fixture-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const put = (file, content) => {
    const path = join(root, file);
    mkdirSync(dirname(path), {recursive: true});
    writeFileSync(path, content);
  };
  const remove = (file) => rmSync(join(root, file));
  const call = (...args) => {
    const result = spawnSync(process.execPath, [scanner, '--root', root, ...args], {encoding: 'utf8'});
    assert.ifError(result.error);
    return result;
  };
  const check = (status, patterns = []) => {
    const result = call('--check', '--baseline', 'baseline.json');
    assert.equal(result.status, status, result.stderr);
    for(const pattern of patterns) assert.match(result.stderr, pattern);
    return result.stderr;
  };
  put('tsconfig.json', '{"extends":"./paths.json","compilerOptions":{"module":"esnext","moduleResolution":"bundler"}}');
  put('paths.json', `{
    // JSONC and inherited aliases, including a custom exact alias.
    "compilerOptions":{"paths":{"@/*":["./src/*"],"@core/*":["./src/lib/*"],"@scope":["./src/lib/rootScope"],"@appManagers/*":["./src/lib/appManagers/*"]}}
  }`);
  put('baseline.json', JSON.stringify({schema: 1, commit, files: [], rows: []}));
  put('src/lib/rootScope.ts', 'export type RootScope = {}; export const rootScope = {}; export default rootScope;');
  put('src/lib/appManagers/appMessagesManager.ts', 'export type Message = {}; export const appMessagesManager = {};');
  put('src/lib/appManagers/utils/messages.ts', 'export function normalize() {}');
  put('src/config/debug.ts', 'export const MOUNT_CLASS_TO = {};');
  put('src/lib/solidjs/hotReloadGuard.ts', 'export const useHotReloadGuard = () => ({rootScope: {}, apiManagerProxy: {}});');
  put('src/lib/solidjs/hotReloadGuardProvider.tsx', 'export const hotReloadGuard = {rootScope: {}};');
  // The debug declaration is itself a mount identity. Freeze the clean fixture before any mutation.
  const initial = call('--json');
  assert.equal(initial.status, 0, initial.stderr);
  put('baseline.json', initial.stdout);
  return {put, remove, call, check};
}

const consumer = 'src/components/probe.ts';
const cases = [
  {
    name: 'tsconfig exact alias and named import',
    source: 'import {rootScope as root} from "@scope"; console.log(root);',
    patterns: [/\[root-scope\].*\(import, value, rootScope\)/]
  },
  {
    name: 'relative default import',
    source: 'import scope from "../lib/rootScope"; console.log(scope);',
    patterns: [/\[root-scope\].*\(import, value, default\)/]
  },
  {
    name: 'dynamic import, Vite query and root URL',
    source: 'const leaf = "rootScope"; void import(`@core/${leaf}`); void import("/src/lib/rootScope.ts?inline");',
    patterns: [/\[root-scope\].*\(dynamic, value, \*\): 0 → 2/]
  },
  {
    name: 'runtime require and import-equals',
    source: 'const scope = require("@/lib/rootScope"); import scope2 = require("@/lib/rootScope");',
    patterns: [/\[root-scope\].*\(require, value, \*\)/, /\[root-scope\].*\(import-equals, value, \*\)/]
  },
  {
    name: 'mixed and type-only manager imports, exports and utility',
    source: `import {type Message as Msg, appMessagesManager as api} from '@appManagers/appMessagesManager';
      import {normalize} from '@appManagers/utils/messages';
      export {type Message, appMessagesManager as expose} from '@appManagers/appMessagesManager';
      export type Another = import('@appManagers/appMessagesManager').Message;`,
    patterns: [
      /\[app-managers-manager\].*\(import, type, Message\)/, /\[app-managers-manager\].*\(import, value, appMessagesManager\)/,
      /\[app-managers-manager\].*\(export, type, Message\)/, /\[app-managers-manager\].*\(export, value, appMessagesManager\)/,
      /\[app-managers-manager\].*\(import-type, type, Message\)/, /\[app-managers-utils\].*\(import, value, normalize\)/
    ]
  },
  {
    name: 'global alias, property read/write, bracket access and destructuring',
    source: `const alias = window; let x = alias.rootScope; self.rootScope = x;
      const key = 'rootScope'; function swap() { globalThis[key]++; }
      const {rootScope: root} = globalThis; Object.defineProperty(self, 'rootScope', {value: root});`,
    patterns: [/\[global-property\] rootScope \(read, top-level\): 0 → 2/, /rootScope \(write, top-level\): 0 → 2/,
      /rootScope \(read-write, nested\): 0 → 1/]
  },
  {
    name: 'actual mount binding from a namespace or an alias',
    source: `import * as debug from '@/config/debug';
      const mount = debug.MOUNT_CLASS_TO; const {MOUNT_CLASS_TO: other} = debug;
      mount.quiz = 1; function value() { return other['quiz']; }`,
    patterns: [/\[mount-global\] quiz \(write, top-level\)/, /\[mount-global\] quiz \(read, nested\)/]
  },
  {
    name: 'actual hot guard bindings through a barrel, namespace, aliases and object patterns',
    files: {'src/guardBarrel.ts': `export {useHotReloadGuard as guardHook} from '@core/solidjs/hotReloadGuard';
      export {hotReloadGuard as guardValue} from '@core/solidjs/hotReloadGuardProvider';`},
    source: `import * as guards from '@/guardBarrel'; import {guardHook as useGuard} from '@/guardBarrel';
      const get = useGuard, bag = get(); const {rootScope: a} = bag;
      const {guardHook: nsHook} = guards; const {apiManagerProxy: api} = nsHook();
      const b = guards.guardValue['rootScope']; let c; ({rootScope: c} = guards.guardValue);`,
    patterns: [/\[hot-reload-guard\] rootScope \(read, top-level\): 0 → 3/, /\[hot-reload-guard\] apiManagerProxy \(read, top-level\)/]
  },
  {
    name: 'plugin debug global and legacy bridge lookups',
    source: `const signals = window['__twebPlugins']; delete self.__twebPlugins;
      function apply(ctx: any) { ctx.get?.('app.rootScope'); return ctx['tg.managers']; }
      const manifest = {inject: ['app.managers']};`,
    patterns: [/\[plugin-debug-global\] __twebPlugins \(read, top-level\)/, /\[plugin-debug-global\] __twebPlugins \(write, top-level\)/,
      /\[legacy-bridge-token\] app.rootScope/, /\[legacy-bridge-token\] tg.managers/, /\[legacy-bridge-token\] app.managers/]
  }
];

for(const {name, files, source, patterns} of cases) {
  test(name, (t) => {
    const {put, remove, check} = setup(t);
    for(const [file, content] of Object.entries(files ?? {})) put(file, content);
    put(consumer, source);
    check(1, patterns);
    remove(consumer);
    check(0, [/P6 boundary PASS/]);
  });
}

test('plugin reaches legacy through both static export barrel and a dynamic helper, with provenance', (t) => {
  const {put, remove, check} = setup(t);
  put('src/shared/rootBarrel.ts', `export {rootScope} from '@core/rootScope';`);
  put('src/shared/asyncHelper.ts', `export const api = () => import('@appManagers/appMessagesManager');`);
  put('src/plugin/plugins/probe/index.ts', `export {rootScope} from '@/shared/rootBarrel'; export {api} from '@/shared/asyncHelper';`);
  check(1, [
    /src\/plugin\/plugins\/probe\/index\.ts:.*\[plugin-legacy-closure\] src\/lib\/rootScope\.ts \(static\)/,
    /src\/plugin\/plugins\/probe\/index\.ts:.*-export-> src\/shared\/rootBarrel\.ts:.*-export-> src\/lib\/rootScope\.ts/,
    /src\/plugin\/plugins\/probe\/index\.ts:.*\[plugin-legacy-closure\] src\/lib\/appManagers\/appMessagesManager\.ts \(dynamic\)/,
    /src\/plugin\/plugins\/probe\/index\.ts:.*-export-> src\/shared\/asyncHelper\.ts:.*-dynamic-> src\/lib\/appManagers\/appMessagesManager\.ts/
  ]);
  remove('src/plugin/plugins/probe/index.ts');
  remove('src/shared/rootBarrel.ts');
  remove('src/shared/asyncHelper.ts');
  put('src/shared/typeBarrel.ts', `export type {RootScope} from '@core/rootScope';`);
  put('src/plugin/plugins/probe/index.ts', `export type {RootScope} from '@/shared/typeBarrel';`);
  const output = check(1, [/\[root-scope\].*\(export, type, RootScope\)/]);
  assert.doesNotMatch(output, /plugin-legacy/);
  remove('src/shared/typeBarrel.ts');
  remove('src/plugin/plugins/probe/index.ts');
  check(0);
});

test('scope shadows and unrelated same-name guard imports are clean', (t) => {
  const {put, check} = setup(t);
  put('src/local.ts', 'export const hotReloadGuard = {rootScope: {}}; export const useHotReloadGuard = () => hotReloadGuard;');
  put(consumer, `import {useHotReloadGuard as realHook} from '@core/solidjs/hotReloadGuard';
    import {hotReloadGuard, useHotReloadGuard} from '@/local';
    const {rootScope: a} = useHotReloadGuard(); const {rootScope: b} = hotReloadGuard;
    const literals = {rootScope: {}, hotReloadGuard: {}, MOUNT_CLASS_TO: {}};
    function shadow(window: any, self: any, globalThis: any, realHook: any, require: any) {
      window.rootScope; self.__twebPlugins = {}; globalThis['rootScope'];
      const {rootScope} = realHook(); require('@core/rootScope');
      return rootScope;
    }
    { const MOUNT_CLASS_TO = literals; MOUNT_CLASS_TO.rootScope = {}; }
    // window.rootScope and import('@core/rootScope') in text are ignored.`);
  check(0, [/P6 boundary PASS/]);
});

test('ratchet rejects a replacement of equal size and accepts line-only movement', (t) => {
  const {put, check, call} = setup(t);
  const old = `import {rootScope} from '@/lib/rootScope';`;
  put(consumer, old);
  const frozen = call('--json');
  assert.equal(frozen.status, 0, frozen.stderr);
  put('baseline.json', frozen.stdout);
  put(consumer, `\n\n${old}`);
  check(0);
  put(consumer, `import type {RootScope} from '@/lib/rootScope';`);
  check(1, [/\(import, type, RootScope\): 0 → 1/, /1 removed occurrences/]);
  put(consumer, `${old}\n${old}`);
  check(1, [/\(import, value, rootScope\): 1 → 2/]);
});

test('a new parallel legacy route fails even when it reaches an already known endpoint', (t) => {
  const {put, check, call} = setup(t);
  put('src/shared/original.ts', `export {rootScope, default as legacyDefault} from '@/lib/rootScope';`);
  put('src/shared/alternative.ts', `export {rootScope} from '@/lib/rootScope';`);
  const plugin = 'src/plugin/plugins/probe/index.ts';
  put(plugin, `export {rootScope} from '@/shared/original';`);
  const frozen = call('--json');
  assert.equal(frozen.status, 0, frozen.stderr);
  put('baseline.json', frozen.stdout);
  put(plugin, `export {rootScope} from '@/shared/original'; export {rootScope as other} from '@/shared/alternative';`);
  check(1, [/\[plugin-legacy-edge\] src\/shared\/alternative\.ts/, /src\/shared\/alternative\.ts:.*-export-> src\/lib\/rootScope\.ts/]);
  put(plugin, `export {legacyDefault} from '@/shared/original';`);
  check(1, [/\[plugin-legacy-edge\] src\/shared\/original\.ts \(export, value, legacyDefault\): 0 → 1/]);
  put(plugin, `export {rootScope} from '@/shared/original';`);
  check(0);
});

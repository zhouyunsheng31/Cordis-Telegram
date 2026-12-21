import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const repo = fileURLToPath(new URL('../', import.meta.url));
const script = 'scripts/p6-shell-scan.mjs';

test('source HTML resource ratchet rejects a ghost and passes when it is removed', t => {
  const fixture = mkdtempSync(join(tmpdir(),'p6-shell-negative-'));
  t.after(() => rmSync(fixture,{recursive:true,force:true}));
  const baselinePath = 'docs/plugin-p6-a-shell.json';
  const baseline = JSON.parse(readFileSync(join(repo,baselinePath),'utf8'));
  const paths = new Set([script,'scripts/inline-scripts-plugin.ts','index.html','tsconfig.json','docs/plugin-p5-shell-scan.json',baselinePath,
    ...baseline.files.map(file => file.path), ...baseline.html.localAssetRefs.map(ref => ref.path)]);
  for(const relative of paths) {
    const destination = join(fixture,relative);
    mkdirSync(dirname(destination),{recursive:true});
    copyFileSync(join(repo,relative),destination);
  }
  execFileSync('git',['init','-q',fixture]);
  execFileSync('git',['-C',fixture,'add','--','.']);
  symlinkSync(join(repo,'node_modules'),join(fixture,'node_modules'),'dir');
  const run = () => spawnSync(process.execPath,[join(fixture,script),'--check'],{cwd:fixture,encoding:'utf8',timeout:15000});
  const html = join(fixture,'index.html');
  const before = readFileSync(html,'utf8');
  const good = run();
  assert.equal(good.status,0,good.stderr);
  writeFileSync(html,before.replace('</head>','<link rel="icon" href="/assets/p6-fixture-missing.png"></head>'));
  const bad = run();
  assert.equal(bad.status,1,bad.stderr);
  assert.match(bad.stderr,/\[ghost-resource\].*p6-fixture-missing/);
  writeFileSync(html,before);
  const restored = run();
  assert.equal(restored.status,0,restored.stderr);
});

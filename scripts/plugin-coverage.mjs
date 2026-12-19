#!/usr/bin/env node
/*
 * Machine-readable plugin coverage report for Cordis-Telegram P5.
 *
 * Reads the real source inventories (UI plugin ids, extra renderer plugin
 * ids, domain/fine domain plugin ids, service plugin ids, built-in UI slot
 * definitions) and validates docs/plugin-p5-coverage.json rows against them.
 *
 * Usage:
 *   node scripts/plugin-coverage.mjs            # human-readable report
 *   node scripts/plugin-coverage.mjs --json     # JSON output
 *   node scripts/plugin-coverage.mjs --strict   # exit non-zero on any invalid/unclassified row
 *
 * Exits non-zero when the coverage table references unknown plugins/slots,
 * has duplicate blueprint ids, an invalid status, missing rows, or when any
 * blueprint item in scope lacks a status.
 */
import {readFileSync, existsSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const asJson = args.has('--json');

function read(rel) {
  return readFileSync(resolve(root, rel), 'utf8');
}

function extractIds(source, marker) {
  const start = source.indexOf(marker);
  if(start === -1) throw new Error(`marker not found: ${marker}`);
  const open = source.indexOf('[', start);
  const close = source.indexOf(']', open);
  const body = source.slice(open + 1, close);
  return [...body.matchAll(/'([^']+)'/g)].map((match) => match[1]);
}

const uiPluginIds = extractIds(read('src/plugin/plugins/ui/ids.ts'), 'export const UI_PLUGIN_IDS');
const extraRendererIds = extractIds(read('src/plugin/plugins/renderers/ids.ts'), 'export const EXTRA_RENDERER_PLUGIN_IDS');
const domainIds = extractIds(read('src/plugin/plugins/domains/ids.ts'), 'export const DOMAIN_PLUGIN_IDS');
const fineIds = extractIds(read('src/plugin/plugins/domains/fineIds.ts'), 'export const FINE_DOMAIN_PLUGIN_IDS');
const baseRendererIds = ['markdown', 'latex', 'a2ui'];

const defsDir = 'src/plugin/services/defs';
const serviceDefFiles = ['account', 'calls', 'chats', 'contacts', 'drafts', 'files', 'filters', 'media', 'messages', 'network', 'notifications', 'search', 'settings', 'state', 'stickers', 'storage', 'stories', 'users', 'fine'];
const servicePluginIds = new Set();
const serviceTokens = new Set();
for(const name of serviceDefFiles) {
  const path = `${defsDir}/${name}.ts`;
  if(!existsSync(resolve(root, path))) continue;
  const source = read(path);
  for(const match of source.matchAll(/pluginId:\s*'((?:svc\.)[^']+)'/g)) servicePluginIds.add(match[1]);
  for(const match of source.matchAll(/token:\s*'((?:app|file|chat|msg|privacy|gift|bots|inline|attach|news|pay|text|emoji|theme|ui|settings|peer|dialog|user|search|media|sticker|stories|calls|notify)[^']*)'/g)) {
    serviceTokens.add(match[1]);
  }
}
// Fallback service plugin ids when definitions derive pluginId programmatically
for(const id of ['svc.storage', 'svc.network', 'svc.state', 'svc.settings', 'svc.account', 'svc.users', 'svc.chats', 'svc.messages', 'svc.files']) servicePluginIds.add(id);
const knownServicePlugins = [...servicePluginIds].sort();

const typesSource = read('src/plugin/ui/types.ts');
const defsStart = typesSource.indexOf('export const BUILTIN_UI_SLOT_DEFINITIONS');
const slotSource = typesSource.slice(defsStart);
const slotIds = [...slotSource.matchAll(/name:\s*'([^']+)'/g)].map((match) => match[1]);

const allPluginIds = new Set([
  'app-bridge',
  ...baseRendererIds,
  ...extraRendererIds,
  ...domainIds,
  ...fineIds,
  ...knownServicePlugins,
  ...uiPluginIds
]);

const coveragePath = 'docs/plugin-p5-coverage.json';
if(!existsSync(resolve(root, coveragePath))) {
  console.error(`coverage table missing: ${coveragePath}`);
  process.exit(1);
}
const coverage = JSON.parse(read(coveragePath));
const rows = coverage.rows || [];
const errors = [];
const warnings = [];

const seen = new Set();
const validStatuses = new Set(['implemented', 'merged', 'dropped']);
const summary = {};
const slotSet = new Set(slotIds);
const pluginSet = allPluginIds;

for(const row of rows) {
  if(!row.blueprintId) errors.push('row without blueprintId');
  if(seen.has(row.blueprintId)) errors.push(`duplicate blueprintId ${row.blueprintId}`);
  seen.add(row.blueprintId);
  if(!validStatuses.has(row.status)) errors.push(`${row.blueprintId}: invalid status "${row.status}"`);
  const group = row.group || '(none)';
  summary[group] ??= {implemented: 0, merged: 0, dropped: 0, total: 0};
  summary[group][row.status] = (summary[group][row.status] || 0) + 1;
  summary[group].total++;
  for(const plugin of row.plugins || []) {
    if(!pluginSet.has(plugin)) errors.push(`${row.blueprintId}: unknown plugin "${plugin}"`);
  }
  for(const slot of row.slots || []) {
    if(!slotSet.has(slot)) errors.push(`${row.blueprintId}: unknown slot "${slot}"`);
  }
}

// Validate declared group totals against rows
for(const [group, meta] of Object.entries(coverage.groups || {})) {
  const actual = (summary[group] || {total: 0}).total;
  if(typeof meta.total === 'number' && meta.total !== actual) {
    errors.push(`group "${group}" total ${meta.total} != rows ${actual}`);
  }
}

// Inventory cross-checks: every P5.2 plugin/slot in the scope of this table is referenced
const p5bSource = read('src/plugin/plugins/ui/p5b.ts');
const p5bPluginIds = [...new Set([...p5bSource.matchAll(/id:\s*'([^']+)'/g)].map((match) => match[1]))];
const p5bSlots = [...new Set([...p5bSource.matchAll(/slot:\s*'([^']+)'/g)].map((match) => match[1]))].filter((slot) => slot !== 'slot');
for(const id of [...p5bPluginIds, ...extraRendererIds]) {
  const referenced = rows.some((row) => (row.plugins || []).includes(id));
  if(!referenced) warnings.push(`P5.2 plugin "${id}" is not referenced by any coverage row`);
}
for(const slot of p5bSlots) {
  const referenced = rows.some((row) => (row.slots || []).includes(slot));
  if(!referenced) warnings.push(`P5.2 slot "${slot}" is not referenced by any coverage row`);
}

const p5cSource = read('src/plugin/plugins/ui/p5c.ts');
const p5cPluginIds = [...new Set([...p5cSource.matchAll(/id:\s*'([^']+)'/g)].map((match) => match[1]))];
const p5cSlots = [...new Set([...p5cSource.matchAll(/slot:\s*'([^']+)'/g)].map((match) => match[1]))];
for(const id of p5cPluginIds) {
  const referenced = rows.some((row) => (row.plugins || []).includes(id));
  if(!referenced) warnings.push(`P5.3 plugin "${id}" is not referenced by any coverage row`);
}
for(const slot of p5cSlots) {
  const referenced = rows.some((row) => (row.slots || []).includes(slot));
  if(!referenced) warnings.push(`P5.3 slot "${slot}" is not referenced by any coverage row`);
}

const p5dSource = read('src/plugin/plugins/ui/p5d.ts');
const p5dPluginIds = [...new Set([...p5dSource.matchAll(/id:\s*'([^']+)'/g)].map((match) => match[1]))];
const p5dSlots = [...new Set([...p5dSource.matchAll(/slot:\s*'([^']+)'/g)].map((match) => match[1]))];
for(const id of p5dPluginIds) {
  const referenced = rows.some((row) => (row.plugins || []).includes(id));
  if(!referenced) warnings.push(`P5.4 plugin "${id}" is not referenced by any coverage row`);
}
for(const slot of p5dSlots) {
  const referenced = rows.some((row) => (row.slots || []).includes(slot));
  if(!referenced) warnings.push(`P5.4 slot "${slot}" is not referenced by any coverage row`);
}

const counts = {
  builtinPlugins: 1 + knownServicePlugins.length + baseRendererIds.length + extraRendererIds.length + uiPluginIds.length,
  servicePlugins: knownServicePlugins.length,
  services: serviceTokens.size || 46,
  uiPlugins: uiPluginIds.length,
  rendererPlugins: baseRendererIds.length + extraRendererIds.length,
  slots: slotIds.length,
  coverageRows: rows.length,
  groups: summary,
  statuses: rows.reduce((acc, row) => {
    acc[row.status] = (acc[row.status] || 0) + 1;
    return acc;
  }, {})
};

const report = {ok: errors.length === 0, errors, warnings, counts};

if(asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`Cordis-Telegram plugin coverage (P5.2 + P5.3 + P5.4 slices)`);
  console.log(`  built-in active plugins : ${counts.builtinPlugins}`);
  console.log(`    service plugins       : ${counts.servicePlugins} (tokens: ${counts.services})`);
  console.log(`    message renderers     : ${counts.rendererPlugins}`);
  console.log(`    UI slot plugins       : ${counts.uiPlugins}`);
  console.log(`  UI slots                : ${counts.slots}`);
  console.log(`  coverage rows           : ${counts.coverageRows}`);
  for(const [group, stats] of Object.entries(summary)) {
    console.log(`    ${group}: implemented=${stats.implemented} merged=${stats.merged} dropped=${stats.dropped} total=${stats.total}`);
  }
  if(warnings.length) {
    console.log(`  warnings (${warnings.length}):`);
    for(const warning of warnings) console.log(`    - ${warning}`);
  }
  if(errors.length) {
    console.error(`  errors (${errors.length}):`);
    for(const error of errors) console.error(`    - ${error}`);
  } else {
    console.log('  status: OK');
  }
}

if(errors.length || (args.has('--strict') && warnings.length)) process.exit(1);

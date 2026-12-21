#!/usr/bin/env node
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {isAbsolute, join, relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parse} from 'parse5';
import {compileInlineScript} from './inline-scripts-plugin.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const commit = '831bf7d451d11baac6194ca4e9dd87d9a89d13e0';
const jsonPath = 'docs/plugin-p6-a-shell.json';
const mdPath = 'docs/plugin-p6-a-shell.md';
const budget = 500;
const read = path => readFileSync(join(root, path), 'utf8');
const allLines = s => s ? s.split('\n').length - Number(s.endsWith('\n')) : 0;
const metric = s => ({lines:allLines(s), bytes:Buffer.byteLength(s)});
const legacy = ['src/index.ts','src/plugin/boot.ts','src/plugin/index.ts','src/plugin/runtime.ts','src/plugin/hostLike.ts'];
const additions = {
  'src/pages/bootstrapIm.ts':'start-only authenticated app bootstrap with product behavior',
  'src/helpers/dom/previewUnfreeze.ts':'early preview timer patch with inline Blob worker',
  'src/helpers/dom/previewRaf.ts':'early preview RAF shim',
  'src/lib/mainWorker/startMainWorker.ts':'starts dedicated/shared MTProto worker during module evaluation',
  'src/lib/mainWorker/index.worker.ts':'early concrete main worker entry (not its transitive application graph)'
};

function htmlEvidence(html, managed) {
  const nodes = [];
  const assets = [];
  const resourceAttrs = {script:['src','data-inline'], link:['href'], img:['src'], source:['src'], iframe:['src'], video:['src','poster'], audio:['src'], input:['src'], object:['data'], embed:['src']};
  function visit(node) {
    if(node.tagName === 'script' || node.tagName === 'style') nodes.push(node);
    const attributes = Object.fromEntries((node.attrs ?? []).map(({name,value}) => [name,value]));
    let selected = resourceAttrs[node.tagName] ?? [];
    if(node.tagName === 'meta' && ['og:image','twitter:image','msapplication-TileImage','msapplication-config'].includes(attributes.property ?? attributes.name)) selected = ['content'];
    for(const attr of selected) {
      const url = attributes[attr]?.trim();
      if(!url || /^(?:[a-z][a-z+.-]*:|\/\/|#|\{\{)/i.test(url)) continue;
      const target = decodeURIComponent(url.split(/[?#]/)[0]).replace(/^\/?(?:\.\/)?/, '');
      const path = [target, `public/${target}`].find(candidate => managed.has(candidate) && existsSync(join(root,candidate)));
      if(!path) throw Error(`index.html:${node.sourceCodeLocation.startLine} [ghost-resource] ${node.tagName}.${attr}=${url} (no managed local file)`);
      assets.push({attribute:`${node.tagName}.${attr}`, url, path, line:node.sourceCodeLocation.startLine});
    }
    for(const child of node.childNodes ?? []) visit(child);
  }
  visit(parse(html, {sourceCodeLocationInfo:true}));
  const scriptsAndStyles = nodes.map(n => {
    const at = n.sourceCodeLocation;
    const {type, src, 'data-inline':input} = Object.fromEntries(n.attrs.map(({name,value}) => [name,value]));
    const kind = n.tagName === 'style' ? 'css' : input ? 'generated-inline' : src ? 'external' : (!type || ['module','text/javascript','application/javascript'].includes(type)) ? 'inline' : 'nonExecutable';
    const raw = at.endTag ? html.slice(at.startTag.endOffset, at.endTag.startOffset) : '';
    const atOwnLine = /\r?\n[\t ]*$/.test(raw);
    // Skip the opening newline and indentation preceding the closing tag. Do not drop internal blank lines/comments.
    let text = atOwnLine ? raw.replace(/\r?\n[\t ]*$/, '\n') : raw;
    text = text.replace(/^\r?\n/, '');
    return {kind, line:at.startLine, lastLine:at.endLine, ...(src && {src}), ...(input && {input}), ...metric(text)};
  });
  return {scriptsAndStyles, assets};
}

async function measure() {
  const managed = new Set(execFileSync('git', ['ls-files','-z'], {cwd:root, encoding:'utf8'}).split('\0').filter(Boolean));
  const all = existsSync(join(root,'src/shell')) ? execFileSync('git', ['ls-files','-z','--cached','--others','--exclude-standard','--','src/shell/'], {cwd:root, encoding:'utf8'}).split('\0').filter(Boolean) : [];
  const html = read('index.html');
  const {scriptsAndStyles:htmlEntries,assets} = htmlEvidence(html, managed);
  const names = new Map(legacy.map(path => [path, new Set(['P5 five-file continuity'])]));
  const add = (path, reason) => {
    if(!names.has(path)) names.set(path, new Set());
    names.get(path).add(reason);
  };
  for(const [path,reason] of Object.entries(additions)) add(path, reason);
  for(const path of all.filter(path => /\.[cm]?[jt]sx?$/.test(path) && !/\.d\.[cm]?ts$/.test(path))) add(path, 'src/shell executable implementation');
  const inputsByEntry = [];
  for(const {input} of htmlEntries.filter(e => e.kind === 'generated-inline')) {
    if(isAbsolute(input) || input.split('/').includes('..')) throw Error(`inline input escapes repository: ${input}`);
    const inputs = new Set();
    const generated = await compileInlineScript(input, {rootDir:root, minify:true, devVersion:'', testDc:false}, inputs);
    const sourceFiles = [...inputs].map(path => relative(root, path)).sort();
    for(const path of sourceFiles) {
      if(path === '..' || path.startsWith('../')) throw Error(`esbuild inline input escapes repository: ${path}`);
      add(path, `esbuild inline input: ${input}`);
    }
    inputsByEntry.push({entry:input, inputs:sourceFiles, outputBytes:Buffer.byteLength(generated)});
  }
  const files = [...names].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(([path,reasons]) => ({path,...metric(read(path)),reasons:[...reasons].sort()}));
  const fileLines = files.reduce((n,f) => n + f.lines, 0);
  const inlineLines = htmlEntries.filter(e => e.kind === 'inline').reduce((n,e) => n + e.lines, 0);
  const lines = fileLines + inlineLines;
  const original = JSON.parse(read('docs/plugin-p5-shell-scan.json')).shell;
  return {schemaVersion:1, commit, budget, fileLines, inlineLines, lines, overBudget:Math.max(0,lines-budget), files,
    historicalP5:{lines:original.lines, files:original.fileList, currentSameFiveLines:files.filter(f => legacy.includes(f.path)).reduce((n,f) => n + f.lines, 0)},
    html:{path:'index.html', ...metric(html), entries:htmlEntries, localAssetRefs:assets}, inline:{generator:'scripts/inline-scripts-plugin.ts', profile:{minify:true, testDc:false, devVersion:''}, inputsByEntry}};
}

function markdown(report) {
  const {lines, overBudget, fileLines, files, inlineLines, historicalP5, inline, html} = report;
  return `# P6-A 功能口径启动壳\n\n冻结 \`${commit}\`；证据 JSON 同目录。**${lines} 物理行（超 ≤500 预算 ${overBudget}）**，其中 ${files.length} 份源码 ${fileLines} 行 + HTML 手写可执行内联 ${inlineLines} 行。只冻结债务，不等于通过终态预算。P5 历史五文件 ${historicalP5.lines} 行；原清单在冻结 SHA 重计 ${historicalP5.currentSameFiveLines} 行。\n\n- 物理行含空行/注释；文件路径去重。含入口、boot、手写 facade、启动专用代码、提前创建的 worker 入口和实际 esbuild 内联输入。共享输入也保守计整文件，绝不把内联业务藏在生成 HTML 中。\n- \`index.html\` 全 HTML ${html.bytes} B / ${html.lines} 行，结构与 CSS 不计入手写 JS 行；内联样式 ${html.entries.filter(e=>e.kind==='css').reduce((s,e)=>s+e.bytes,0)} B。终态基础选择器白名单、UI/样式分离由 B/E 验。\n- 不是首屏 JS 完整闭包：例如主 worker 的协议/manager 实现和后续业务 chunk 不计入壳行；另见文件清单、AST 边界与云产物报告。组件、声明、供应商、生成物不混作 59 万业务行。\n- A 只调用现有内联 esbuild 辅助函数（两个很小的输入），不跑 Vite 构建，也不写 dist。\n\n| 计入文件 | 物理行 | 字节 | 原因 |\n|---|---:|---:|---|\n${files.map(f => `| \`${f.path}\` | ${f.lines} | ${f.bytes} | ${f.reasons.join('；')} |`).join('\n')}\n\n## 实测 esbuild \`metafile.inputs\`\n\n${inline.inputsByEntry.map(e=>`- \`${e.entry}\`：生成 ${e.outputBytes} B；${e.inputs.map(p=>`\`${p}\``).join('、')}`).join('\n')}\n\n静态产物、worker/SW、widget-sandbox 虚拟入口及设置索引见 [文件清单](plugin-p6-a-files.json) 与 [云产物报告](plugin-p6-a-build-baseline.md)，不是允许未知业务进入内联的白名单。\n\n\`node scripts/p6-shell-scan.mjs --check\` 拒绝新增计入文件、任一文件增行、总行数/手写内联段增长或任一内联入口新增输入；不得以删其他文件抵销。批准的批次可更新基线，保留本 A 证据，不将替换等同于清债。\n`;
}

try {
  const result = await measure();
  const op = process.argv[2];
  if(op === '--update') {
    writeFileSync(join(root,jsonPath), JSON.stringify(result,null,2)+'\n');
    writeFileSync(join(root,mdPath), markdown(result));
  } else if(op === '--check') {
    const before = JSON.parse(read(jsonPath));
    if(before.commit !== commit || before.budget !== budget) throw Error('P6 shell baseline provenance mismatch');
    const errors = [];
    const old = new Map(before.files.map(f=>[f.path,f.lines]));
    for(const {path, lines} of result.files) {
      if(!old.has(path)) errors.push(`unregistered shell input: ${path}`);
      else if(lines > old.get(path)) errors.push(`${path}: lines ${old.get(path)} → ${lines}`);
    }
    for(const {entry,inputs} of result.inline.inputsByEntry) {
      const prior = before.inline.inputsByEntry.find(e=>e.entry===entry);
      if(!prior) errors.push(`unregistered esbuild inline entry: ${entry}`);
      else for(const path of inputs) if(!prior.inputs.includes(path)) errors.push(`${entry}: new esbuild inline input ${path}`);
    }
    const sites = baseline => baseline.html.localAssetRefs.map(({attribute,path}) => `${attribute} ${path}`);
    const knownAssets = new Set(sites(before));
    for(const site of sites(result)) if(!knownAssets.has(site)) errors.push(`index.html: unregistered local resource ${site}`);
    const oldInline = before.html.entries.filter(e=>e.kind==='inline');
    result.html.entries.filter(e=>e.kind==='inline').forEach((e,i)=>{
      const prev = oldInline[i];
      if(!prev || e.lines > prev.lines || e.bytes > prev.bytes) errors.push(`new/increased executable index.html inline script near line ${e.line}`);
    });
    if(result.lines > before.lines) errors.push(`shell total ${before.lines} → ${result.lines}`);
    if(errors.length) throw Error(errors.join('\n'));
  } else throw Error('usage: node scripts/p6-shell-scan.mjs --check | --update');
  console.log(`P6 shell: ${result.lines} physical lines (${result.overBudget} over ${budget}); P5 same five ${result.historicalP5.currentSameFiveLines} vs historical ${result.historicalP5.lines}`);
} catch(error) {
  console.error(`P6 shell: ${error.message}`);
  process.exitCode = 1;
}

/* MarkFlow end-to-end smoke test, run inside the real app main process.
 * Launch: npm run smoke  (electron . --smoke). Drives a real window: opens
 * docs, checks the virtualized DOM stays tiny, verifies lossless round-trips
 * and editing, measures large-file open time, and captures screenshots. */
'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const SHOTS = path.join(__dirname, 'shots');
const results = [];
let win = null;
function rec(name, ok, detail) { results.push({ name, ok: !!ok, detail }); console.log((ok ? '  PASS ' : '  FAIL ') + name + (detail !== undefined ? ' :: ' + JSON.stringify(detail) : '')); }
const run = (js) => win.webContents.executeJavaScript(js, true);
const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function shot(name) { try { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(SHOTS, name + '.png'), img.toPNG()); return name + '.png'; } catch (e) { return 'shot-error:' + e.message; } }
function makeDoc(bytes) {
  const unit = ['## Section heading', '', 'A paragraph of **prose** with a [link](https://e.com), some \u0060inline code\u0060 and a trailing clause that keeps the line a plausible length.', '',
    '- first bullet item', '- second bullet item', '  - a nested item', '', '\u0060\u0060\u0060js', 'const total = items.reduce((n, x) => n + x.value, 0);', '\u0060\u0060\u0060', '',
    '| column a | column b |', '|---|---|', '| value | value |', '', '> A quoted note spanning one line.', ''].join('\n');
  let s = ''; while (s.length < bytes) s += unit; return s;
}

async function runSmoke() {
  fs.mkdirSync(SHOTS, { recursive: true });
  win = new BrowserWindow({ width: 1200, height: 820, show: true, webPreferences: { preload: path.join(__dirname, '..', 'electron', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  win.webContents.on('console-message', (e, level, message, line, sourceId) => console.log('  [renderer] ' + message + ' (' + sourceId + ':' + line + ')'));
  win.webContents.on('did-fail-load', (e, code, desc, url) => console.log('  [did-fail-load] ' + code + ' ' + desc + ' ' + url));
  win.webContents.on('render-process-gone', (e, d) => console.log('  [gone] ' + JSON.stringify(d)));
  await win.loadFile(path.join(__dirname, '..', 'index.html'));
  for (let i = 0; i < 80; i++) { if (await run('!!window.__app')) break; await wait(60); }
  const diag = await run('({rs:document.readyState,mf:!!window.MF,pf:!!window.PF,katex:!!window.katex,app:!!window.__app})');
  console.log('  [diag] ' + JSON.stringify(diag));
  rec('app booted', await run('!!(window.__app && window.__app.virt)'));
  await wait(250); await shot('00-welcome');
  const welcomeBtns = await run('Array.from(document.querySelectorAll("#welcome [data-act]")).map(b=>b.getAttribute("data-act"))');
  rec('welcome has no stress button', welcomeBtns.indexOf('largeDemo') < 0, welcomeBtns);

  const demo = await run('(async()=>{await window.__app.openDemo();const a=window.__app;const h=a.dom.content.innerHTML;return {blocks:a.blocks.length,nodes:a.virt.nodes.size,roundTrip:a.serialize()===a.originalText,h1:h.indexOf("<h1")>=0,code:h.indexOf("mf-code-wrap")>=0,table:h.indexOf("mf-table")>=0,task:h.indexOf("mf-task")>=0};})()');
  rec('demo round-trip lossless', demo.roundTrip, demo);
  rec('demo WYSIWYG renders heading/code/table/task', demo.h1 && demo.code && demo.table && demo.task, demo);
  rec('demo DOM stays small', demo.nodes < 80, { nodes: demo.nodes });
  await wait(350); await shot('01-demo-light');
  await run('window.__app.setTheme("dark")'); await wait(250); await shot('02-demo-dark');
  await run('window.__app.setTheme("light")');

  for (const mb of [1, 5, 10]) {
    const text = makeDoc(mb * 1048576);
    await run('window.__text = ' + JSON.stringify(text) + '; true');
    const m = await run('(async()=>{const a=window.__app;await a.openText(window.__text,"stress-' + mb + 'MB.md",null);return {bytes:window.__text.length,blocks:a.blocks.length,nodes:a.virt.nodes.size,roundTrip:a.serialize()===window.__text,openMs:Math.round(a._lastOpenMs)};})()');
    rec(mb + 'MB opens (no ceiling)', m.blocks > 1000 && m.roundTrip, m);
    rec(mb + 'MB DOM stays small (<80 nodes)', m.nodes < 80, { nodes: m.nodes, blocks: m.blocks });
    rec(mb + 'MB open < 6000ms', m.openMs < 6000, { openMs: m.openMs });
    await wait(250);
    if (mb === 5) await shot('03-5MB-top');
    const sc = await run('(async()=>{const a=window.__app;const t0=performance.now();a.virt.scrollToIndex(Math.floor(a.blocks.length/2),"center");await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const midNodes=a.virt.nodes.size;a.virt.scrollToIndex(a.blocks.length-1,"center");await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return {midNodes,endNodes:a.virt.nodes.size,scrollMs:Math.round(performance.now()-t0),pct:Math.round(a.virt.progress()*100)};})()');
    rec(mb + 'MB scroll keeps DOM small', sc.midNodes < 80 && sc.endNodes < 80, sc);
    if (mb === 5) { await wait(200); await shot('04-5MB-bottom'); }
  }

  const edit = await run('(async()=>{const a=window.__app;await a.openDemo();let idx=a.blocks.findIndex(b=>b.type==="paragraph");const before=a.serialize();const oldRaw=a.blocks[idx].raw||a.li.sliceLines(a.blocks[idx].start,a.blocks[idx].end);a.applyEdit(idx,"EDITED_MARKER "+oldRaw);const after=a.serialize();const dirty=a.dirty;const has=after.indexOf("EDITED_MARKER")>=0;a.undo();const restored=a.serialize()===before;return {dirty,has,restored,blocks:a.blocks.length};})()');
  rec('edit marks dirty + splices', edit.dirty && edit.has, edit);
  rec('undo restores exactly', edit.restored, edit);

  const src = await run('(async()=>{const a=window.__app;a.setMode("source");const isSrc=a.dom.content.innerHTML.indexOf("mf-source")>=0;a.setMode("live");const isLive=a.dom.content.innerHTML.indexOf("mf-view")>=0;return {isSrc,isLive};})()');
  rec('source/live toggle', src.isSrc && src.isLive, src);

  await run('window.__app.openDemo()'); await wait(200);
  await run('(function(){var a=window.__app;var idx=a.blocks.findIndex(b=>b.type==="paragraph");a.virt.scrollToIndex(idx,"center");a.editor.enter(idx);return idx;})()');
  await wait(250); await shot('06-editing');
  await run('window.__app.editor.commit(false)');
  await run('window.__app.toggleOutline()'); await wait(250); await shot('07-outline');
  await run('window.__app.toggleOutline()');
  await run('window.__app.setMode("source")'); await wait(250); await shot('08-source');
  await run('window.__app.setMode("live")');
  const gfm = await run('(async()=>{const a=window.__app;await a.openDemo();const ti=a.blocks.findIndex(b=>b.type==="table");a.settings.tables=false;a.settings.tasks=false;a.virt.setDocument(a.li,a.blocks);a.virt.scrollToIndex(ti,"center");await new Promise(r=>setTimeout(r,250));const off=a.dom.content.innerHTML.indexOf("<table")<0 && a.dom.content.innerHTML.indexOf("mf-task")<0;a.settings.tables=true;a.settings.tasks=true;a.virt.setDocument(a.li,a.blocks);a.virt.scrollToIndex(ti,"center");await new Promise(r=>setTimeout(r,250));const on=a.dom.content.innerHTML.indexOf("<table")>=0;return {off,on,ti};})()');
  rec('individual table/task toggles work', gfm.off && gfm.on, gfm);
  await run('(function(){var a=window.__app;a.settings.tables=false;a.settings.tasks=false;a.virt.setDocument(a.li,a.blocks);var ti=a.blocks.findIndex(b=>b.type==="table");a.virt.scrollToIndex(ti,"center");return 1;})()'); await wait(250); await shot('10-gfm-off');
  await run('(function(){var a=window.__app;a.settings.tables=true;a.settings.tasks=true;a.virt.setDocument(a.li,a.blocks);return 1;})()');
  await run('window.__app.toggleSettings()'); await wait(250); await shot('11-settings');
  const extBoxes = await run('["set-tables","set-tasks","set-strike","set-autolink","set-mark","set-footnotes","set-math","set-frontmatter","set-html"].every(function(id){return !!document.getElementById(id);})');
  rec('settings exposes all extension toggles', extBoxes);
  await run('window.__app.toggleSettings()');
  for (const th of ['paper', 'terminal', 'newsprint', 'pastel', 'nord', 'ink']) {
    await run('window.__app.setTheme("' + th + '")'); await wait(250); await shot('theme-' + th);
  }
  await run('window.__app.setTheme("light")');
  const tlist = await run('Object.keys(window.__app.typoraThemes||{})');
  rec('typora themes loaded', tlist.length >= 5, tlist);
  const nightVars = await run('(function(){window.__app.setTheme("typora:night");var cs=getComputedStyle(document.documentElement);return {bg:cs.getPropertyValue("--bg").trim(),tok:cs.getPropertyValue("--tok-k").trim()};})()');
  rec('typora theme compiles to native vars', nightVars.bg === '#363B40' && nightVars.tok === '#C88FD0', nightVars);
  await wait(350); await shot('12-typora-night');
  await run('window.__app.setTheme("typora:github")'); await wait(350); await shot('13-typora-github');
  await run('window.__app.setTheme("light")');
  const mmd = await run('(async()=>{const a=window.__app;var nl=String.fromCharCode(10);var bt=String.fromCharCode(96);var md=["# 图","",bt+bt+bt+"mermaid","graph TD;A[开始]-->B[结束];",bt+bt+bt,""].join(nl);await a.openText(md,"m.md",null);await new Promise(r=>setTimeout(r,1200));return {svg:a.dom.content.innerHTML.indexOf("<svg")>=0};})()');
  rec('mermaid renders to svg', mmd.svg, mmd);
  await wait(200); await shot('14-mermaid');
  const srcTok = await run('(function(){var a=window.__app;a.setMode("source");var has=a.dom.content.innerHTML.indexOf("cm-s-typora-default")>=0 && a.dom.content.innerHTML.indexOf("cm-header")>=0;a.setMode("live");return has;})()');
  rec('source mode uses CodeMirror tokens', srcTok);
  const nb = await run('(function(){var a=window.__app;a.action("new");return {name:a.fileName,blocks:a.blocks.length,dirty:a.dirty};})()');
  rec('new file resets document', nb.name === '未命名.md' && !nb.dirty, nb);
  const wz = await run('(function(){var a=window.__app;var before=a.settings.fontSize;document.getElementById("scroller").dispatchEvent(new WheelEvent("wheel",{ctrlKey:true,deltaY:-120,bubbles:true,cancelable:true}));return {before:before,after:a.settings.fontSize};})()');
  rec('ctrl+wheel zooms text', wz.after === wz.before + 1, wz);
  const kb = await run('(function(){var a=window.__app;a.openDemo();var idx=a.blocks.findIndex(b=>b.type==="paragraph");a.virt.scrollToIndex(idx,"center");a.editor.enter(idx);document.dispatchEvent(new KeyboardEvent("keydown",{key:"b",code:"KeyB",ctrlKey:true,bubbles:true,cancelable:true}));var ta=a.virt.nodes.get(idx).querySelector(".mf-src");var has=ta.value.indexOf("**")>=0;a.editor.commit(true);return {has:has};})()');
  rec('ctrl+B wraps selection', kb.has, kb);
  const tb = await run('(function(){var a=window.__app;a.action("new");document.dispatchEvent(new KeyboardEvent("keydown",{key:"t",code:"KeyT",ctrlKey:true,bubbles:true,cancelable:true}));return {table:a.blocks.some(b=>b.type==="table")};})()');
  rec('ctrl+T inserts table', tb.table, tb);
  const tips = await run('(function(){var acts=["bold","italic","strike","code","link","h1","h6","list","olist","quote","table","codeblock","mathblock","mark","image"];var bad=acts.filter(function(a){var b=document.querySelector("[data-act="+a+"]");return !b||!/[（(](Ctrl|Alt)/.test(b.getAttribute("title")||"");});return {bad:bad};})()');
  rec('format buttons show name+shortcut tooltips', tips.bad.length === 0, tips);
  await run('window.__app.openDemo()'); await wait(300); await shot('05-final');

  const failed = results.filter(r => !r.ok);
  console.log('\n  SMOKE PASS ' + (results.length - failed.length) + '  FAIL ' + failed.length);
  fs.writeFileSync(path.join(SHOTS, 'results.json'), JSON.stringify({ pass: results.length - failed.length, fail: failed.length, results }, null, 2));
  await wait(200);
  app.exit(failed.length ? 1 : 0);
}

module.exports = { run: function () { runSmoke().catch(e => { console.error('SMOKE ERROR', e); try { fs.writeFileSync(path.join(SHOTS, 'error.txt'), String(e && e.stack || e)); } catch (_) {} app.exit(2); }); } };

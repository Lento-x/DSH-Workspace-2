/* MarkFlow - main-process IPC handlers (shared by app and smoke test).
 * File reading has NO size ceiling: a 50 MB file is read like a 5 KB one.
 * Writes are atomic (temp + rename) so a crash mid-save cannot corrupt a doc. */
'use strict';
const { ipcMain, dialog, shell, app, BrowserWindow } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');

let onRecentChange = null;
let trackRecent = true;
let katexCssPromise = null;

const MD_FILTERS = [
  { name: 'Markdown 文档', extensions: ['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdx', 'txt'] },
  { name: '所有文件', extensions: ['*'] }
];

function decodeBuffer(buf) {
  if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) return buf.slice(3).toString('utf8');
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) return buf.slice(2).toString('utf16le');
  if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) {
    const b = buf.slice(2); const sw = Buffer.alloc(b.length - (b.length % 2));
    for (let i = 0; i + 1 < b.length; i += 2) { sw[i] = b[i + 1]; sw[i + 1] = b[i]; }
    return sw.toString('utf16le');
  }
  return buf.toString('utf8');
}

async function readDoc(p) {
  const buf = await fsp.readFile(p);            // <- no maxSize check anywhere
  const text = decodeBuffer(buf);
  const st = await fsp.stat(p);
  return { path: p, name: path.basename(p), text, bytes: buf.length, mtime: st.mtimeMs };
}

async function atomicWrite(p, text) {
  const dir = path.dirname(p);
  const tmp = path.join(dir, '.' + path.basename(p) + '.tmp-' + process.pid + '-' + Date.now());
  try {
    await fsp.writeFile(tmp, text, 'utf8');
    await fsp.rename(tmp, p);
  } catch (e) {
    try { await fsp.unlink(tmp); } catch (_) {}
    throw e;
  }
  const st = await fsp.stat(p);
  return { bytes: Buffer.byteLength(text, 'utf8'), mtime: st.mtimeMs };
}

function recentFile() { return path.join(app.getPath('userData'), 'recent.json'); }
function getRecent() {
  try { const a = JSON.parse(fs.readFileSync(recentFile(), 'utf8')); return Array.isArray(a) ? a : []; }
  catch (_) { return []; }
}
function addRecent(p) {
  if (!p || !trackRecent) return getRecent();
  let a = getRecent().filter(x => x && x.path !== p);
  a.unshift({ path: p, name: path.basename(p), at: Date.now() });
  a = a.slice(0, 12);
  try { fs.mkdirSync(path.dirname(recentFile()), { recursive: true }); fs.writeFileSync(recentFile(), JSON.stringify(a)); } catch (_) {}
  if (onRecentChange) { try { onRecentChange(); } catch (_) {} }
  return a;
}

function win() { return BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null; }

async function prepareHtml(html) {
  if (!html || html.indexOf('<!-- MARKFLOW_KATEX -->') < 0) return html;
  if (!katexCssPromise) {
    katexCssPromise = (async () => {
      const base = path.join(__dirname, '..', 'node_modules', 'katex', 'dist');
      let css = await fsp.readFile(path.join(base, 'katex.min.css'), 'utf8');
      const matches = Array.from(css.matchAll(/url\((['"]?)(fonts\/[^)'"\s]+)\1\)/g));
      const seen = new Set();
      for (const m of matches) {
        if (seen.has(m[0])) continue;
        seen.add(m[0]);
        const data = await fsp.readFile(path.join(base, m[2]));
        const mime = /\.woff2$/i.test(m[2]) ? 'font/woff2' : /\.woff$/i.test(m[2]) ? 'font/woff' : 'font/ttf';
        css = css.split(m[0]).join('url(data:' + mime + ';base64,' + data.toString('base64') + ')');
      }
      return css;
    })().catch(e => { katexCssPromise = null; throw e; });
  }
  return html.replace('<!-- MARKFLOW_KATEX -->', '<style>' + await katexCssPromise + '</style>');
}

async function printHtml(html, title, toPdf, defaultName) {
  let outputPath = null;
  if (toPdf) {
    const res = await dialog.showSaveDialog(win(), {
      title: '导出 PDF', defaultPath: defaultName || (title || 'document') + '.pdf',
      filters: [{ name: 'PDF 文档', extensions: ['pdf'] }]
    });
    if (res.canceled || !res.filePath) return null;
    outputPath = res.filePath;
  }
  html = await prepareHtml(html);
  const tmp = path.join(os.tmpdir(), 'markflow-print-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(16).slice(2) + '.html');
  await fsp.writeFile(tmp, html, 'utf8');
  const w = new BrowserWindow({ show: false, webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false, sandbox: true } });
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  try {
    await w.loadFile(tmp);
    await w.webContents.executeJavaScript("Promise.race([Promise.all(Array.from(document.images).map(function(img){return img.complete?Promise.resolve():new Promise(function(r){img.addEventListener('load',r,{once:true});img.addEventListener('error',r,{once:true});});})),new Promise(function(r){setTimeout(r,5000);})])");
    if (toPdf) {
      const data = await w.webContents.printToPDF({ printBackground: true, pageSize: 'A4' });
      await fsp.writeFile(outputPath, data);
      return { path: outputPath, name: path.basename(outputPath), bytes: data.length };
    }
    return await new Promise((resolve, reject) => {
      w.webContents.print({ printBackground: true }, (success, reason) => {
        if (success || /cancel/i.test(reason || '')) resolve({ printed: success, cancelled: !success });
        else reject(new Error(reason || '打印失败'));
      });
    });
  } finally {
    try { w.destroy(); } catch (_) {}
    try { await fsp.unlink(tmp); } catch (_) {}
  }
}

function registerHandlers(options) {
  onRecentChange = options && options.onRecentChange;
  trackRecent = !options || options.trackRecent !== false;
  const handle = (ch, fn) => ipcMain.handle(ch, async (e, arg) => {
    try { return await fn(arg, e); }
    catch (err) { return { error: String(err && err.message || err) }; }
  });

  handle('doc:open', async (defaultPath) => {
    const r = await dialog.showOpenDialog(win(), {
      title: '打开 Markdown', defaultPath, filters: MD_FILTERS, properties: ['openFile']
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const doc = await readDoc(r.filePaths[0]); addRecent(doc.path); return doc;
  });
  handle('doc:read', async (p) => { const d = await readDoc(p); addRecent(p); return d; });
  handle('doc:save', async (a) => {
    if (a.expectedMtime != null && !a.force) {
      try {
        const st = await fsp.stat(a.path);
        if (Math.abs(st.mtimeMs - a.expectedMtime) > 0.5) return { code: 'external-modified', error: '文件已在其他程序中修改。', mtime: st.mtimeMs };
      } catch (err) {
        if (err && err.code === 'ENOENT') return { code: 'external-modified', error: '文件已被移动或删除。' };
        throw err;
      }
    }
    const r = await atomicWrite(a.path, a.text); addRecent(a.path); return Object.assign({ ok: true, path: a.path }, r);
  });
  handle('doc:saveAs', async (a) => {
    const r = await dialog.showSaveDialog(win(), { title: '另存为', defaultPath: a.defaultPath || a.defaultName || 'Untitled.md', filters: MD_FILTERS });
    if (r.canceled || !r.filePath) return null;
    const w = await atomicWrite(r.filePath, a.text); addRecent(r.filePath);
    return Object.assign({ path: r.filePath, name: path.basename(r.filePath) }, w);
  });
  handle('doc:export', async (a) => {
    const r = await dialog.showSaveDialog(win(), { title: '导出', defaultPath: a.defaultName || 'document.html', filters: a.filters || [{ name: 'HTML 网页', extensions: ['html'] }] });
    if (r.canceled || !r.filePath) return null;
    const html = await prepareHtml(a.text);
    await fsp.writeFile(r.filePath, html, 'utf8');
    return { path: r.filePath, name: path.basename(r.filePath), bytes: Buffer.byteLength(html, 'utf8') };
  });
  handle('doc:print', async (a) => printHtml(a.html, a.title, false));
  handle('doc:pdf', async (a) => printHtml(a.html, a.title, true, a.defaultName));
  handle('doc:stat', async (p) => { try { const st = await fsp.stat(p); return { exists: true, size: st.size, mtime: st.mtimeMs }; } catch (_) { return { exists: false }; } });
  handle('recent:get', async () => getRecent());
  handle('recent:clear', async () => { try { fs.unlinkSync(recentFile()); } catch (_) {} if (onRecentChange) onRecentChange(); return []; });
  handle('win:title', async (t) => { const w = win(); if (w) w.setTitle(t); return true; });
  handle('app:info', async () => ({ electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, platform: process.platform, version: app.getVersion() }));
  handle('app:dirty', async () => { const w = win(); if (!w) return false; try { return await w.webContents.executeJavaScript('!!(window.__app && window.__app.dirty)'); } catch (_) { return false; } });
  handle('typora:raw', async () => {
    const live = path.join(process.env.APPDATA || '', 'Typora', 'themes');
    const base = fs.existsSync(live) ? live : path.join(__dirname, '..', 'assets', 'typora-themes');
    const files = {};
    (function walk(dir, rel) {
      let ents = [];
      try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
      for (const e of ents) {
        const p = path.join(dir, e.name); const r = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) { if (e.name !== 'old-themes') walk(p, r); }
        else if (/\.css$/i.test(e.name)) { try { files[r] = fs.readFileSync(p, 'utf8'); } catch (_) {} }
      }
    })(base, '');
    return { base, files };
  });
  handle('shell:open', async (u) => { if (/^(https?:|mailto:)/i.test(u)) await shell.openExternal(u); return true; });
}

module.exports = { registerHandlers, getRecent };

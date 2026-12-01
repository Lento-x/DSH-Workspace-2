/* MarkFlow - main-process IPC handlers (shared by app and smoke test).
 * File reading has NO size ceiling: a 50 MB file is read like a 5 KB one.
 * Writes are atomic (temp + rename) so a crash mid-save cannot corrupt a doc. */
'use strict';
const { ipcMain, dialog, shell, app, BrowserWindow } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');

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
  await fsp.writeFile(tmp, text, 'utf8');
  try { await fsp.rename(tmp, p); }
  catch (e) { try { await fsp.unlink(tmp); } catch (_) {} throw e; }
  const st = await fsp.stat(p);
  return { bytes: Buffer.byteLength(text, 'utf8'), mtime: st.mtimeMs };
}

function recentFile() { return path.join(app.getPath('userData'), 'recent.json'); }
function getRecent() {
  try { const a = JSON.parse(fs.readFileSync(recentFile(), 'utf8')); return Array.isArray(a) ? a : []; }
  catch (_) { return []; }
}
function addRecent(p) {
  if (!p) return getRecent();
  let a = getRecent().filter(x => x && x.path !== p);
  a.unshift({ path: p, name: path.basename(p), at: Date.now() });
  a = a.slice(0, 12);
  try { fs.mkdirSync(path.dirname(recentFile()), { recursive: true }); fs.writeFileSync(recentFile(), JSON.stringify(a)); } catch (_) {}
  return a;
}

function win() { return BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null; }

async function printHtml(html, title, toPdf, defaultName) {
  const tmp = path.join(os.tmpdir(), 'markflow-print-' + Date.now() + '.html');
  await fsp.writeFile(tmp, html, 'utf8');
  const w = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  try {
    await w.loadFile(tmp);
    await new Promise(r => setTimeout(r, 250));
    if (toPdf) {
      const data = await w.webContents.printToPDF({ printBackground: true, pageSize: 'A4' });
      const res = await dialog.showSaveDialog(win(), {
        title: '导出 PDF', defaultPath: defaultName || (title || 'document') + '.pdf',
        filters: [{ name: 'PDF 文档', extensions: ['pdf'] }]
      });
      if (res.canceled || !res.filePath) return null;
      await fsp.writeFile(res.filePath, data);
      return { path: res.filePath, name: path.basename(res.filePath), bytes: data.length };
    }
    w.webContents.print({ printBackground: true }, () => {});
    await new Promise(r => setTimeout(r, 400));
    return { printed: true };
  } finally {
    try { w.destroy(); } catch (_) {}
    try { await fsp.unlink(tmp); } catch (_) {}
  }
}

function registerHandlers() {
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
  handle('doc:save', async (a) => { const r = await atomicWrite(a.path, a.text); addRecent(a.path); return Object.assign({ ok: true, path: a.path }, r); });
  handle('doc:saveAs', async (a) => {
    const r = await dialog.showSaveDialog(win(), { title: '另存为', defaultPath: a.defaultPath || a.defaultName || 'Untitled.md', filters: MD_FILTERS });
    if (r.canceled || !r.filePath) return null;
    const w = await atomicWrite(r.filePath, a.text); addRecent(r.filePath);
    return Object.assign({ path: r.filePath, name: path.basename(r.filePath) }, w);
  });
  handle('doc:export', async (a) => {
    const r = await dialog.showSaveDialog(win(), { title: '导出', defaultPath: a.defaultName || 'document.html', filters: a.filters || [{ name: 'HTML 网页', extensions: ['html'] }] });
    if (r.canceled || !r.filePath) return null;
    await fsp.writeFile(r.filePath, a.text, 'utf8');
    return { path: r.filePath, name: path.basename(r.filePath), bytes: Buffer.byteLength(a.text, 'utf8') };
  });
  handle('doc:print', async (a) => printHtml(a.html, a.title, false));
  handle('doc:pdf', async (a) => printHtml(a.html, a.title, true, a.defaultName));
  handle('doc:stat', async (p) => { try { const st = await fsp.stat(p); return { exists: true, size: st.size, mtime: st.mtimeMs }; } catch (_) { return { exists: false }; } });
  handle('recent:get', async () => getRecent());
  handle('recent:clear', async () => { try { fs.unlinkSync(recentFile()); } catch (_) {} return []; });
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

module.exports = { registerHandlers };

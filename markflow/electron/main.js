/* MarkFlow - Electron main process. */
'use strict';
if (process.env.ELECTRON_RUN_AS_NODE) {
  const { spawn } = require('child_process');
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(process.execPath, process.argv.slice(1), { stdio: 'inherit', env });
  child.on('exit', (code) => process.exit(code == null ? 0 : code));
  return;
}
const { app, BrowserWindow, Menu, shell, dialog, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { registerHandlers, getRecent } = require('./handlers');

let win = null;
let pendingOpenPath = null;
const isMac = process.platform === 'darwin';
const isSmoke = process.argv.includes('--smoke');
if (isSmoke) { app.commandLine.appendSwitch('no-sandbox'); app.commandLine.appendSwitch('disable-gpu'); }

function resolveArgPath(argv, cwd) {
  const f = (argv || []).slice(1).find(a => a && !a.startsWith('-') && /\.(md|markdown|mdown|mkd|mkdn|mdx|txt)$/i.test(a));
  if (!f) return null;
  try { return path.isAbsolute(f) ? f : path.resolve(cwd || process.cwd(), f); }
  catch (_) { return f; }
}

function winStateFile() { return path.join(app.getPath('userData'), 'window-state.json'); }
function loadWindowState() {
  const fallback = { width: 1240, height: 840 };
  try {
    const s = JSON.parse(fs.readFileSync(winStateFile(), 'utf8'));
    if (!s || typeof s !== 'object') return fallback;
    const width = Math.max(720, Number(s.width) || 1240);
    const height = Math.max(480, Number(s.height) || 840);
    const out = { width, height, maximized: !!s.maximized };
    if (Number.isFinite(s.x) && Number.isFinite(s.y)) {
      const displays = screen.getAllDisplays();
      const visible = displays.some(d => {
        const b = d.workArea || d.bounds;
        return s.x + width > b.x + 40 && s.x < b.x + b.width - 40 && s.y + height > b.y + 40 && s.y < b.y + b.height - 40;
      });
      if (visible) { out.x = Math.round(s.x); out.y = Math.round(s.y); }
    }
    return out;
  } catch (_) { return fallback; }
}
function saveWindowState(w) {
  if (!w || w.isDestroyed() || isSmoke) return;
  try {
    const maximized = w.isMaximized();
    const b = maximized ? (w._normalBounds || w.getNormalBounds()) : w.getBounds();
    fs.mkdirSync(path.dirname(winStateFile()), { recursive: true });
    fs.writeFileSync(winStateFile(), JSON.stringify({ x: b.x, y: b.y, width: b.width, height: b.height, maximized }));
  } catch (_) {}
}

app.on('open-file', (e, filePath) => {
  e.preventDefault();
  if (win && !win.isDestroyed() && !win.webContents.isLoading()) win.webContents.send('open-path', filePath);
  else pendingOpenPath = filePath;
});

const gotLock = isSmoke ? true : app.requestSingleInstanceLock();
if (!gotLock) { app.quit(); }
else {
  app.on('second-instance', (e, argv, workingDir) => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
    const f = resolveArgPath(argv, workingDir);
    if (f && win) win.webContents.send('open-path', f);
  });

  app.whenReady().then(() => {
    registerHandlers({ onRecentChange: buildMenu, trackRecent: !process.argv.includes('--smoke') });
    buildMenu();
    if (process.argv.includes('--smoke')) { require('../test/smoke').run(); return; }
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
}

app.on('window-all-closed', () => { if (!isMac) app.quit(); });

function createWindow() {
  const state = loadWindowState();
  const winOpts = {
    width: state.width, height: state.height, minWidth: 720, minHeight: 480,
    backgroundColor: '#ffffff', title: 'MarkFlow', show: false,
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false
    }
  };
  if (state.x !== undefined && state.y !== undefined) { winOpts.x = state.x; winOpts.y = state.y; }
  win = new BrowserWindow(winOpts);
  let allowClose = false, closePending = false, saveStateTimer = null;
  const scheduleStateSave = () => {
    if (!win || win.isDestroyed()) return;
    if (!win.isMaximized() && !win.isMinimized()) win._normalBounds = win.getBounds();
    clearTimeout(saveStateTimer);
    saveStateTimer = setTimeout(() => saveWindowState(win), 250);
  };
  win.on('resize', scheduleStateSave);
  win.on('move', scheduleStateSave);
  win.on('maximize', scheduleStateSave);
  win.on('unmaximize', scheduleStateSave);
  win.loadFile(path.join(__dirname, '..', 'index.html'));
  win.once('ready-to-show', () => {
    if (state.maximized) win.maximize();
    win.show();
  });
  win.webContents.once('did-finish-load', () => {
    const f = pendingOpenPath || resolveArgPath(process.argv, process.cwd());
    pendingOpenPath = null;
    if (f && win && !win.isDestroyed()) win.webContents.send('open-path', f);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    const current = win && win.webContents.getURL().split('#')[0];
    if (current && url.split('#')[0] === current) return;
    e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url);
  });
  win.on('close', async (e) => {
    saveWindowState(win);
    if (!win || allowClose) return;
    e.preventDefault();
    if (closePending) return;
    closePending = true;
    try {
      let dirty = false;
      try { dirty = await win.webContents.executeJavaScript('!!(window.__app && window.__app.dirty)'); } catch (_) {}
      if (!dirty) { allowClose = true; win.destroy(); return; }
      const r = await dialog.showMessageBox(win, {
        type: 'warning', buttons: ['保存', '放弃', '取消'], defaultId: 0, cancelId: 2,
        message: '文档有未保存的修改。', detail: '关闭前是否保存？'
      });
      if (r.response === 0) {
        const ok = await win.webContents.executeJavaScript('window.__app.save().then(ok=>ok===true,()=>false)');
        if (ok) {
          const dirtyAfterSave = await win.webContents.executeJavaScript('!!window.__app.dirty');
          if (!dirtyAfterSave) { allowClose = true; win.destroy(); }
        }
      } else if (r.response === 1) { allowClose = true; win.destroy(); }
    } finally { closePending = false; }
  });
  win.on('closed', () => { win = null; });
}

function send(action) { if (win) win.webContents.send('menu:action', { action }); }

function buildMenu() {
  const recent = getRecent();
  const recentSub = recent.length
    ? recent.map(r => ({ label: r.name, click: () => { if (win) win.webContents.send('open-path', r.path); } }))
        .concat([{ type: 'separator' }, { label: '清空最近', click: () => { try { fs.unlinkSync(path.join(app.getPath('userData'), 'recent.json')); } catch (_) {} buildMenu(); } }])
    : [{ label: '无最近文件', enabled: false }];

  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: '文件(&F)', submenu: [
        { label: '新建', accelerator: 'CmdOrCtrl+N', click: () => send('new') },
        { label: '打开…', accelerator: 'CmdOrCtrl+O', click: () => send('open') },
        { label: '打开文件夹…', accelerator: 'CmdOrCtrl+Shift+O', click: () => send('openFolder') },
        { label: '最近打开', submenu: recentSub },
        { type: 'separator' },
        { label: '保存', accelerator: 'CmdOrCtrl+S', click: () => send('save') },
        { label: '另存为…', accelerator: 'CmdOrCtrl+Shift+S', click: () => send('saveAs') },
        { label: '在文件夹中显示', click: () => send('revealInFolder') },
        { type: 'separator' },
        { label: '导出 HTML…', click: () => send('exportHtml') },
        { label: '导出 PDF…', click: () => send('exportPdf') },
        { label: '打印…', accelerator: 'CmdOrCtrl+P', click: () => send('print') },
        { label: '偏好设置…', accelerator: 'CmdOrCtrl+,', click: () => send('settings') },
        { type: 'separator' },
        { label: '打开演示', click: () => send('demo') },
        { label: '大文件压力测试（5MB）', click: () => send('largeDemo') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { label: '退出', accelerator: 'CmdOrCtrl+Q', click: () => { app.quit(); } }
      ]
    },
    {
      label: '编辑(&E)', submenu: [
        { label: '撤销', accelerator: 'CmdOrCtrl+Z', click: () => send('undo') },
        { label: '重做', accelerator: 'CmdOrCtrl+Shift+Z', click: () => send('redo') },
        { type: 'separator' },
        { label: '剪切', role: 'cut' },
        { label: '复制', role: 'copy' },
        { label: '复制为 Markdown', accelerator: 'CmdOrCtrl+Shift+C', click: () => send('copyMarkdown') },
        { label: '粘贴', role: 'paste' },
        { label: '粘贴为纯文本', accelerator: 'CmdOrCtrl+Shift+V', click: () => send('pastePlain') },
        { label: '全选', role: 'selectAll' },
        { type: 'separator' },
        { label: '查找…', accelerator: 'CmdOrCtrl+F', click: () => send('find') },
        { label: '替换…', accelerator: 'CmdOrCtrl+H', click: () => send('replace') }
      ]
    },
    {
      label: '段落(&P)', submenu: [
        { label: '一级标题', accelerator: 'CmdOrCtrl+1', click: () => send('h1') },
        { label: '二级标题', accelerator: 'CmdOrCtrl+2', click: () => send('h2') },
        { label: '三级标题', accelerator: 'CmdOrCtrl+3', click: () => send('h3') },
        { label: '四级标题', accelerator: 'CmdOrCtrl+4', click: () => send('h4') },
        { label: '五级标题', accelerator: 'CmdOrCtrl+5', click: () => send('h5') },
        { label: '六级标题', accelerator: 'CmdOrCtrl+6', click: () => send('h6') },
        { label: '普通段落', click: () => send('paragraph') },
        { type: 'separator' },
        { label: '表格', accelerator: 'CmdOrCtrl+T', click: () => send('table') },
        { label: '代码块', accelerator: 'CmdOrCtrl+Shift+K', click: () => send('codeblock') },
        { label: '数学公式块', accelerator: 'CmdOrCtrl+Shift+M', click: () => send('mathblock') },
        { label: '引用', accelerator: 'CmdOrCtrl+Shift+Q', click: () => send('quote') },
        { type: 'separator' },
        { label: '有序列表', accelerator: 'CmdOrCtrl+Shift+[', click: () => send('olist') },
        { label: '无序列表', accelerator: 'CmdOrCtrl+Shift+]', click: () => send('list') },
        { label: '任务列表', click: () => send('tasklist') },
        { type: 'separator' },
        { label: '水平分割线', click: () => send('hr') }
      ]
    },
    {
      label: '格式(&O)', submenu: [
        { label: '加粗', accelerator: 'CmdOrCtrl+B', click: () => send('bold') },
        { label: '斜体', accelerator: 'CmdOrCtrl+I', click: () => send('italic') },
        { label: '下划线', accelerator: 'CmdOrCtrl+U', click: () => send('underline') },
        { label: '行内代码', accelerator: 'CmdOrCtrl+Shift+`', click: () => send('code') },
        { label: '删除线', accelerator: 'Alt+Shift+5', click: () => send('strike') },
        { label: '高亮', accelerator: 'CmdOrCtrl+Shift+H', click: () => send('mark') },
        { type: 'separator' },
        { label: '超链接', accelerator: 'CmdOrCtrl+K', click: () => send('link') },
        { label: '图像', accelerator: 'CmdOrCtrl+Shift+I', click: () => send('image') }
      ]
    },
    {
      label: '视图(&V)', submenu: [
        { label: '显示 / 隐藏侧边栏', accelerator: 'CmdOrCtrl+\\', click: () => send('toggleOutline') },
        { label: '大纲视图', accelerator: 'CmdOrCtrl+Shift+1', click: () => send('outlineTab') },
        { label: '文件列表视图', accelerator: 'CmdOrCtrl+Shift+2', click: () => send('filesTab') },
        { label: '显示 / 隐藏顶部工具栏', click: () => send('toggleToolbar') },
        { type: 'separator' },
        { label: '源代码模式', accelerator: 'CmdOrCtrl+/', click: () => send('toggleSource') },
        { label: '专注模式', accelerator: 'F8', click: () => send('toggleFocus') },
        { label: '打字机模式', accelerator: 'F9', click: () => send('toggleTypewriter') },
        { type: 'separator' },
        { label: '选择主题…', accelerator: 'CmdOrCtrl+Shift+L', click: () => send('toggleTheme') },
        { label: '放大', accelerator: 'CmdOrCtrl+Plus', click: () => send('zoomIn') },
        { label: '缩小', accelerator: 'CmdOrCtrl+-', click: () => send('zoomOut') },
        { label: '实际大小', accelerator: 'CmdOrCtrl+0', click: () => send('zoomReset') },
        { type: 'separator' },
        { label: '重新加载', accelerator: 'CmdOrCtrl+R', click: () => send('reload') },
        { label: '开发者工具', role: 'toggleDevTools' }
      ]
    },
    {
      label: '帮助(&H)', submenu: [
        { label: '操作指南与快捷键…', accelerator: 'F1', click: () => send('help') },
        { type: 'separator' },
        { label: '关于 MarkFlow', click: () => send('about') },
        { label: '大文件设计说明', click: () => send('aboutLarge') }
      ]
    }
  ];
  try { Menu.setApplicationMenu(Menu.buildFromTemplate(template)); }
  catch (e) { console.log('MENU_FALLBACK ' + e.message); Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: '文件(&F)', submenu: [{ label: '打开…', click: () => send('open') }, { label: '保存', click: () => send('save') }, { label: '退出', click: () => { app.quit(); } }] }])); }
}


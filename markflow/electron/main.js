/* MarkFlow - Electron main process. */
'use strict';
const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { registerHandlers, getRecent } = require('./handlers');

let win = null;
const isMac = process.platform === 'darwin';
if (process.argv.includes('--smoke')) { app.commandLine.appendSwitch('no-sandbox'); app.commandLine.appendSwitch('disable-gpu'); }

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) { app.quit(); }
else {
  app.on('second-instance', (e, argv) => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
    const f = argv.slice(1).find(a => /\.(md|markdown|mdown|mkd|mdx|txt)$/i.test(a));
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
  win = new BrowserWindow({
    width: 1240, height: 840, minWidth: 720, minHeight: 480,
    backgroundColor: '#ffffff', title: 'MarkFlow', show: false,
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false
    }
  });
  let allowClose = false, closePending = false;
  win.loadFile(path.join(__dirname, '..', 'index.html'));
  win.once('ready-to-show', () => {
    win.show();
    const f = process.argv.slice(1).find(a => /\.(md|markdown|mdown|mkd|mdx|txt)$/i.test(a) && !a.startsWith('-'));
    if (f) win.webContents.send('open-path', f);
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
        { label: '最近打开', submenu: recentSub },
        { type: 'separator' },
        { label: '保存', accelerator: 'CmdOrCtrl+S', click: () => send('save') },
        { label: '另存为…', accelerator: 'CmdOrCtrl+Shift+S', click: () => send('saveAs') },
        { type: 'separator' },
        { label: '导出 HTML…', click: () => send('exportHtml') },
        { label: '导出 PDF…', click: () => send('exportPdf') },
        { label: '打印…', accelerator: 'CmdOrCtrl+P', click: () => send('print') },
        { label: '偏好设置…', click: () => send('settings') },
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
        { label: '剪切', role: 'cut' }, { label: '复制', role: 'copy' }, { label: '粘贴', role: 'paste' }, { label: '全选', role: 'selectAll' },
        { type: 'separator' },
        { label: '查找…', accelerator: 'CmdOrCtrl+F', click: () => send('find') }
      ]
    },
    {
      label: '视图(&V)', submenu: [
        { label: '源码 / 实时切换', click: () => send('toggleSource') },
        { label: '大纲开关', click: () => send('toggleOutline') },
        { label: '选择主题…', accelerator: 'CmdOrCtrl+Shift+L', click: () => send('toggleTheme') },
        { type: 'separator' },
        { label: '放大', accelerator: 'CmdOrCtrl+Plus', click: () => send('zoomIn') },
        { label: '缩小', accelerator: 'CmdOrCtrl+-', click: () => send('zoomOut') },
        { label: '重置缩放', accelerator: 'CmdOrCtrl+0', click: () => send('zoomReset') },
        { type: 'separator' },
        { label: '重新加载', accelerator: 'CmdOrCtrl+R', click: () => send('reload') }, { label: '开发者工具', role: 'toggleDevTools' }
      ]
    },
    {
      label: '帮助(&H)', submenu: [
        { label: '关于 MarkFlow', click: () => send('about') },
        { label: '大文件设计说明', click: () => send('aboutLarge') }
      ]
    }
  ];
  try { Menu.setApplicationMenu(Menu.buildFromTemplate(template)); }
  catch (e) { console.log('MENU_FALLBACK ' + e.message); Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: '文件(&F)', submenu: [{ label: '打开…', click: () => send('open') }, { label: '保存', click: () => send('save') }, { label: '退出', click: () => { app.quit(); } }] }])); }
}


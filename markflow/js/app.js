/* MarkFlow - application controller.
 * Wires the block lexer, Fenwick virtualizer and WYSIWYG editor into a
 * Typora-like app. The document model is a list of blocks over an immutable
 * original text: untouched blocks index the original, edited blocks carry
 * their own raw source, so an edit is O(block) and a save is a concatenation. */
(function (global) {
  'use strict';
  var MF = global.MF;
  var PF = global.PF;
  function byId(id) { return document.getElementById(id); }

  var DEFAULTS = { fontSize: 16, lineWidth: 860, clickMode: 'single', tables: true, tasks: true, strike: true, autolink: true, mark: true, footnotes: true, math: true, frontmatter: true, html: true, sanitize: true, theme: 'light' };

  var DEMO_MD = [
    '# MarkFlow 演示文档', '',
    '一个 **所见即所得** 的 Markdown 阅读/编辑器，模仿 Typora，但 *不会* 因为文件变大而卡顿，也 **没有 2MB 打开上限**。', '',
    '> 点击任意段落即可编辑源码，移开光标立即渲染。试试点击这一段。', '',
    '## 行内样式', '',
    '支持 **粗体**、*斜体*、***粗斜体***、~~删除线~~、==高亮==、\u0060行内代码\u0060，以及 [链接](https://example.com) 和自动链接 https://example.com 。', '',
    '## 列表与任务', '',
    '- 第一项', '- 第二项', '  - 嵌套项', '- [ ] 待办事项（点击复选框可切换）', '- [x] 已完成事项', '',
    '1. 有序一', '2. 有序二', '3. 有序三', '',
    '## 代码块', '',
    '\u0060\u0060\u0060js', 'const total = items.reduce((n, x) => n + x.value, 0);', 'function greet(name) { return name.toUpperCase(); }', '\u0060\u0060\u0060', '',
    '## 表格', '',
    '| 功能 | Typora | MarkFlow |', '|:-----|:------:|---------:|', '| 所见即所得 | 支持 | 支持 |', '| 1MB 文件 | 卡顿 | 流畅 |', '| 2MB+ 文件 | 禁止打开 | 正常打开 |', '',
    '## 数学公式', '', '$$', 'e^{i\\pi} + 1 = 0', '$$', '', '行内公式 $E = mc^2$ 也支持。', '',
    '## 引用与分隔', '', '> 单层引用', '> > 嵌套引用', '', '---', '',
    '结束。试着打开一个 5MB 甚至 10MB 的文件看看流畅度。', ''
  ].join('\n');

  var EXPORT_CSS = 'body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",Roboto,Helvetica,Arial,sans-serif;line-height:1.75;color:#24292f;max-width:860px;margin:40px auto;padding:0 24px}h1,h2{border-bottom:1px solid #d0d7de;padding-bottom:.25em}h1{font-size:1.9em}h2{font-size:1.5em}h3{font-size:1.25em}code{font-family:Consolas,Menlo,monospace;background:#f6f8fa;border:1px solid #d0d7de;padding:.1em .38em;border-radius:5px;font-size:.88em}pre{background:#f6f8fa;border:1px solid #d0d7de;border-radius:9px;padding:13px 15px;overflow:auto}pre code{background:none;border:none;padding:0}blockquote{border-left:4px solid #0969da;margin:.7em 0;padding:.35em 1em;color:#57606a}table{border-collapse:collapse;width:100%}th,td{border:1px solid #d0d7de;padding:7px 13px}th{background:#eaeef2}img{max-width:100%}hr{border:none;border-top:1px solid #d0d7de;margin:1.6em 0}a{color:#0969da;text-decoration:none}mark{background:#fff8c5}.mf-code-bar{display:none}.mf-hash{display:none}.mf-task{margin-right:.5em}';

  function App() {
    this.li = new MF.LineIndex('');
    this.blocks = [];
    this.idIndex = new Map();
    this.originalText = '';
    this.filePath = null;
    this.fileName = '未命名.md';
    this.baseUrl = '';
    this.dirty = false;
    this.mode = 'live';
    this.settings = Object.assign({}, DEFAULTS);
    this.undoStack = [];
    this.redoStack = [];
    this.matches = [];
    this.matchPos = -1;
    this.outline = [];
    this._charCount = 0;
    this._wordCount = 0;
    this._lastOpenMs = 0;
    this.dom = {};
    this.virt = null;
    this.editor = null;
  }

  App.prototype.init = function () {
    var self = this, d = this.dom;
    d.scroller = byId('scroller'); d.content = byId('write'); d.welcome = byId('welcome');
    d.loading = byId('loading'); d.loadText = byId('load-text'); d.loadBar = byId('load-bar');
    d.outline = byId('outline'); d.outlineList = byId('outline-list');
    d.findbar = byId('findbar'); d.findInput = byId('find-input'); d.findCount = byId('find-count');
    d.settings = byId('settings'); d.toast = byId('toast');
    d.stFile = byId('st-file'); d.stPath = byId('st-path'); d.stMode = byId('st-mode');
    d.stBlocks = byId('st-blocks'); d.stChars = byId('st-chars'); d.stWords = byId('st-words');
    d.stRead = byId('st-read'); d.stScroll = byId('st-scroll'); d.dirtyDot = byId('dirty-dot');
    d.btnSource = byId('btn-source'); d.recentWrap = byId('recent-wrap'); d.recentList = byId('recent-list');

    this.content = d.content;
    this.loadSettings();
    this.applySettings();

    this.virt = new MF.Virtualizer({
      scroller: d.scroller, content: d.content,
      estimate: function (b, k) { return self.estimate(b, k); },
      create: function (b, i, el) { self.createBlock(b, i, el); },
      onRange: function () { self.updateScrollStatus(); },
      overscanTop: 8, overscanBottom: 12
    });
    this.editor = new MF.Editor(this);

    this.bindToolbar(); this.bindKeys(); this.bindDrop(); this.bindFind(); this.bindZoom();
    this.bindSettings(); this.bindPlatform();
    d.scroller.addEventListener('scroll', function () { self.updateScrollStatus(); }, { passive: true });
    d.outlineList.addEventListener('click', function (e) {
      var it = e.target.closest('.ol-item'); if (!it) return;
      var id = parseInt(it.getAttribute('data-id'), 10);
      var idx = self.indexOfId(id); if (idx < 0) return;
      self.virt.scrollToIndex(idx, 'start');
      var items = d.outlineList.querySelectorAll('.ol-item');
      for (var i = 0; i < items.length; i++) items[i].classList.toggle('active', items[i] === it);
    });
    d.recentList.addEventListener('click', function (e) {
      var li = e.target.closest('li[data-path]'); if (li) self.openPath(li.getAttribute('data-path'));
    });

    this.syncSettingsUI();
    if (global.mermaid) { try { global.mermaid.initialize({ startOnLoad: false, theme: 'default' }); } catch (e) {} }
    this.loadTyporaThemes();
    this.refreshRecent();
    this.updateStatus();
    this.updateTitle();
    global.__app = this;
  };

  /* ---------------- rendering ---------------- */
  App.prototype.renderOpts = function () {
    return { baseUrl: this.baseUrl, katex: this.settings.math && !!global.katex, sanitize: this.settings.sanitize !== false, tables: this.settings.tables !== false, tasks: this.settings.tasks !== false, strike: this.settings.strike !== false, autolink: this.settings.autolink !== false, mark: this.settings.mark !== false, footnotes: this.settings.footnotes !== false, math: this.settings.math !== false, frontmatter: this.settings.frontmatter !== false, html: this.settings.html !== false };
  };
  App.prototype.createBlock = function (b, i, el) {
    if (b.type === 'blank') { el.innerHTML = ''; return; }
    if (this.mode === 'source') { el.innerHTML = '<pre class="mf-source cm-s-typora-default">' + MF.highlightSource(MF.blockText(this.li, b)) + '</pre>'; return; }
    el.innerHTML = '<div class="mf-view">' + MF.renderBlock(this.li, b, this.renderOpts(), 0) + '</div>';
    if (b.type === 'code' && b.lang === 'mermaid') this.renderMermaid(el, b, i);
  };
  App.prototype.renderMermaid = function (el, b, i) {
    var self = this;
    var box = el.querySelector('.mf-mermaid'); if (!box || !global.mermaid) return;
    var lines = MF.blockLinesT(this.li, b);
    var end = lines.length; if (b.closed && end > 1) end--;
    var body = lines.slice(1, end).join('\n');
    global.mermaid.render('mmd-' + b.id + '-' + i, body).then(function (r) {
      box.innerHTML = r.svg; self.virt.invalidate(i);
    }).catch(function () { self.virt.invalidate(i); });
  };
  App.prototype.estimate = function (b) {
    if (b.type === 'blank') return 0;
    var fs = this.settings.fontSize, lh = fs * 1.75;
    var cpl = Math.max(20, Math.floor(Math.max(200, this.settings.lineWidth) / (fs * 0.52)));
    var len = MF.blockCharLen(this.li, b);
    var lines = Math.max(1, Math.ceil(len / cpl));
    switch (b.type) {
      case 'heading': return fs * (2.3 - (b.level || 1) * 0.2) + 20;
      case 'hr': return 30;
      case 'code': { var n = b.raw ? b.raw.split('\n').length : lines; return Math.max(46, n * (fs * 0.86 * 1.6) + 44); }
      case 'table': return lines * lh + 34;
      case 'math': return lines * lh + 24;
      case 'list': return lines * lh + 10;
      case 'quote': return lines * lh + 16;
      default: return lines * lh + 12;
    }
  };

  /* ---------------- document lifecycle ---------------- */
  App.prototype.rebuildIdIndex = function () { this.idIndex = new Map(); for (var i = 0; i < this.blocks.length; i++) this.idIndex.set(this.blocks[i].id, i); };
  App.prototype.indexOfId = function (id) { var i = this.idIndex.get(id); return i === undefined ? -1 : i; };
  App.prototype.computeBaseUrl = function (p) {
    if (!p || !PF.isElectron) return '';
    var norm = p.replace(/\\/g, '/'); var idx = norm.lastIndexOf('/');
    var dir = idx >= 0 ? norm.slice(0, idx + 1) : '';
    return dir ? 'file:///' + dir.replace(/^\/+/, '') : '';
  };

  App.prototype.openDoc = async function (doc) {
    if (!doc) return;
    if (doc.error) { this.hideLoading(); this.toast('打开失败: ' + doc.error); return; }
    var self = this;
    var text = doc.text || '';
    this.showLoading('正在打开 ' + (doc.name || '') + ' …', 0);
    var t0 = performance.now();
    var res;
    if (text.length > 500000) {
      res = await MF.lexChunked(text, function (p) { self.setLoadProgress(p); }, 20000);
    } else {
      res = MF.lex(text);
    }
    this.originalText = text;
    this.li = res.li; this.blocks = res.blocks;
    this.rebuildIdIndex();
    this.filePath = doc.path || null; this.fileName = doc.name || '未命名.md';
    this.baseUrl = this.computeBaseUrl(this.filePath);
    this.dirty = false; this.undoStack = []; this.redoStack = [];
    this.matches = []; this.matchPos = -1;
    this._lastOpenMs = performance.now() - t0;
    this.dom.scroller.scrollTop = 0;
    this.virt.setDocument(this.li, this.blocks);
    this.dom.welcome.classList.add('hidden');
    this.hideLoading();
    this.buildOutline();
    this.updateStatus(true);
    this.updateTitle();
    this.refreshRecent();
    this.toast('已打开 ' + this.fileName + ' · ' + this.blocks.length + ' 块 · ' + Math.round(this._lastOpenMs) + 'ms');
  };
  App.prototype.openText = function (text, name, path) { return this.openDoc({ text: text, name: name || '未命名.md', path: path || null, bytes: (text || '').length }); };
  App.prototype.openFileDialog = async function () { var doc = await PF.open(this.filePath || undefined); if (doc) await this.openDoc(doc); };
  App.prototype.openPath = async function (p) {
    if (!p) return;
    this.showLoading('正在打开…', 0);
    var doc = await PF.read(p);
    if (doc && !doc.error) await this.openDoc(doc);
    else { this.hideLoading(); this.toast('无法打开: ' + ((doc && doc.error) || p)); }
  };
  App.prototype.newFile = function () { if (this.editor.isEditing()) this.editor.commit(false); return this.openText('', '未命名.md', null); };
  App.prototype.zoomText = function (d) { var f = Math.min(32, Math.max(12, (this.settings.fontSize || 16) + d)); if (f === this.settings.fontSize) return; this.settings.fontSize = f; this.applySettings(); this.saveSettings(); this.syncSettingsUI(); this.virt.invalidateAll(); };
  App.prototype.bindZoom = function () { var self = this; document.addEventListener('wheel', function (e) { if (!e.ctrlKey) return; e.preventDefault(); self.zoomText(e.deltaY < 0 ? 1 : -1); }, { passive: false }); };
  App.prototype.openDemo = function () { return this.openText(DEMO_MD, 'demo.md', null); };
  App.prototype.openLargeDemo = function () {
    var unit = ['## 章节标题', '', '这是一个 **压力测试** 段落，包含 [链接](https://example.com)、\u0060行内代码\u0060 与一些中文文字，用来模拟真实文档的排版密度。', '',
      '- 列表项一', '- 列表项二', '  - 嵌套项', '', '\u0060\u0060\u0060js', 'const total = items.reduce((n, x) => n + x.value, 0);', '\u0060\u0060\u0060', '',
      '| 列 A | 列 B |', '|---|---|', '| 值 | 值 |', '', '> 一条引用说明。', ''].join('\n');
    var target = 5 * 1048576, s = '';
    while (s.length < target) s += unit;
    return this.openText(s, 'stress-5MB.md', null);
  };

  App.prototype.serialize = function () { var out = []; for (var i = 0; i < this.blocks.length; i++) out.push(MF.blockText(this.li, this.blocks[i])); return out.join(''); };

  App.prototype.save = async function () {
    var text = this.serialize();
    if (this.filePath) {
      var r = await PF.save(this.filePath, text);
      if (r && r.error) { this.toast('保存失败: ' + r.error); return false; }
      if (r) { this.dirty = false; this.updateTitle(); this.updateStatus(); this.toast('已保存 ' + this.fileName); return true; }
      return false;
    }
    return this.saveAs();
  };
  App.prototype.saveAs = async function () {
    var text = this.serialize();
    var r = await PF.saveAs(this.fileName, text, this.filePath || undefined);
    if (!r) return false;
    if (r.error) { this.toast('保存失败: ' + r.error); return false; }
    this.filePath = r.path; this.fileName = r.name; this.baseUrl = this.computeBaseUrl(r.path);
    this.dirty = false; this.updateTitle(); this.updateStatus(); this.refreshRecent(); this.toast('已保存 ' + r.name); return true;
  };

  /* ---------------- editing ---------------- */
  App.prototype.applyEdit = function (idx, newRaw) { this._splice(idx, newRaw, true); };
  App.prototype._splice = function (idx, newRaw, record) {
    var old = this.blocks[idx]; if (!old) return;
    var oldRaw = MF.blockRaw(this.li, old);
    if (oldRaw === newRaw) return;
    var nb = MF.relex(newRaw, old.start);
    if (!nb.length) nb = [{ id: old.id, type: 'blank', start: old.start, end: old.start + 1, raw: newRaw || '\n', html: null, height: -1, level: 0, text: null }];
    nb[0].id = old.id;
    if (record) { this.undoStack.push({ id: old.id, before: oldRaw, after: newRaw }); if (this.undoStack.length > 300) this.undoStack.shift(); this.redoStack.length = 0; }
    this.blocks.splice(idx, 1, ...nb);
    this.rebuildIdIndex();
    this.virt.setDocument(this.li, this.blocks);
    this.dirty = true;
    this.reportEdit(idx);
  };
  App.prototype.reportEdit = function () { this.updateTitle(); this.scheduleCounts(); this.scheduleOutline(); };
  App.prototype.undo = function () {
    if (this.editor.isEditing()) return false;
    var op = this.undoStack.pop(); if (!op) return false;
    var idx = this.indexOfId(op.id); if (idx < 0) return false;
    this._splice(idx, op.before, false); this.redoStack.push(op); return true;
  };
  App.prototype.redo = function () {
    if (this.editor.isEditing()) return false;
    var op = this.redoStack.pop(); if (!op) return false;
    var idx = this.indexOfId(op.id); if (idx < 0) return false;
    this._splice(idx, op.after, false); this.undoStack.push(op); return true;
  };
  App.prototype.insertBlock = function (raw) {
    if (!/\n$/.test(raw)) raw += '\n';
    var baseLine = this.blocks.length ? this.blocks[this.blocks.length - 1].end : 0;
    var last = this.blocks[this.blocks.length - 1];
    var needBlank = last && last.type !== 'blank' && !/^\n/.test(raw);
    var nb = MF.relex((needBlank ? '\n' : '') + raw, baseLine);
    if (!nb.length) return;
    var startIdx = this.blocks.length;
    this.blocks.push(...nb);
    this.rebuildIdIndex();
    this.virt.setDocument(this.li, this.blocks);
    this.dirty = true; this.reportEdit(startIdx);
    var firstIdx = this.indexOfId(nb[needBlank ? 1 : 0].id);
    if (firstIdx >= 0) { this.virt.scrollToIndex(firstIdx, 'center'); this.editor.enter(firstIdx); }
  };
  App.prototype.fmt = function (kind) {
    var ed = this.editor;
    if (ed.isEditing()) {
      if (kind === 'bold') ed.wrapSelection('**');
      else if (kind === 'italic') ed.wrapSelection('*');
      else if (kind === 'strike') ed.wrapSelection('~~');
      else if (kind === 'code') ed.wrapSelection('\u0060');
      else if (kind === 'link') ed.wrapSelection('[', '](https://)');
      return;
    }
    var T = { bold: '**粗体**', italic: '*斜体*', strike: '~~删除线~~', code: '\u0060代码\u0060', link: '[链接](https://example.com)',
      h1: '# 标题一', h2: '## 标题二', h3: '### 标题三', h4: '#### 标题四', h5: '##### 标题五', h6: '###### 标题六', mark: '==高亮==', list: '- 项目', olist: '1. 项目', quote: '> 引用', mathblock: '$$\n\n$$',
      table: '| 列1 | 列2 |\n|---|---|\n| a | b |', codeblock: '\u0060\u0060\u0060js\n\n\u0060\u0060\u0060', image: '![描述](https://)', hr: '---' };
    if (T[kind] != null) this.insertBlock(T[kind]);
  };

  /* ---------------- modes / theme / outline ---------------- */
  App.prototype.setMode = function (m) {
    if (this.mode === m) return;
    if (this.editor.isEditing()) this.editor.commit(false);
    this.mode = m;
    this.dom.btnSource.classList.toggle('active', m === 'source');
    this.dom.stMode.textContent = m === 'source' ? '源码' : '实时';
    this.virt.setDocument(this.li, this.blocks);
  };
  App.prototype.toggleSource = function () { this.setMode(this.mode === 'live' ? 'source' : 'live'); };
  App.prototype.setTheme = function (t) { if (this.editor.isEditing()) this.editor.commit(false); this.settings.theme = t; this.applyTheme(t); this.saveSettings(); this.syncSettingsUI(); this.virt.setDocument(this.li, this.blocks); };
  App.prototype.applyTheme = function (t) {
    var root = document.documentElement;
    if (this._themeKeys) { this._themeKeys.forEach(function (k) { root.style.removeProperty(k); }); this._themeKeys = null; }
    if (t && t.indexOf('typora:') === 0) {
      var vars = this.typoraThemes && this.typoraThemes[t.slice(7)];
      if (!vars) { root.setAttribute('data-theme', 'light'); return; }
      this._themeKeys = Object.keys(vars);
      for (var k in vars) root.style.setProperty(k, vars[k]);
      root.setAttribute('data-theme', 'typora');
      if (global.mermaid) { try { global.mermaid.initialize({ startOnLoad: false, theme: vars['--mermaid-theme'] || 'default' }); } catch (e) {} }
    } else {
      root.setAttribute('data-theme', t);
      if (global.mermaid) { try { global.mermaid.initialize({ startOnLoad: false, theme: 'default' }); } catch (e) {} }
    }
  };
  App.prototype.loadTyporaThemes = async function () {
    var raw = null;
    try { raw = await PF.typoraRaw(); } catch (e) {}
    if (!raw || !raw.files) return;
    this.typoraThemes = {};
    var names = Object.keys(raw.files).filter(function (k) { return k.indexOf('/') < 0 && /\.css$/.test(k) && !/\.dark\.css$/.test(k); });
    var grp = document.getElementById('theme-optgroup-typora'); if (grp) grp.innerHTML = '';
    for (var i = 0; i < names.length; i++) {
      var key = names[i];
      this.typoraThemes[key.replace(/\.css$/, '')] = MF.Typora.compile(MF.Typora.resolve(raw.files[key], raw.files, key, 0));
      if (grp) { var op = document.createElement('option'); op.value = 'typora:' + key.replace(/\.css$/, ''); op.textContent = 'Typora · ' + key.replace(/\.css$/, ''); grp.appendChild(op); }
    }
    if (this.settings.theme && this.settings.theme.indexOf('typora:') === 0) this.applyTheme(this.settings.theme);
  };
  App.prototype.toggleTheme = function () { var o = ['light', 'dark', 'sepia', 'paper', 'terminal', 'newsprint', 'pastel', 'nord', 'ink'].concat(Object.keys(this.typoraThemes || {}).map(function (n) { return 'typora:' + n; })); var i = o.indexOf(this.settings.theme); this.setTheme(o[(i + 1) % o.length]); };
  App.prototype.toggleOutline = function () { this.dom.outline.classList.toggle('hidden'); if (!this.dom.outline.classList.contains('hidden')) this.buildOutline(); this.virt.requestRender(); };
  App.prototype.buildOutline = function () {
    var out = [];
    for (var i = 0; i < this.blocks.length; i++) { var b = this.blocks[i]; if (b.type === 'heading') out.push({ id: b.id, idx: i, level: b.level || 1, text: b.text || MF.stripInline(MF.blockText(this.li, b)) }); }
    this.outline = out; this.renderOutline();
  };
  App.prototype.renderOutline = function () {
    var el = this.dom.outlineList;
    if (!this.outline.length) { el.innerHTML = '<div class="ol-empty">无标题</div>'; return; }
    var h = [], cap = Math.min(this.outline.length, 4000);
    for (var i = 0; i < cap; i++) { var o = this.outline[i]; var pad = (o.level - 1) * 12;
      h.push('<a class="ol-item" data-id="' + o.id + '" style="padding-left:' + (8 + pad) + 'px" title="' + MF.escapeHtml(o.text) + '">' + MF.escapeHtml(o.text || '(空)') + '</a>'); }
    if (this.outline.length > cap) h.push('<div class="ol-empty">… 其余 ' + (this.outline.length - cap) + ' 个标题</div>');
    el.innerHTML = h.join('');
  };
  App.prototype.scheduleOutline = function () { var self = this; clearTimeout(this._olT); this._olT = setTimeout(function () { self.buildOutline(); }, 400); };

  /* ---------------- counts / status ---------------- */
  App.prototype.scheduleCounts = function () { var self = this; clearTimeout(this._cntT); this._cntT = setTimeout(function () { self.computeCounts(); }, 350); };
  App.prototype.computeCounts = function () {
    var blocks = this.blocks, li = this.li;
    var chars = 0, n = blocks.length, i;
    for (i = 0; i < n; i++) chars += MF.blockCharLen(li, blocks[i]);
    this._charCount = chars;
    var self = this, idx = 0, words = 0;
    (function step() {
      if (self.blocks !== blocks) return;                 // a new document replaced this one: abort
      var end = Math.min(n, idx + 5000);
      for (; idx < end; idx++) { var b = blocks[idx]; if (b && b.type !== 'blank') words += MF.countWords(MF.blockText(li, b)); }
      if (idx < n) setTimeout(step, 0);
      else { self._wordCount = words; self.updateStatus(); }
    })();
  };
  App.prototype.updateStatus = function (full) {
    var d = this.dom;
    d.stFile.textContent = this.fileName + (this.dirty ? ' •' : '');
    d.stPath.textContent = this.filePath || '';
    d.stBlocks.textContent = this.blocks.length.toLocaleString() + ' 块';
    d.stChars.textContent = (this._charCount || 0).toLocaleString() + ' 字符';
    d.stWords.textContent = (this._wordCount || 0).toLocaleString() + ' 词';
    d.stRead.textContent = (this._wordCount ? Math.max(1, Math.round(this._wordCount / 300)) : 0) + ' 分钟';
    d.dirtyDot.classList.toggle('on', this.dirty);
    if (full) this.computeCounts();
  };
  App.prototype.updateScrollStatus = function () { this.dom.stScroll.textContent = Math.round(this.virt.progress() * 100) + '%'; };
  App.prototype.updateTitle = function () { PF.setTitle((this.dirty ? '• ' : '') + this.fileName + ' — MarkFlow'); };

  /* ---------------- find ---------------- */
  App.prototype.bindFind = function () {
    var self = this, inp = this.dom.findInput;
    inp.addEventListener('input', function () { clearTimeout(self._findT); var v = inp.value; self._findT = setTimeout(function () { self.runFind(v); }, 180); });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); if (e.shiftKey) self.findPrev(); else self.findNext(); }
      else if (e.key === 'Escape') { e.preventDefault(); self.closeFind(); }
    });
  };
  App.prototype.openFind = function () { this.dom.findbar.classList.remove('hidden'); this.dom.findInput.focus(); this.dom.findInput.select(); if (this.dom.findInput.value) this.runFind(this.dom.findInput.value); };
  App.prototype.closeFind = function () { this.dom.findbar.classList.add('hidden'); this.matches = []; this.matchPos = -1; };
  App.prototype.runFind = function (q) {
    this.matches = []; this.matchPos = -1;
    if (!q) { this.dom.findCount.textContent = '0 / 0'; return; }
    var needle = q.toLowerCase();
    for (var i = 0; i < this.blocks.length; i++) { var b = this.blocks[i]; if (b.type === 'blank') continue; if (MF.blockText(this.li, b).toLowerCase().indexOf(needle) >= 0) this.matches.push(i); }
    this.dom.findCount.textContent = (this.matches.length ? 1 : 0) + ' / ' + this.matches.length;
    if (this.matches.length) { this.matchPos = -1; this.findNext(); }
  };
  App.prototype.findNext = function () { if (!this.matches.length) return; this.matchPos = (this.matchPos + 1) % this.matches.length; this.gotoMatch(); };
  App.prototype.findPrev = function () { if (!this.matches.length) return; this.matchPos = (this.matchPos - 1 + this.matches.length) % this.matches.length; this.gotoMatch(); };
  App.prototype.gotoMatch = function () {
    var idx = this.matches[this.matchPos];
    this.dom.findCount.textContent = (this.matchPos + 1) + ' / ' + this.matches.length;
    this.virt.scrollToIndex(idx, 'center');
    this.editor.enter(idx);
    var el = this.virt.nodes.get(idx), ta = el && el.querySelector('.mf-src');
    if (ta) { var q = this.dom.findInput.value.toLowerCase(), pos = ta.value.toLowerCase().indexOf(q); if (pos >= 0) { ta.focus(); ta.setSelectionRange(pos, pos + q.length); } }
  };

  /* ---------------- settings ---------------- */
  App.prototype.loadSettings = function () { try { var s = JSON.parse(localStorage.getItem('markflow.settings') || '{}'); if (s.gfm === false) { s.tables = s.tasks = s.strike = s.autolink = false; } this.settings = Object.assign({}, DEFAULTS, s); } catch (e) { this.settings = Object.assign({}, DEFAULTS); } };
  App.prototype.saveSettings = function () { try { localStorage.setItem('markflow.settings', JSON.stringify(this.settings)); } catch (e) {} };
  App.prototype.applySettings = function () {
    var r = document.documentElement.style;
    r.setProperty('--font-size', this.settings.fontSize + 'px');
    r.setProperty('--line-width', this.settings.lineWidth + 'px');
    document.documentElement.setAttribute('data-theme', this.settings.theme);
  };
  App.prototype.syncSettingsUI = function () {
    byId('set-font').value = this.settings.fontSize; byId('fs-val').textContent = this.settings.fontSize + 'px';
    byId('set-width').value = this.settings.lineWidth; byId('lw-val').textContent = this.settings.lineWidth + 'px';
    byId('set-click').value = this.settings.clickMode;
    var s = this.settings;
    ['tables', 'tasks', 'strike', 'autolink', 'mark', 'footnotes', 'math', 'frontmatter', 'html'].forEach(function (k) { byId('set-' + k).checked = s[k] !== false; });
    byId('set-sanitize').checked = s.sanitize !== false;
    byId('set-theme').value = this.settings.theme;
  };
  App.prototype.bindSettings = function () {
    var self = this;
    byId('set-font').addEventListener('input', function () { self.settings.fontSize = +this.value; byId('fs-val').textContent = this.value + 'px'; self.applySettings(); self.saveSettings(); self.virt.invalidateAll(); });
    byId('set-width').addEventListener('input', function () { self.settings.lineWidth = +this.value; byId('lw-val').textContent = this.value + 'px'; self.applySettings(); self.saveSettings(); self.virt.invalidateAll(); });
    byId('set-click').addEventListener('change', function () { self.settings.clickMode = this.value; self.saveSettings(); });
    ['tables', 'tasks', 'strike', 'autolink', 'mark', 'footnotes', 'math', 'frontmatter', 'html'].forEach(function (k) {
      byId('set-' + k).addEventListener('change', function () { self.settings[k] = this.checked; self.saveSettings(); self.virt.setDocument(self.li, self.blocks); });
    });
    byId('set-sanitize').addEventListener('change', function () { self.settings.sanitize = this.checked; self.saveSettings(); self.virt.setDocument(self.li, self.blocks); });
    byId('set-theme').addEventListener('change', function () { self.setTheme(this.value); });
  };
  App.prototype.toggleSettings = function () { this.dom.settings.classList.toggle('hidden'); this.syncSettingsUI(); };
  App.prototype.setExtensions = function (map) { Object.assign(this.settings, map); this.saveSettings(); this.syncSettingsUI(); this.virt.setDocument(this.li, this.blocks); };

  /* ---------------- export / print ---------------- */
  App.prototype.buildExportHtml = function () {
    var body = MF.renderDocument(this.li, this.blocks, this.renderOpts());
    return '<!doctype html><html><head><meta charset="utf-8"><title>' + MF.escapeHtml(this.fileName) + '</title>' +
      '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css">' +
      '<style>' + EXPORT_CSS + '</style></head><body class="markdown-body">' + body + '</body></html>';
  };
  App.prototype.exportHtml = async function () {
    if (!this.blocks.length) { this.toast('没有可导出的内容'); return; }
    var name = this.fileName.replace(/\.[^.]+$/, '') + '.html';
    var r = await PF.export(name, this.buildExportHtml(), [{ name: 'HTML', extensions: ['html'] }]);
    if (r) this.toast('已导出 ' + (r.name || name));
  };
  App.prototype.exportPdf = async function () {
    if (!this.blocks.length) { this.toast('没有可导出的内容'); return; }
    var name = this.fileName.replace(/\.[^.]+$/, '') + '.pdf';
    var r = await PF.pdf(this.buildExportHtml(), this.fileName, name);
    if (r) this.toast('已导出 ' + (r.name || name));
  };
  App.prototype.print = async function () { if (!this.blocks.length) { this.toast('没有可打印的内容'); return; } await PF.print(this.buildExportHtml(), this.fileName); };

  /* ---------------- chrome ---------------- */
  App.prototype.showLoading = function (text, p) { this.dom.loadText.textContent = text; this.dom.loadBar.style.width = Math.round((p || 0) * 100) + '%'; this.dom.loading.classList.remove('hidden'); };
  App.prototype.setLoadProgress = function (p) { this.dom.loadBar.style.width = Math.round(p * 100) + '%'; };
  App.prototype.hideLoading = function () { this.dom.loading.classList.add('hidden'); };
  App.prototype.toast = function (msg) {
    var t = this.dom.toast; t.textContent = msg; t.classList.remove('hidden'); t.classList.add('show');
    clearTimeout(this._toastT); this._toastT = setTimeout(function () { t.classList.remove('show'); setTimeout(function () { t.classList.add('hidden'); }, 220); }, 2800);
  };
  App.prototype.refreshRecent = async function () {
    if (!PF.isElectron) { this.dom.recentWrap.classList.add('hidden'); return; }
    var r = await PF.recent();
    if (!r || !r.length) { this.dom.recentWrap.classList.add('hidden'); return; }
    this.dom.recentWrap.classList.remove('hidden');
    var h = [];
    for (var i = 0; i < r.length; i++) h.push('<li data-path="' + MF.escapeHtml(r[i].path) + '"><span>' + MF.escapeHtml(r[i].name) + '</span><span class="rpath">' + MF.escapeHtml(r[i].path) + '</span></li>');
    this.dom.recentList.innerHTML = h.join('');
  };
  App.prototype.about = async function () { var info = await PF.info(); this.toast('MarkFlow v1.0 · ' + (info.electron ? 'Electron ' + info.electron : info.platform) + ' · 无文件大小上限'); };
  App.prototype.aboutLarge = function () { this.toast('虚拟化渲染：仅渲染可视区块（约40个节点）；Fenwick 树管理高度；编辑只重排单个区块。'); };

  App.prototype.action = function (act) {
    switch (act) {
      case 'open': this.openFileDialog(); break;
      case 'save': this.save(); break;
      case 'saveAs': this.saveAs(); break;
      case 'undo': this.undo(); break;
      case 'redo': this.redo(); break;
      case 'find': this.openFind(); break;
      case 'findNext': this.findNext(); break;
      case 'findPrev': this.findPrev(); break;
      case 'findClose': this.closeFind(); break;
      case 'outline': case 'toggleOutline': this.toggleOutline(); break;
      case 'source': case 'toggleSource': this.toggleSource(); break;
      case 'theme': case 'toggleTheme': this.toggleTheme(); break;
      case 'settings': this.toggleSettings(); break;
      case 'settingsClose': this.dom.settings.classList.add('hidden'); break;
      case 'extCM': this.setExtensions({ tables: false, tasks: false, strike: false, autolink: false, mark: false, footnotes: false, math: false, frontmatter: false, html: true }); break;
      case 'extGFM': this.setExtensions({ tables: true, tasks: true, strike: true, autolink: true, mark: false, footnotes: false, math: false, frontmatter: false, html: true }); break;
      case 'extAll': this.setExtensions({ tables: true, tasks: true, strike: true, autolink: true, mark: true, footnotes: true, math: true, frontmatter: true, html: true }); break;
      case 'settingsReset': this.settings = Object.assign({}, DEFAULTS); this.saveSettings(); this.applySettings(); this.syncSettingsUI(); this.virt.invalidateAll(); break;
      case 'export': case 'exportHtml': this.exportHtml(); break;
      case 'exportPdf': this.exportPdf(); break;
      case 'print': this.print(); break;
      case 'new': this.newFile(); break;
      case 'zoomIn': this.zoomText(1); break;
      case 'zoomOut': this.zoomText(-1); break;
      case 'zoomReset': this.settings.fontSize = 16; this.applySettings(); this.saveSettings(); this.syncSettingsUI(); this.virt.invalidateAll(); break;
      case 'demo': this.openDemo(); break;
      case 'largeDemo': this.openLargeDemo(); break;
      case 'about': this.about(); break;
      case 'aboutLarge': this.aboutLarge(); break;
      default:
        if (/^(bold|italic|strike|code|link|mark|h1|h2|h3|h4|h5|h6|list|olist|quote|table|codeblock|image|hr|mathblock)$/.test(act)) this.fmt(act);
    }
  };

  App.prototype.bindToolbar = function () { var self = this; document.addEventListener('click', function (e) { var btn = e.target.closest('[data-act]'); if (btn) self.action(btn.getAttribute('data-act')); }); };
  /* Data-driven keymap: [predicate, handler, noPreventDefault?]; first match wins. */
  App.prototype.keymap = function () {
    var self = this;
    var mod = function (e) { return e.ctrlKey || e.metaKey; };
    var low = function (e) { return (e.key || '').toLowerCase(); };
    var byCode = function (c, shift) { return function (e) { return mod(e) && e.code === c && !!e.shiftKey === !!shift; }; };
    var byKey = function (ch, shift) { return function (e) { return mod(e) && low(e) === ch && !!e.shiftKey === !!shift; }; };
    var fmt = function (n) { return function () { self.fmt(n); }; };
    var editing = function () { return self.editor.isEditing(); };
    return [
      [byKey('s', true), function () { self.saveAs(); }],
      [byKey('s'), function () { self.save(); }],
      [byKey('o'), function () { self.openFileDialog(); }],
      [byKey('f'), function () { self.openFind(); }],
      [byKey('p'), function () { self.print(); }],
      [byKey('k'), fmt('link')],
      [function (e) { return mod(e) && e.key === '\\'; }, function () { self.toggleOutline(); }],
      [function (e) { return mod(e) && e.key === '/'; }, function () { self.toggleSource(); }],
      [byKey('l', true), function () { self.toggleTheme(); }],
      [function (e) { return mod(e) && low(e) === 'b' && editing(); }, fmt('bold')],
      [function (e) { return mod(e) && low(e) === 'i' && editing(); }, fmt('italic')],
      [function (e) { return mod(e) && !e.shiftKey && low(e) === 'z' && !editing(); }, function () { self.undo(); }],
      [function (e) { return mod(e) && (low(e) === 'y' || (e.shiftKey && low(e) === 'z')) && !editing(); }, function () { self.redo(); }],
      [byCode('KeyT'), fmt('table')],
      [byCode('KeyK', true), fmt('codeblock')],
      [byCode('KeyQ', true), fmt('quote')],
      [byCode('KeyI', true), fmt('image')],
      [byCode('KeyM', true), fmt('mathblock')],
      [byCode('KeyH', true), fmt('mark')],
      [byCode('BracketRight', true), fmt('list')],
      [byCode('BracketLeft', true), fmt('olist')],
      [byCode('Backquote', true), fmt('code')],
      [function (e) { return e.altKey && e.shiftKey && e.code === 'Digit5'; }, fmt('strike')],
      [function (e) { return mod(e) && !e.shiftKey && /^Digit[1-6]$/.test(e.code); }, function (e) { self.fmt('h' + e.code.slice(5)); }],
      [byCode('Digit1', true), function () { self.toggleOutline(); }],
      [function (e) { return e.key === 'F3'; }, function (e) { if (e.shiftKey) self.findPrev(); else self.findNext(); }],
      [byCode('KeyG'), function (e) { if (e.shiftKey) self.findPrev(); else self.findNext(); }],
      [function (e) { return mod(e) && e.key === 'Home'; }, function () { self.virt.scrollToIndex(0); }],
      [function (e) { return mod(e) && e.key === 'End'; }, function () { self.virt.scrollToIndex(self.blocks.length - 1); }],
      [byCode('Equal', true), function () { self.zoomText(1); }],
      [byCode('Minus', true), function () { self.zoomText(-1); }],
      [byCode('Digit0', true), function () { self.action('zoomReset'); }],
      [function (e) { return e.key === 'Escape'; }, function () { if (!self.dom.findbar.classList.contains('hidden')) self.closeFind(); else self.dom.settings.classList.add('hidden'); }, true]
    ];
  };
  App.prototype.bindKeys = function () {
    var map = this.keymap();
    document.addEventListener('keydown', function (e) {
      for (var i = 0; i < map.length; i++) {
        if (map[i][0](e)) { if (!map[i][2]) e.preventDefault(); map[i][1](e); return; }
      }
    });
  };
  App.prototype.bindDrop = function () {
    var self = this;
    ['dragenter', 'dragover'].forEach(function (ev) { document.addEventListener(ev, function (e) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; }); });
    document.addEventListener('drop', async function (e) {
      e.preventDefault();
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (!f) return;
      if (PF.isElectron) { var p = PF.pathForFile(f); if (p) await self.openPath(p); }
      else { var text = await f.text(); await self.openText(text, f.name, null); }
    });
  };
  App.prototype.bindPlatform = function () {
    var self = this;
    PF.onMenu(function (a) { self.action(a && a.action); });
    PF.onOpenPath(function (p) { self.openPath(p); });
    this.dom.content.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a.mf-link'); if (!a) return;
      var href = a.getAttribute('href') || '';
      if (PF.isElectron && /.md(?:$|#)/i.test(href) && !/^[a-z]+:/i.test(href)) {
        e.preventDefault();
        var base = self.baseUrl.replace(/^file:\/\//, '').replace(/\/$/, '');
        var joined = (base ? base + '/' : '') + href.replace(/^\.\//, '').split('#')[0];
        self.openPath(joined);
      }
    });
  };

  function boot() { var app = new App(); app.init(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof window !== 'undefined' ? window : globalThis);

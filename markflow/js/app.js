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
  var THEME_NAMES = { light: '浅色', dark: '深色', sepia: '护眼', paper: '学术纸面', terminal: '终端', newsprint: '报纸', pastel: '柔彩', nord: '冷灰', ink: '高对比' };
  var THEME_SWATCHES = { light: ['#ffffff', '#0969da'], dark: ['#1e1e1e', '#58a6ff'], sepia: ['#f7f1e3', '#9a6b2f'], paper: ['#fbf9f4', '#8a5a2b'], terminal: ['#0a100a', '#4af04a'], newsprint: ['#f4f1ea', '#141414'], pastel: ['#fdf6ff', '#8b5cf6'], nord: ['#2e3440', '#88c0d0'], ink: ['#ffffff', '#000000'] };
  var BT = String.fromCharCode(96); var FENCE = BT + BT + BT;

  var DEMO_MD = [
    '# MarkFlow 演示文档', '',
    '一个 **所见即所得** 的 Markdown 阅读/编辑器，模仿 Typora，但 *不会* 因为文件变大而卡顿，也 **没有 2MB 打开上限**。', '',
    '> 点击普通文本即可在原排版中直接编辑，移开光标提交修改。试试点击这一段。', '',
    '## 行内样式', '',
    '支持 **粗体**、*斜体*、***粗斜体***、~~删除线~~、==高亮==、' + BT + '行内代码' + BT + '，以及 [链接](https://example.com) 和自动链接 https://example.com 。', '',
    '## 列表与任务', '',
    '- 第一项', '- 第二项', '  - 嵌套项', '- [ ] 待办事项（点击复选框可切换）', '- [x] 已完成事项', '',
    '1. 有序一', '2. 有序二', '3. 有序三', '',
    '## 代码块', '',
    FENCE + 'js', 'const total = items.reduce((n, x) => n + x.value, 0);', 'function greet(name) { return name.toUpperCase(); }', FENCE, '',
    '## 表格', '',
    '| 功能 | Typora | MarkFlow |', '|:-----|:------:|---------:|', '| 所见即所得 | 支持 | 支持 |', '| 1MB 文件 | 卡顿 | 流畅 |', '| 2MB+ 文件 | 禁止打开 | 正常打开 |', '',
    '## 数学公式', '', '$$', 'e^{i\\pi} + 1 = 0', '$$', '', '行内公式 $E = mc^2$ 也支持。', '',
    '## 引用与分隔', '', '> 单层引用', '> > 嵌套引用', '', '---', '',
    '结束。试着打开一个 5MB 甚至 10MB 的文件看看流畅度。', ''
  ].join('\n');

  var EXPORT_CSS = 'body{font-family:var(--prose-font);font-size:var(--font-size);line-height:var(--line-height);color:var(--fg);background-color:var(--bg);background-image:var(--bg-image);max-width:var(--line-width);margin:40px auto;padding:0 24px}h1,h2,h3,h4,h5,h6{font-family:var(--heading-font);line-height:1.3}h1,h2{border-bottom:var(--heading-rule);padding-bottom:.25em}h1{font-size:var(--h1-size)}h2{font-size:var(--h2-size)}h3{font-size:var(--h3-size)}h4{font-size:var(--h4-size)}h5{font-size:var(--h5-size)}h6{font-size:var(--h6-size)}code{font-family:var(--mono-font);background:var(--code-bg);border:1px solid var(--border);padding:.1em .38em;border-radius:5px;font-size:.88em}pre{background:var(--code-bg);border:1px solid var(--border);border-radius:var(--code-radius);padding:13px 15px;overflow:auto}pre code{background:none;border:none;padding:0}blockquote{border-left:var(--quote-border-w) solid var(--accent);margin:.7em 0;padding:.35em 1em;color:var(--quote)}table{border-collapse:collapse;width:100%}th,td{border:var(--table-border-w) solid var(--border);padding:7px 13px}th{background:var(--code-bar)}img{max-width:100%}hr{border:none;border-top:1px solid var(--border);margin:1.6em 0}a{color:var(--accent);text-decoration:var(--link-underline)}mark{background:var(--mark)}.mf-code-bar{display:none}.mf-hash{display:none}.mf-task{margin-right:.5em}.t-k{color:var(--tok-k);font-weight:600}.t-s{color:var(--tok-s)}.t-c{color:var(--tok-c);font-style:italic}.t-n{color:var(--tok-n)}.t-f{color:var(--tok-f)}.t-t{color:var(--tok-t)}.t-b{color:var(--tok-b)}.t-a{color:var(--tok-a)}.t-v{color:var(--tok-v)}.t-d{color:var(--tok-d)}.t-h{color:var(--tok-h);font-weight:600}.mf-frontmatter pre{white-space:pre-wrap}.mf-math-raw{font-family:var(--mono-font);text-align:left}@media print{body{margin:0;max-width:none}pre,blockquote,table{break-inside:avoid}}';

  function App() {
    this.li = new MF.LineIndex('');
    this.blocks = [];
    this.idIndex = new Map();
    this.originalText = '';
    this.filePath = null;
    this.fileName = '未命名.md';
    this.fileMtime = null;
    this.baseUrl = '';
    this.dirty = false;
    this._revision = 0;
    this._savedRevision = 0;
    this._changeSeq = 0;
    this._openToken = 0;
    this._findToken = 0;
    this._mermaidSeq = 0;
    this._savePromise = null;
    this._transitioning = false;
    this._modalResolve = null;
    this.mode = 'live';
    this.settings = Object.assign({}, DEFAULTS);
    this.undoStack = [];
    this.redoStack = [];
    this.matches = [];
    this.matchPos = -1;
    this.outline = [];
    this.formatContext = {};
    this.openMenu = null;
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
    d.btnUndo = byId('btn-undo'); d.btnRedo = byId('btn-redo'); d.btnFind = byId('btn-find');
    d.btnOutline = byId('btn-outline'); d.btnTheme = byId('btn-theme'); d.btnSettings = byId('btn-settings');
    d.btnSave = byId('btn-save'); d.findPrev = d.findbar.querySelector('[data-act="findPrev"]'); d.findNext = d.findbar.querySelector('[data-act="findNext"]');

    this.content = d.content;
    this.loadSettings();
    this.applySettings();
    this.applyTheme(this.settings.theme);

    this.virt = new MF.Virtualizer({
      scroller: d.scroller, content: d.content,
      estimate: function (b, k) { return self.estimate(b, k); },
      create: function (b, i, el) { self.createBlock(b, i, el); },
      onRange: function (first) { self.updateScrollStatus(); self.updateOutlineActive(first); },
      overscanTop: 8, overscanBottom: 12
    });
    this.editor = new MF.Editor(this);

    this.bindDialog(); this.bindToolbar(); this.bindMenus(); this.bindKeys(); this.bindDrop(); this.bindFind(); this.bindZoom();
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

    this.buildThemeMenu();
    this.syncSettingsUI();
    if (global.mermaid) { try { global.mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'default' }); } catch (e) {} }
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
    el.classList.toggle('mf-empty-block', !!b.empty);
    if (b.type === 'blank') { el.innerHTML = ''; return; }
    if (this.mode === 'source') { el.innerHTML = '<pre class="mf-source cm-s-typora-default">' + MF.highlightSource(MF.blockText(this.li, b)) + '</pre>'; return; }
    var html = b.empty ? '<p class="mf-p"><br></p>' : MF.renderBlock(this.li, b, this.renderOpts(), 0);
    el.innerHTML = '<div class="mf-view">' + html + '</div>';
    if (b.type === 'code' && b.lang === 'mermaid') this.renderMermaid(el, b, i);
  };
  App.prototype.renderMermaid = function (el, b, i) {
    var self = this;
    var box = el.querySelector('.mf-mermaid'); if (!box || !global.mermaid) return;
    var lines = MF.blockLinesT(this.li, b);
    var end = lines.length; if (b.closed && end > 1) end--;
    var body = lines.slice(1, end).join('\n');
    var renderId = 'mmd-' + b.id + '-' + (++this._mermaidSeq);
    Promise.resolve().then(function () { return global.mermaid.render(renderId, body); }).then(function (r) {
      if (self.virt.nodes.get(i) !== el || !self.blocks[i] || self.blocks[i].id !== b.id) return;
      box.innerHTML = r.svg; self.virt.invalidate(i);
    }).catch(function () {
      if (self.virt.nodes.get(i) !== el || !self.blocks[i] || self.blocks[i].id !== b.id) return;
      if (!box.querySelector('.mf-diagram-error')) {
        var note = document.createElement('div'); note.className = 'mf-diagram-error';
        note.textContent = '图表暂时无法渲染，请点击检查 Mermaid 源码。'; box.appendChild(note);
      }
      self.virt.invalidate(i);
    });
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
    return dir ? 'file:///' + encodeURI(dir.replace(/^\/+/, '')).replace(/#/g, '%23').replace(/\?/g, '%3F') : '';
  };

  App.prototype.openDoc = async function (doc) {
    if (!doc) return false;
    if (doc.error) { this.hideLoading(); this.toast('打开失败：' + doc.error, 'error'); return false; }
    if (this.editor && this.editor.isEditing() && !this.editor.commit(false)) return false;
    if (!this.dom.findbar.classList.contains('hidden')) this.closeFind();
    var self = this, ticket = ++this._openToken;
    var text = doc.text || '';
    this.showLoading('正在打开 ' + (doc.name || '') + ' …', 0);
    var t0 = performance.now();
    try {
      var res;
      if (text.length > 500000) {
        res = await MF.lexChunked(text, function (p) { if (ticket === self._openToken) self.setLoadProgress(p); }, 20000);
      } else {
        res = MF.lex(text);
      }
      if (ticket !== this._openToken) return false;
      if (!text && res.blocks.length) {
        res.blocks[0].type = 'paragraph'; res.blocks[0].raw = ''; res.blocks[0].empty = true;
      }
      this.originalText = text;
      this.li = res.li; this.blocks = res.blocks;
      this.rebuildIdIndex();
      this.filePath = doc.path || null; this.fileName = doc.name || '未命名.md'; this.fileMtime = doc.mtime == null ? null : doc.mtime;
      this.baseUrl = this.computeBaseUrl(this.filePath);
      this.dirty = false; this.undoStack = []; this.redoStack = [];
      this._revision = this._savedRevision = this._changeSeq = 0;
      this.matches = []; this.matchPos = -1; this._findToken++;
      this.editor.lastIndex = -1;
      this._lastOpenMs = performance.now() - t0;
      this.dom.scroller.scrollTop = 0;
      this.virt.setDocument(this.li, this.blocks);
      this.dom.welcome.classList.add('hidden');
      this.buildOutline();
      this.updateStatus(true);
      this.updateTitle();
      this.refreshRecent();
      if (!text) requestAnimationFrame(function () { if (ticket === self._openToken && self.blocks[0]) self.editor.enter(0, { atStart: true }); });
      this.toast('已打开 ' + this.fileName + ' · ' + this.blocks.length + ' 块 · ' + Math.round(this._lastOpenMs) + 'ms');
      return true;
    } catch (err) {
      if (ticket === this._openToken) this.toast('无法解析文档：' + (err && err.message || err), 'error');
      return false;
    } finally {
      if (ticket === this._openToken) this.hideLoading();
    }
  };
  App.prototype.openText = function (text, name, path) { return this.openDoc({ text: text, name: name || '未命名.md', path: path || null, bytes: (text || '').length, mtime: null }); };

  App.prototype.replaceDocument = async function (task) {
    if (this._transitioning) { this.toast('请先完成当前文档操作。'); return false; }
    this._transitioning = true;
    try {
      if (this.editor && this.editor.isEditing() && !this.editor.commit(false)) return false;
      if (this.dirty) {
        var choice = await this.showDialog({
          title: '保存未保存的修改？',
          message: '“' + this.fileName + '”有未保存的修改。',
          detail: '保存后再继续，或放弃当前修改。放弃后无法恢复。',
          buttons: [{ id: 'cancel', label: '取消' }, { id: 'discard', label: '放弃修改', danger: true }, { id: 'save', label: '保存并继续', primary: true, default: true }]
        });
        if (!choice || choice === 'cancel') return false;
        if (choice === 'save') {
          if (!await this.save()) return false;
          if (this.dirty) { this.toast('保存期间又产生了修改，已暂停切换；请再次保存。'); return false; }
        }
      }
      return await task();
    } finally {
      this._transitioning = false;
    }
  };
  App.prototype.openFileDialog = async function () {
    var doc = await PF.open(this.filePath || undefined);
    if (!doc) return false;
    var self = this; return this.replaceDocument(function () { return self.openDoc(doc); });
  };
  App.prototype.openPath = async function (p) {
    if (!p) return false;
    var self = this;
    return this.replaceDocument(async function () {
      self.showLoading('正在打开…', 0);
      var doc = await PF.read(p);
      if (doc && !doc.error) return self.openDoc(doc);
      self.hideLoading(); self.toast('无法打开：' + ((doc && doc.error) || p), 'error'); return false;
    });
  };
  App.prototype.newFile = function () {
    var self = this;
    return this.replaceDocument(async function () {
      var ok = await self.openText('', '未命名.md', null);
      if (ok && self.blocks[0]) self.editor.enter(0, { atStart: true });
      return ok;
    });
  };
  App.prototype.zoomText = function (d) { var f = Math.min(32, Math.max(12, (this.settings.fontSize || 16) + d)); if (f === this.settings.fontSize) return; this.settings.fontSize = f; this.applySettings(); this.saveSettings(); this.syncSettingsUI(); this.virt.invalidateAll(); };
  App.prototype.bindZoom = function () { var self = this; document.addEventListener('wheel', function (e) { if (!e.ctrlKey || self._modalResolve) return; e.preventDefault(); self.zoomText(e.deltaY < 0 ? 1 : -1); }, { passive: false }); };
  App.prototype.openDemo = function () { var self = this; return this.replaceDocument(function () { return self.openText(DEMO_MD, 'demo.md', null); }); };
  App.prototype.openLargeDemo = function () {
    var self = this;
    return this.replaceDocument(function () {
      var unit = ['## 章节标题', '', '这是一个 **压力测试** 段落，包含 [链接](https://example.com)、' + BT + '行内代码' + BT + ' 与一些中文文字，用来模拟真实文档的排版密度。', '',
        '- 列表项一', '- 列表项二', '  - 嵌套项', '', FENCE + 'js', 'const total = items.reduce((n, x) => n + x.value, 0);', FENCE, '',
        '| 列 A | 列 B |', '|---|---|', '| 值 | 值 |', '', '> 一条引用说明。', ''].join('\n');
      var target = 5 * 1048576, s = '';
      while (s.length < target) s += unit;
      return self.openText(s, 'stress-5MB.md', null);
    });
  };

  App.prototype.serialize = function () {
    if (this.editor && this.editor.isEditing() && !this.editor.commit(false)) return null;
    var out = []; for (var i = 0; i < this.blocks.length; i++) out.push(MF.blockText(this.li, this.blocks[i])); return out.join('');
  };
  App.prototype.syncDirty = function () {
    this.dirty = this._revision !== this._savedRevision || !!(this.editor && this.editor.changed);
  };

  App.prototype.save = function () {
    if (this._savePromise) return this._savePromise;
    if (!this.filePath) return this.saveAs();
    var self = this;
    this._savePromise = (async function () {
      var text = self.serialize(); if (text === null) return false;
      var revision = self._revision, savePath = self.filePath;
      var r = await PF.save(savePath, text, self.fileMtime, false);
      if (r && r.code === 'external-modified') {
        var choice = await self.showDialog({
          title: '文件已在其他程序中修改', message: '直接保存会覆盖磁盘上的新版本。',
          detail: '建议取消并使用“另存为”保留两个版本；也可以明确选择覆盖。',
          buttons: [{ id: 'cancel', label: '取消', default: true }, { id: 'overwrite', label: '覆盖保存', danger: true }]
        });
        if (choice !== 'overwrite') return false;
        r = await PF.save(savePath, text, self.fileMtime, true);
      }
      if (r && r.error) { self.toast('保存失败：' + r.error, 'error'); return false; }
      if (!r) return false;
      self.filePath = r.path || self.filePath; self.fileName = r.name || self.fileName;
      self.baseUrl = self.computeBaseUrl(self.filePath);
      self.fileMtime = r.mtime == null ? self.fileMtime : r.mtime;
      self._savedRevision = revision; self.syncDirty();
      self.updateTitle(); self.updateStatus();
      self.toast(self.dirty ? '已保存；此后的修改仍未保存' : '已保存 ' + self.fileName);
      return true;
    })();
    this.updateChrome();
    return this._savePromise.finally(function () { self._savePromise = null; self.updateChrome(); });
  };
  App.prototype.saveAs = function () {
    if (this._savePromise) return this._savePromise;
    var self = this;
    this._savePromise = (async function () {
      var text = self.serialize(); if (text === null) return false;
      var revision = self._revision;
      var r = await PF.saveAs(self.fileName, text, self.filePath || undefined);
      if (!r) return false;
      if (r.error) { self.toast('保存失败：' + r.error, 'error'); return false; }
      self.filePath = r.path; self.fileName = r.name; self.fileMtime = r.mtime == null ? null : r.mtime;
      self.baseUrl = self.computeBaseUrl(r.path);
      self._savedRevision = revision; self.syncDirty();
      self.updateTitle(); self.updateStatus(); self.refreshRecent(); self.toast('已保存 ' + r.name); return true;
    })();
    this.updateChrome();
    return this._savePromise.finally(function () { self._savePromise = null; self.updateChrome(); });
  };

  /* ---------------- editing ---------------- */
  App.prototype.applyEdit = function (idx, newRaw) { return this._splice(idx, newRaw, true); };
  App.prototype._replaceRange = function (idx, count, newRaw) {
    var old = this.blocks[idx]; if (!old || count < 1) return null;
    if (count === 1 && MF.blockText(this.li, old) === newRaw) return [old];
    var nb = MF.relex(newRaw, old.start);
    if (!nb.length) nb = [{ id: old.id, type: 'blank', start: old.start, end: old.start + 1, raw: newRaw || '\n', html: null, height: -1, level: 0, text: null }];
    nb[0].id = old.id;
    this.blocks.splice(idx, 1 * count, ...nb);
    if (count !== 1 || nb.length !== 1) this.rebuildIdIndex();
    if (this.virt.replaceRange) this.virt.replaceRange(this.blocks, idx, count, nb);
    else this.virt.setDocument(this.li, this.blocks);
    return nb;
  };
  App.prototype._splice = function (idx, newRaw, record) {
    var old = this.blocks[idx]; if (!old) return false;
    var oldRaw = MF.blockRaw(this.li, old);
    if (oldRaw === newRaw) return false;
    var beforeRevision = this._revision;
    var nb = this._replaceRange(idx, 1, newRaw);
    if (!nb) return false;
    var afterRevision = ++this._changeSeq;
    this._revision = afterRevision;
    if (record) {
      this.undoStack.push({ id: old.id, before: oldRaw, after: newRaw, beforeCount: 1, afterCount: nb.length, beforeRevision: beforeRevision, afterRevision: afterRevision });
      if (this.undoStack.length > 300) this.undoStack.shift(); this.redoStack.length = 0;
    }
    this.syncDirty();
    this.reportEdit(idx);
    return true;
  };
  App.prototype.reportEdit = function () {
    this.updateTitle(); this.scheduleCounts(); this.scheduleOutline();
    this._findToken++;
    if (!this.dom.findbar.classList.contains('hidden')) {
      var self = this; clearTimeout(this._findEditT);
      this._findEditT = setTimeout(function () { self.runFind(self.dom.findInput.value); }, 200);
    }
  };
  App.prototype.undo = function () {
    if (this.editor.isEditing()) return this.editor.nativeHistory('undo');
    var op = this.undoStack.pop(); if (!op) return false;
    var idx = this.indexOfId(op.id); if (idx < 0) { this.updateChrome(); return false; }
    if (!this._replaceRange(idx, op.afterCount, op.before)) return false;
    this._revision = op.beforeRevision; this.redoStack.push(op); this.syncDirty();
    this.reportEdit(idx); this.updateChrome(); return true;
  };
  App.prototype.redo = function () {
    if (this.editor.isEditing()) return this.editor.nativeHistory('redo');
    var op = this.redoStack.pop(); if (!op) return false;
    var idx = this.indexOfId(op.id); if (idx < 0) { this.updateChrome(); return false; }
    if (!this._replaceRange(idx, op.beforeCount, op.after)) return false;
    this._revision = op.afterRevision; this.undoStack.push(op); this.syncDirty();
    this.reportEdit(idx); this.updateChrome(); return true;
  };
  App.prototype.insertBlock = function (raw) {
    if (!/\n$/.test(raw)) raw += '\n';
    if (!this.blocks.length) return false;
    var idx = this.blocks.length - 1, last = this.blocks[idx];
    var oldRaw = MF.blockText(this.li, last);
    var separator = last.type === 'blank' || /^\n/.test(raw) ? '' : (/\n$/.test(oldRaw) ? '\n' : '\n\n');
    if (!this._splice(idx, oldRaw + separator + raw, true)) return false;
    var target = this.blocks.length - 1;
    while (target > 0 && this.blocks[target].type === 'blank') target--;
    this.virt.scrollToIndex(target, 'center'); this.editor.enter(target);
    return true;
  };
  App.prototype.fmt = function (kind) {
    var self = this;
    if (!this.blocks.length) {
      this.newFile().then(function (ok) { if (ok) { self.editor.enter(0, { atStart: true }); self.fmt(kind); } });
      return;
    }
    if (this.editor.applyFormat(kind)) return;
    var T = { paragraph: '正文', bold: '**粗体**', italic: '*斜体*', underline: '<u>下划线</u>', strike: '~~删除线~~', code: BT + '代码' + BT, link: '[链接](https://example.com)',
      h1: '# 标题一', h2: '## 标题二', h3: '### 标题三', h4: '#### 标题四', h5: '##### 标题五', h6: '###### 标题六', mark: '==高亮==', list: '- 项目', olist: '1. 项目', quote: '> 引用', mathblock: '$$\n\n$$',
      table: '| 列1 | 列2 |\n|---|---|\n| a | b |', codeblock: FENCE + 'js\n\n' + FENCE, image: '![描述](https://)', hr: '---' };
    if (T[kind] != null) this.insertBlock(T[kind]);
  };

  /* ---------------- modes / theme / outline ---------------- */
  App.prototype.refreshView = function () {
    if (this.editor && this.editor.isEditing() && !this.editor.commit(false)) return false;
    this.virt.setDocument(this.li, this.blocks);
    return true;
  };
  App.prototype.setMode = function (m) {
    if (this.mode === m) return;
    if (this.editor.isEditing() && !this.editor.commit(false)) return;
    this.mode = m;
    this.dom.stMode.textContent = m === 'source' ? '源码' : '实时';
    this.updateChrome();
    this.virt.setDocument(this.li, this.blocks);
  };
  App.prototype.toggleSource = function () { this.setMode(this.mode === 'live' ? 'source' : 'live'); };
  App.prototype.setTheme = function (t) {
    if (!THEME_NAMES[t] && !(t && t.indexOf('typora:') === 0 && this.typoraThemes && this.typoraThemes[t.slice(7)])) t = 'light';
    if (this.editor.isEditing() && !this.editor.commit(false)) return;
    this.settings.theme = t; this.applyTheme(t); this.saveSettings(); this.syncSettingsUI(); this.virt.setDocument(this.li, this.blocks);
  };
  App.prototype.applyTheme = function (t) {
    var root = document.documentElement;
    if (this._themeKeys) { this._themeKeys.forEach(function (k) { root.style.removeProperty(k); }); this._themeKeys = null; }
    if (t && t.indexOf('typora:') === 0) {
      var vars = this.typoraThemes && this.typoraThemes[t.slice(7)];
      if (!vars) { root.setAttribute('data-theme', 'light'); return; }
      this._themeKeys = Object.keys(vars);
      for (var k in vars) root.style.setProperty(k, vars[k]);
      root.setAttribute('data-theme', 'typora');
      if (global.mermaid) { try { global.mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: vars['--mermaid-theme'] || 'default' }); } catch (e) {} }
    } else {
      root.setAttribute('data-theme', t);
      if (global.mermaid) { try { global.mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: /^(dark|nord|terminal)$/.test(t) ? 'dark' : 'default' }); } catch (e) {} }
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
    this.buildThemeMenu();
    if (this.settings.theme && this.settings.theme.indexOf('typora:') === 0) this.applyTheme(this.settings.theme);
  };
  App.prototype.themeName = function (t) { return THEME_NAMES[t] || (t && t.indexOf('typora:') === 0 ? 'Typora · ' + t.slice(7) : t || '浅色'); };
  App.prototype.toggleTheme = function (focus) { this.toggleMenu('theme-menu', focus); };
  App.prototype.toggleOutline = function () { this.dom.outline.classList.toggle('hidden'); if (!this.dom.outline.classList.contains('hidden')) this.buildOutline(); this.updateChrome(); this.virt.invalidateAll(); };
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
      h.push('<button type="button" class="ol-item" data-id="' + o.id + '" data-level="' + o.level + '" style="padding-left:' + (8 + pad) + 'px" title="' + MF.escapeHtml(o.text) + '">' + MF.escapeHtml(o.text || '(空)') + '</button>'); }
    if (this.outline.length > cap) h.push('<div class="ol-empty">… 其余 ' + (this.outline.length - cap) + ' 个标题</div>');
    el.innerHTML = h.join('');
    if (this.virt && this.blocks.length) this.updateOutlineActive(this.virt.visibleRange().first);
  };
  App.prototype.updateOutlineActive = function (first) {
    if (!this.outline.length || !this.dom.outlineList) return;
    var lo = 0, hi = this.outline.length - 1, current = null;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (this.outline[mid].idx <= first) { current = this.outline[mid]; lo = mid + 1; } else hi = mid - 1;
    }
    var items = this.dom.outlineList.querySelectorAll('.ol-item');
    for (var i = 0; i < items.length; i++) {
      var active = !!current && +items[i].getAttribute('data-id') === current.id;
      items[i].classList.toggle('active', active);
      if (active) items[i].setAttribute('aria-current', 'location'); else items[i].removeAttribute('aria-current');
    }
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
    d.stPath.title = this.filePath || '';
    d.stBlocks.textContent = this.blocks.length.toLocaleString() + ' 块';
    d.stChars.textContent = (this._charCount || 0).toLocaleString() + ' 字符';
    d.stWords.textContent = (this._wordCount || 0).toLocaleString() + ' 词';
    d.stRead.textContent = (this._wordCount ? Math.max(1, Math.round(this._wordCount / 300)) : 0) + ' 分钟';
    d.dirtyDot.classList.toggle('on', this.dirty);
    if (full) this.computeCounts();
  };
  App.prototype.updateScrollStatus = function () { this.dom.stScroll.textContent = Math.round(this.virt.progress() * 100) + '%'; };
  App.prototype.updateTitle = function () { PF.setTitle((this.dirty ? '• ' : '') + this.fileName + ' — MarkFlow'); this.updateChrome(); };
  App.prototype.updateFormatButtons = function (context) {
    this.formatContext = context || {};
    var buttons = document.querySelectorAll('#toolbar [data-act]');
    for (var i = 0; i < buttons.length; i++) {
      var act = buttons[i].getAttribute('data-act');
      if (!/^(paragraph|bold|italic|underline|strike|code|link|mark|h[1-6]|list|olist|quote|table|codeblock|image|hr|mathblock)$/.test(act)) continue;
      var active = !!this.formatContext[act];
      buttons[i].classList.toggle('active', active);
      buttons[i].setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    var blockLabel = '正文';
    var blockKeys = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
    for (var j = 0; j < blockKeys.length; j++) if (this.formatContext[blockKeys[j]]) blockLabel = blockKeys[j].toUpperCase();
    if (this.formatContext.list) blockLabel = '无序列表';
    else if (this.formatContext.olist) blockLabel = '有序列表';
    else if (this.formatContext.quote) blockLabel = '引用';
    else if (this.formatContext.codeblock) blockLabel = '代码块';
    var blockBtn = byId('btn-block-format');
    if (blockBtn) {
      byId('block-format-label').textContent = blockLabel;
      blockBtn.classList.toggle('active', blockLabel !== '正文');
    }
    var insertBtn = byId('btn-insert');
    if (insertBtn) insertBtn.classList.toggle('active', !!(this.formatContext.table || this.formatContext.mathblock || this.formatContext.image));
  };
  App.prototype.updateChrome = function () {
    var d = this.dom;
    if (!d.btnUndo) return;
    var editing = this.editor && this.editor.isEditing();
    d.btnUndo.disabled = !this.undoStack.length && !editing;
    d.btnRedo.disabled = !this.redoStack.length && !editing;
    d.btnSave.disabled = !!this._savePromise;
    d.btnSave.title = this._savePromise ? '正在保存…' : (this.dirty ? '保存未保存的修改 (Ctrl+S)' : '保存 (Ctrl+S)');
    d.btnSave.setAttribute('aria-label', this.dirty ? '保存（有未保存修改）' : '保存');
    var states = [
      [d.btnSource, this.mode === 'source'],
      [d.btnFind, !d.findbar.classList.contains('hidden')],
      [d.btnOutline, !d.outline.classList.contains('hidden')],
      [d.btnSettings, !d.settings.classList.contains('hidden')]
    ];
    states.forEach(function (s) { s[0].classList.toggle('active', s[1]); s[0].setAttribute('aria-pressed', s[1] ? 'true' : 'false'); });
    d.btnSource.title = (this.mode === 'source' ? '返回实时模式' : '查看源码') + ' (Ctrl+/)';
    d.btnTheme.title = '主题：' + this.themeName(this.settings.theme) + ' · 点击选择 (Ctrl+Shift+L)';
  };

  /* ---------------- find ---------------- */
  App.prototype.bindFind = function () {
    var self = this, inp = this.dom.findInput;
    inp.addEventListener('input', function () { clearTimeout(self._findT); var v = inp.value; self._findT = setTimeout(function () { self.runFind(v); }, 180); });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); if (e.shiftKey) self.findPrev(); else self.findNext(); }
      else if (e.key === 'Escape') { e.preventDefault(); self.closeFind(); }
    });
  };
  App.prototype.openFind = function () {
    if (this.editor.isEditing() && !this.editor.commit(false)) return;
    this.closeMenus(); this.dom.settings.classList.add('hidden'); this.dom.findbar.classList.remove('hidden'); this.updateChrome();
    this.dom.findInput.focus(); this.dom.findInput.select();
    if (this.dom.findInput.value) this.runFind(this.dom.findInput.value); else this.updateFindState(true);
  };
  App.prototype.closeFind = function () {
    this.dom.findbar.classList.add('hidden'); this.dom.findbar.classList.remove('no-results');
    this.matches = []; this.matchPos = -1; this._findToken++; this.updateChrome();
    var el = this.editor ? this.virt.nodes.get(this.editor.editing) : null;
    var target = el && (el.querySelector('.mf-src') || el.querySelector('.mf-view'));
    if (target) target.focus({ preventScroll: true });
  };
  App.prototype.updateFindState = function (done) {
    var q = this.dom.findInput.value, count = this.matches.length;
    this._findDone = done;
    this.dom.findCount.textContent = count ? ((this.matchPos + 1) + ' / ' + count + (done ? '' : '…')) : (q ? (done ? '无结果' : '查找中…') : '0 / 0');
    this.dom.findbar.classList.toggle('no-results', !!q && done && !count);
    this.dom.findPrev.disabled = !count; this.dom.findNext.disabled = !count;
  };
  App.prototype.runFind = function (q) {
    var self = this, token = ++this._findToken, needle = q.toLowerCase();
    var blocks = this.blocks, li = this.li, matches = [];
    this.matches = matches; this.matchPos = -1;
    if (!q) { this.updateFindState(true); return; }
    this.updateFindState(false);
    var idx = 0;
    function step() {
      if (token !== self._findToken || self.blocks !== blocks || self.dom.findInput.value !== q) return;
      var end = Math.min(blocks.length, idx + 1200);
      for (; idx < end; idx++) {
        var b = blocks[idx]; if (b.type === 'blank') continue;
        var text = MF.blockText(li, b).toLowerCase(), from = 0, at, occurrence = 0;
        while ((at = text.indexOf(needle, from)) >= 0) {
          matches.push({ idx: idx, offset: at, occurrence: occurrence++ });
          from = at + Math.max(1, needle.length);
        }
      }
      self.updateFindState(idx >= blocks.length);
      if (idx < blocks.length) setTimeout(step, 0);
      else if (matches.length && self.matchPos < 0) self.findNext();
    }
    step();
  };
  App.prototype.findNext = function () { if (!this.matches.length) return; this.matchPos = (this.matchPos + 1) % this.matches.length; this.gotoMatch(); };
  App.prototype.findPrev = function () { if (!this.matches.length) return; this.matchPos = (this.matchPos - 1 + this.matches.length) % this.matches.length; this.gotoMatch(); };
  App.prototype.gotoMatch = function () {
    var match = this.matches[this.matchPos]; if (!match) return;
    var idx = match.idx, keepFocus = document.activeElement === this.dom.findInput;
    this.updateFindState(this._findDone);
    this.virt.scrollToIndex(idx, 'center');
    var block = this.blocks[idx];
    if (this.editor.isRichBlock(block)) {
      if (this.editor.isEditing()) this.editor.commit(false);
      this.editor.lastIndex = idx;
      var richView = this.virt.nodes.get(idx) && this.virt.nodes.get(idx).querySelector('.mf-view');
      if (richView) this.editor.selectText(richView, this.dom.findInput.value, match.occurrence, false);
      return;
    }
    this.editor.enter(idx, { focus: !keepFocus });
    var el = this.virt.nodes.get(idx), ta = el && el.querySelector('.mf-src');
    if (ta) ta.setSelectionRange(match.offset, match.offset + this.dom.findInput.value.length);
    else {
      var view = el && el.querySelector('.mf-view');
      if (view) this.editor.selectText(view, this.dom.findInput.value, match.occurrence, !keepFocus);
    }
  };

  /* ---------------- settings ---------------- */
  App.prototype.loadSettings = function () {
    var s = {};
    try { s = JSON.parse(localStorage.getItem('markflow.settings') || '{}') || {}; } catch (e) {}
    if (s.gfm === false) { s.tables = s.tasks = s.strike = s.autolink = false; }
    this.settings = Object.assign({}, DEFAULTS, s);
    this.settings.fontSize = Math.max(12, Math.min(32, Number(this.settings.fontSize) || DEFAULTS.fontSize));
    this.settings.lineWidth = Math.max(560, Math.min(1400, Number(this.settings.lineWidth) || DEFAULTS.lineWidth));
    if (this.settings.clickMode !== 'single' && this.settings.clickMode !== 'double') this.settings.clickMode = DEFAULTS.clickMode;
    if (typeof this.settings.theme !== 'string' || !this.settings.theme) this.settings.theme = DEFAULTS.theme;
    ['tables', 'tasks', 'strike', 'autolink', 'mark', 'footnotes', 'math', 'frontmatter', 'html', 'sanitize'].forEach(function (k) {
      if (typeof s[k] === 'boolean') this.settings[k] = s[k]; else this.settings[k] = DEFAULTS[k];
    }, this);
    delete this.settings.gfm;
  };
  App.prototype.saveSettings = function () { try { localStorage.setItem('markflow.settings', JSON.stringify(this.settings)); } catch (e) {} };
  App.prototype.applySettings = function () {
    var r = document.documentElement.style;
    r.setProperty('--font-size', this.settings.fontSize + 'px');
    r.setProperty('--line-width', this.settings.lineWidth + 'px');
  };
  App.prototype.syncSettingsUI = function () {
    byId('set-font').value = this.settings.fontSize; byId('fs-val').textContent = this.settings.fontSize + 'px';
    byId('set-width').value = this.settings.lineWidth; byId('lw-val').textContent = this.settings.lineWidth + 'px';
    byId('set-click').value = this.settings.clickMode;
    var s = this.settings;
    ['tables', 'tasks', 'strike', 'autolink', 'mark', 'footnotes', 'math', 'frontmatter', 'html'].forEach(function (k) { byId('set-' + k).checked = s[k] !== false; });
    byId('set-sanitize').checked = s.sanitize !== false;
    byId('set-sanitize').disabled = s.html === false;
    byId('sanitize-note').style.opacity = s.html === false ? '.65' : '1';
    byId('set-theme').value = this.settings.theme;
    this.syncExtensionPresets();
    this.syncThemeMenu();
    this.updateChrome();
  };
  App.prototype.syncExtensionPresets = function () {
    var s = this.settings;
    var presets = {
      extCM: { tables: false, tasks: false, strike: false, autolink: false, mark: false, footnotes: false, math: false, frontmatter: false, html: true },
      extGFM: { tables: true, tasks: true, strike: true, autolink: true, mark: false, footnotes: false, math: false, frontmatter: false, html: true },
      extAll: { tables: true, tasks: true, strike: true, autolink: true, mark: true, footnotes: true, math: true, frontmatter: true, html: true }
    };
    Object.keys(presets).forEach(function (name) {
      var expected = presets[name];
      var active = Object.keys(expected).every(function (k) { return (s[k] !== false) === expected[k]; });
      var btn = document.querySelector('[data-act="' + name + '"]');
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  };
  App.prototype.bindSettings = function () {
    var self = this;
    byId('set-font').addEventListener('input', function () { self.settings.fontSize = +this.value; byId('fs-val').textContent = this.value + 'px'; self.applySettings(); self.saveSettings(); self.virt.invalidateAll(); });
    byId('set-width').addEventListener('input', function () { self.settings.lineWidth = +this.value; byId('lw-val').textContent = this.value + 'px'; self.applySettings(); self.saveSettings(); self.virt.invalidateAll(); });
    byId('set-click').addEventListener('change', function () { self.settings.clickMode = this.value; self.saveSettings(); });
    ['tables', 'tasks', 'strike', 'autolink', 'mark', 'footnotes', 'math', 'frontmatter', 'html'].forEach(function (k) {
      byId('set-' + k).addEventListener('change', function () { self.settings[k] = this.checked; self.saveSettings(); self.syncSettingsUI(); self.refreshView(); });
    });
    byId('set-sanitize').addEventListener('change', function () { self.settings.sanitize = this.checked; self.saveSettings(); self.refreshView(); });
    byId('set-theme').addEventListener('change', function () { self.setTheme(this.value); });
  };
  App.prototype.toggleSettings = function () { this.closeMenus(); if (this.dom.settings.classList.contains('hidden') && !this.dom.findbar.classList.contains('hidden')) this.closeFind(); this.dom.settings.classList.toggle('hidden'); this.syncSettingsUI(); };
  App.prototype.closeSettings = function () { this.dom.settings.classList.add('hidden'); this.updateChrome(); };
  App.prototype.setExtensions = function (map) { Object.assign(this.settings, map); this.saveSettings(); this.syncSettingsUI(); this.refreshView(); };

  /* ---------------- export / print ---------------- */
  App.prototype.buildExportHtml = function () {
    if (this.editor && this.editor.isEditing() && !this.editor.commit(false)) return null;
    var body = MF.renderDocument(this.li, this.blocks, this.renderOpts());
    var computed = getComputedStyle(document.documentElement);
    var names = ['--prose-font', '--heading-font', '--mono-font', '--font-size', '--line-height', '--line-width', '--bg', '--bg-image', '--fg', '--muted', '--accent', '--border', '--code-bg', '--code-bar', '--quote', '--quote-border-w', '--heading-rule', '--h1-size', '--h2-size', '--h3-size', '--h4-size', '--h5-size', '--h6-size', '--mark', '--link-underline', '--table-border-w', '--code-radius', '--tok-k', '--tok-s', '--tok-c', '--tok-n', '--tok-f', '--tok-t', '--tok-b', '--tok-a', '--tok-v', '--tok-d', '--tok-h'];
    var vars = names.map(function (name) { return name + ':' + computed.getPropertyValue(name).trim(); }).join(';');
    var katex = body.indexOf('class="katex') < 0 ? '' : (PF.isElectron ? '<!-- MARKFLOW_KATEX -->' : '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css">');
    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + MF.escapeHtml(this.fileName) + '</title>' + katex +
      '<style>:root{' + vars + '}</style><style>' + EXPORT_CSS + '</style></head><body class="markdown-body">' + body + '</body></html>';
  };
  App.prototype.exportHtml = async function () {
    if (!this.blocks.length) { this.toast('没有可导出的内容'); return false; }
    var name = this.fileName.replace(/\.[^.]+$/, '') + '.html', html = this.buildExportHtml(); if (html === null) return false;
    var r = await PF.export(name, html, [{ name: 'HTML', extensions: ['html'] }]);
    if (r && r.error) { this.toast('导出失败：' + r.error, 'error'); return false; }
    if (r) { this.toast('已导出 ' + (r.name || name)); return true; }
    return false;
  };
  App.prototype.exportPdf = async function () {
    if (!this.blocks.length) { this.toast('没有可导出的内容'); return false; }
    var name = this.fileName.replace(/\.[^.]+$/, '') + '.pdf', html = this.buildExportHtml(); if (html === null) return false;
    var r = await PF.pdf(html, this.fileName, name);
    if (r && r.error) { this.toast('导出失败：' + r.error, 'error'); return false; }
    if (r) { this.toast('已导出 ' + (r.name || name)); return true; }
    return false;
  };
  App.prototype.print = async function () {
    if (!this.blocks.length) { this.toast('没有可打印的内容'); return false; }
    var html = this.buildExportHtml(); if (html === null) return false;
    var r = await PF.print(html, this.fileName);
    if (r && r.error) { this.toast('打印失败：' + r.error, 'error'); return false; }
    return !!(r && r.printed);
  };

  /* ---------------- dialogs / chrome ---------------- */
  App.prototype.bindDialog = function () {
    var self = this, layer = byId('modal');
    layer.addEventListener('mousedown', function (e) { if (e.target === layer) self.closeDialog('cancel'); });
    layer.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); self.closeDialog('cancel'); return; }
      if (e.key === 'Enter' && e.target.tagName !== 'BUTTON' && self._modalDefault) { e.preventDefault(); self.closeDialog(self._modalDefault); return; }
      if (e.key === 'Tab') {
        var buttons = byId('modal-actions').querySelectorAll('button'); if (!buttons.length) return;
        var first = buttons[0], last = buttons[buttons.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
  };
  App.prototype.showDialog = function (opts) {
    var self = this;
    if (this._modalResolve) this.closeDialog('cancel');
    this.closeMenus();
    byId('modal-title').textContent = opts.title || '';
    byId('modal-message').textContent = opts.message || '';
    byId('modal-detail').textContent = opts.detail || '';
    var actions = byId('modal-actions'); actions.innerHTML = '';
    this._modalDefault = null;
    (opts.buttons || [{ id: 'cancel', label: '关闭' }]).forEach(function (spec) {
      var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn' + (spec.primary ? ' primary' : '') + (spec.danger ? ' danger' : '');
      btn.textContent = spec.label; btn.setAttribute('data-choice', spec.id);
      if (spec.default) { self._modalDefault = spec.id; btn.setAttribute('data-default', 'true'); }
      btn.addEventListener('click', function () { self.closeDialog(spec.id); });
      actions.appendChild(btn);
    });
    this._modalPrevious = document.activeElement;
    byId('modal').classList.remove('hidden');
    return new Promise(function (resolve) {
      self._modalResolve = resolve;
      var focus = actions.querySelector('[data-default]') || actions.querySelector('.primary') || actions.querySelector('button');
      if (focus) focus.focus();
    });
  };
  App.prototype.closeDialog = function (choice) {
    if (!this._modalResolve) return;
    var resolve = this._modalResolve; this._modalResolve = null;
    byId('modal').classList.add('hidden'); resolve(choice);
    var previous = this._modalPrevious; this._modalPrevious = null;
    if (previous && previous.isConnected && previous.focus) previous.focus({ preventScroll: true });
  };
  App.prototype.showLoading = function (text, p) {
    this.dom.loadText.textContent = text; this.setLoadProgress(p || 0); this.dom.loading.classList.remove('hidden');
  };
  App.prototype.setLoadProgress = function (p) {
    var value = Math.round(Math.max(0, Math.min(1, p || 0)) * 100);
    this.dom.loadBar.style.width = value + '%'; byId('load-progress').setAttribute('aria-valuenow', String(value));
  };
  App.prototype.hideLoading = function () { this.dom.loading.classList.add('hidden'); };
  App.prototype.toast = function (msg, type) {
    var t = this.dom.toast; t.textContent = msg; t.classList.toggle('error', type === 'error'); t.setAttribute('role', type === 'error' ? 'alert' : 'status');
    t.classList.remove('hidden'); t.classList.add('show');
    clearTimeout(this._toastT); this._toastT = setTimeout(function () { t.classList.remove('show'); setTimeout(function () { t.classList.add('hidden'); }, 220); }, type === 'error' ? 4800 : 2800);
  };
  App.prototype.refreshRecent = async function () {
    if (!PF.isElectron) { this.dom.recentWrap.classList.add('hidden'); return; }
    var r = await PF.recent();
    if (!r || !r.length) { this.dom.recentWrap.classList.add('hidden'); return; }
    this.dom.recentWrap.classList.remove('hidden');
    var h = [];
    for (var i = 0; i < r.length; i++) h.push('<li data-path="' + MF.escapeHtml(r[i].path) + '"><button type="button" class="recent-item" title="' + MF.escapeHtml(r[i].path) + '"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-doc"/></svg><span class="recent-name">' + MF.escapeHtml(r[i].name) + '</span><span class="rpath">' + MF.escapeHtml(r[i].path) + '</span></button></li>');
    this.dom.recentList.innerHTML = h.join('');
  };
  App.prototype.about = async function () { var info = await PF.info(); this.toast('MarkFlow v1.2 · ' + (info.electron ? 'Electron ' + info.electron : info.platform) + ' · 无文件大小上限'); };
  App.prototype.aboutLarge = function () { this.toast('虚拟化渲染：仅渲染可视区块（约40个节点）；Fenwick 树管理高度；编辑只重排单个区块。'); };

  App.prototype.action = function (act) {
    switch (act) {
      case 'open': return this.openFileDialog();
      case 'save': return this.save();
      case 'saveAs': return this.saveAs();
      case 'undo': return this.undo();
      case 'redo': return this.redo();
      case 'find': return this.openFind();
      case 'findNext': return this.findNext();
      case 'findPrev': return this.findPrev();
      case 'findClose': return this.closeFind();
      case 'outline': case 'toggleOutline': return this.toggleOutline();
      case 'source': case 'toggleSource': return this.toggleSource();
      case 'theme': case 'toggleTheme': return this.toggleTheme();
      case 'settings': return this.toggleSettings();
      case 'settingsClose': return this.closeSettings();
      case 'extCM': return this.setExtensions({ tables: false, tasks: false, strike: false, autolink: false, mark: false, footnotes: false, math: false, frontmatter: false, html: true });
      case 'extGFM': return this.setExtensions({ tables: true, tasks: true, strike: true, autolink: true, mark: false, footnotes: false, math: false, frontmatter: false, html: true });
      case 'extAll': return this.setExtensions({ tables: true, tasks: true, strike: true, autolink: true, mark: true, footnotes: true, math: true, frontmatter: true, html: true });
      case 'settingsReset':
        if (this.editor.isEditing() && !this.editor.commit(false)) return false;
        this.settings = Object.assign({}, DEFAULTS); this.saveSettings(); this.applySettings(); this.applyTheme(this.settings.theme); this.syncSettingsUI(); this.refreshView(); this.toast('已恢复默认设置'); return true;
      case 'export': return this.toggleMenu('export-menu');
      case 'exportHtml': return this.exportHtml();
      case 'exportPdf': return this.exportPdf();
      case 'print': return this.print();
      case 'new': return this.newFile();
      case 'zoomIn': return this.zoomText(1);
      case 'zoomOut': return this.zoomText(-1);
      case 'zoomReset': this.settings.fontSize = 16; this.applySettings(); this.saveSettings(); this.syncSettingsUI(); this.virt.invalidateAll(); return true;
      case 'demo': return this.openDemo();
      case 'largeDemo': return this.openLargeDemo();
      case 'clearRecent': var self = this; return PF.clearRecent().then(function () { self.refreshRecent(); self.toast('已清空最近打开'); return true; });
      case 'reload': return this.replaceDocument(function () { global.location.reload(); return true; });
      case 'about': return this.about();
      case 'aboutLarge': return this.aboutLarge();
      default:
        if (/^(paragraph|bold|italic|underline|strike|code|link|mark|h[1-6]|list|olist|quote|table|codeblock|image|hr|mathblock)$/.test(act)) return this.fmt(act);
    }
  };
  App.prototype.dispatch = function (act) {
    var self = this;
    try {
      return Promise.resolve(this.action(act)).catch(function (err) { self.toast('操作未完成：' + (err && err.message || err), 'error'); return false; });
    } catch (err) { this.toast('操作未完成：' + (err && err.message || err), 'error'); return Promise.resolve(false); }
  };

  App.prototype.bindToolbar = function () {
    var self = this;
    document.addEventListener('mousedown', function (e) {
      if (e.target.closest('#toolbar button')) e.preventDefault();
    });
    document.addEventListener('click', function (e) { var btn = e.target.closest('[data-act]'); if (btn && !btn.disabled) self.dispatch(btn.getAttribute('data-act')); });
  };
  App.prototype.bindMenus = function () {
    var self = this;
    document.addEventListener('keydown', function (e) {
      if (self._modalResolve) return;
      var trigger = e.target.closest && e.target.closest('[data-menu]');
      if (trigger && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault(); self.toggleMenu(trigger.getAttribute('data-menu'), true); return;
      }
      var menu = e.target.closest && e.target.closest('.dropdown'); if (!menu) return;
      var items = Array.prototype.filter.call(menu.querySelectorAll('button:not(:disabled)'), function (b) { return b.offsetParent !== null; });
      var pos = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        if (!items.length) return;
        var next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (pos + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next].focus();
      } else if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation(); self.closeMenus(true);
      } else if (e.key === 'Tab') {
        self.closeMenus(true);
      }
    });
    document.addEventListener('click', function (e) {
      var trigger = e.target.closest('[data-menu]');
      if (trigger) { e.preventDefault(); self.toggleMenu(trigger.getAttribute('data-menu')); return; }
      var theme = e.target.closest('[data-theme-value]');
      if (theme) { self.setTheme(theme.getAttribute('data-theme-value')); self.closeMenus(); self.toast('主题：' + self.themeName(self.settings.theme)); return; }
      if (e.target.closest('#toolbar [data-act="theme"],#toolbar [data-act="export"]')) return;
      if (e.target.closest('.dropdown [data-act]')) { self.closeMenus(); return; }
      if (!e.target.closest('.dropdown')) self.closeMenus();
    });
  };
  App.prototype.toggleMenu = function (id, focus) {
    var menu = byId(id);
    if (!menu) return;
    var opening = menu.classList.contains('hidden');
    this.closeMenus();
    if (!opening) return;
    this.closeSettings();
    if (!this.dom.findbar.classList.contains('hidden')) this.closeFind();
    menu.classList.remove('hidden');
    var items = menu.querySelectorAll('button');
    for (var i = 0; i < items.length; i++) items[i].setAttribute('role', 'menuitem');
    this.openMenu = id;
    var trigger = document.querySelector('[data-menu="' + id + '"],#toolbar [data-act="' + (id === 'theme-menu' ? 'theme' : 'export') + '"]');
    if (trigger) { trigger.setAttribute('aria-expanded', 'true'); trigger.classList.add('menu-open'); }
    if (id === 'theme-menu') this.syncThemeMenu();
    if (focus) { var selected = menu.querySelector('.active') || items[0]; if (selected) selected.focus(); }
  };
  App.prototype.closeMenus = function (restoreFocus) {
    var active = document.activeElement, oldId = this.openMenu;
    var menus = document.querySelectorAll('.dropdown');
    for (var i = 0; i < menus.length; i++) menus[i].classList.add('hidden');
    var triggers = document.querySelectorAll('[data-menu],#toolbar [data-act="theme"],#toolbar [data-act="export"]');
    for (var j = 0; j < triggers.length; j++) { triggers[j].setAttribute('aria-expanded', 'false'); triggers[j].classList.remove('menu-open'); }
    this.openMenu = null;
    if ((restoreFocus || (active && active.closest && active.closest('.dropdown'))) && oldId) {
      var trigger = document.querySelector('[data-menu="' + oldId + '"],#toolbar [data-act="' + (oldId === 'theme-menu' ? 'theme' : 'export') + '"]');
      if (trigger) trigger.focus({ preventScroll: true });
    }
  };
  App.prototype.makeThemeOption = function (value, name, colors) {
    var btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'theme-option'; btn.setAttribute('data-theme-value', value); btn.title = name;
    var swatch = document.createElement('span'); swatch.className = 'theme-swatch'; swatch.textContent = 'Aa';
    swatch.style.background = colors[0]; swatch.style.color = colors[1];
    var label = document.createElement('span'); label.className = 'theme-name'; label.textContent = name;
    btn.appendChild(swatch); btn.appendChild(label);
    return btn;
  };
  App.prototype.buildThemeMenu = function () {
    var grid = byId('theme-grid');
    if (!grid) return;
    grid.innerHTML = '';
    var names = Object.keys(THEME_NAMES);
    for (var i = 0; i < names.length; i++) grid.appendChild(this.makeThemeOption(names[i], THEME_NAMES[names[i]], THEME_SWATCHES[names[i]]));
    var typora = this.typoraThemes || {};
    var keys = Object.keys(typora);
    var tg = byId('typora-theme-grid'); tg.innerHTML = '';
    for (var j = 0; j < keys.length; j++) {
      var vars = typora[keys[j]];
      tg.appendChild(this.makeThemeOption('typora:' + keys[j], keys[j], [vars['--bg'] || '#ffffff', vars['--accent'] || vars['--fg'] || '#0969da']));
    }
    byId('typora-theme-section').classList.toggle('hidden', !keys.length);
    this.syncThemeMenu();
  };
  App.prototype.syncThemeMenu = function () {
    var current = this.settings.theme;
    var options = document.querySelectorAll('[data-theme-value]');
    for (var i = 0; i < options.length; i++) {
      var active = options[i].getAttribute('data-theme-value') === current;
      options[i].classList.toggle('active', active);
      options[i].setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    var label = byId('theme-current');
    if (label) label.textContent = this.themeName(current).replace(/^Typora · /, '');
  };

  /* Data-driven keymap: [predicate, handler, noPreventDefault?]; first match wins. */
  App.prototype.keymap = function () {
    var self = this;
    var mod = function (e) { return e.ctrlKey || e.metaKey; };
    var low = function (e) { return (e.key || '').toLowerCase(); };
    var byCode = function (c, shift) { return function (e) { return mod(e) && e.code === c && !!e.shiftKey === !!shift; }; };
    var byKey = function (ch, shift) { return function (e) { return mod(e) && low(e) === ch && !!e.shiftKey === !!shift; }; };
    var fmt = function (n) { return function () { self.dispatch(n); }; };
    var editing = function () { return self.editor.isEditing(); };
    var jump = function (idx) { return function () { if (self.editor.isEditing() && !self.editor.commit(false)) return; self.virt.scrollToIndex(typeof idx === 'function' ? idx() : idx); }; };
    return [
      [byKey('n'), function () { self.dispatch('new'); }],
      [byKey('s', true), function () { self.dispatch('saveAs'); }],
      [byKey('s'), function () { self.dispatch('save'); }],
      [byKey('o'), function () { self.dispatch('open'); }],
      [byKey('f'), function () { self.dispatch('find'); }],
      [byKey('p'), function () { self.dispatch('print'); }],
      [byKey(','), function () { self.dispatch('settings'); }],
      [byKey('k'), fmt('link')],
      [function (e) { return mod(e) && e.key === '\\'; }, function () { self.toggleOutline(); }],
      [function (e) { return mod(e) && e.key === '/'; }, function () { self.toggleSource(); }],
      [byKey('l', true), function () { self.toggleTheme(true); }],
      [function (e) { return mod(e) && !e.shiftKey && low(e) === 'b'; }, fmt('bold')],
      [function (e) { return mod(e) && !e.shiftKey && low(e) === 'i'; }, fmt('italic')],
      [function (e) { return mod(e) && !e.shiftKey && low(e) === 'u'; }, fmt('underline')],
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
      [function (e) { return mod(e) && !e.shiftKey && /^Digit[1-6]$/.test(e.code); }, function (e) { self.dispatch('h' + e.code.slice(5)); }],
      [byCode('Digit1', true), function () { self.toggleOutline(); }],
      [function (e) { return e.key === 'F3'; }, function (e) { if (e.shiftKey) self.findPrev(); else self.findNext(); }],
      [function (e) { return mod(e) && e.code === 'KeyG'; }, function (e) { if (e.shiftKey) self.findPrev(); else self.findNext(); }],
      [function (e) { return mod(e) && e.key === 'Home'; }, jump(0)],
      [function (e) { return mod(e) && e.key === 'End'; }, jump(function () { return self.blocks.length - 1; })],
      [function (e) { return mod(e) && e.code === 'Equal'; }, function () { self.zoomText(1); }],
      [function (e) { return mod(e) && e.code === 'Minus'; }, function () { self.zoomText(-1); }],
      [function (e) { return mod(e) && e.code === 'Digit0'; }, function () { self.action('zoomReset'); }],
      [function (e) { return e.key === 'Escape'; }, function () { if (self.openMenu) self.closeMenus(true); else if (!self.dom.findbar.classList.contains('hidden')) self.closeFind(); else self.closeSettings(); }, true]
    ];
  };
  App.prototype.bindKeys = function () {
    var self = this, map = this.keymap();
    document.addEventListener('keydown', function (e) {
      if (e.defaultPrevented || self._modalResolve) return;
      var target = e.target, tag = target && target.tagName;
      var formInput = /^(INPUT|SELECT|TEXTAREA)$/.test(tag) && !(target.classList && target.classList.contains('mf-src'));
      if (formInput) {
        var mod = e.ctrlKey || e.metaKey, key = (e.key || '').toLowerCase();
        if (!(e.key === 'F3' || e.key === 'Escape' || (mod && /^(f|o|s)$/.test(key)))) return;
      }
      for (var i = 0; i < map.length; i++) {
        if (map[i][0](e)) { if (!map[i][2]) e.preventDefault(); map[i][1](e); return; }
      }
    });
  };
  App.prototype.bindDrop = function () {
    var self = this, depth = 0;
    function hasFiles(e) { return !!(e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0); }
    document.addEventListener('dragenter', function (e) {
      if (!hasFiles(e)) return; e.preventDefault(); depth++; document.body.classList.add('dragging-file');
    });
    document.addEventListener('dragover', function (e) {
      if (!hasFiles(e)) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });
    document.addEventListener('dragleave', function (e) { if (hasFiles(e)) { depth = Math.max(0, depth - 1); if (!depth) document.body.classList.remove('dragging-file'); } });
    document.addEventListener('drop', async function (e) {
      var files = e.dataTransfer && e.dataTransfer.files; if (!files || !files.length) return;
      e.preventDefault(); depth = 0; document.body.classList.remove('dragging-file');
      var f = files[0];
      if (!/\.(md|markdown|mdown|mkd|mkdn|mdx|txt)$/i.test(f.name || '')) { self.toast('请选择 Markdown 或纯文本文件。', 'error'); return; }
      if (files.length > 1) self.toast('一次打开一个文件，已选择第一个。');
      try {
        if (PF.isElectron) { var p = PF.pathForFile(f); if (p) await self.openPath(p); }
        else await self.replaceDocument(async function () { var text = await f.text(); return self.openText(text, f.name, null); });
      } catch (err) { self.toast('打开失败：' + (err && err.message || err), 'error'); }
    });
  };
  App.prototype.resolveLocalPath = function (href) {
    if (!PF.isElectron) return null;
    if (/^[a-zA-Z]:[\\/]/.test(href) || /^\\\\/.test(href)) return href;
    if (!this.baseUrl && !/^[a-z][a-z0-9+.-]*:/i.test(href)) return null;
    try {
      var url = new URL(href, this.baseUrl || 'file:///'); if (url.protocol !== 'file:') return null;
      var p = decodeURIComponent(url.pathname.replace(/%(?![0-9a-fA-F]{2})/g, '%25'));
      if (url.host) p = '//' + url.host + p;
      if (/^\/[a-zA-Z]:\//.test(p)) p = p.slice(1);
      return p;
    } catch (e) { return null; }
  };
  App.prototype.bindPlatform = function () {
    var self = this;
    PF.onMenu(function (a) { self.dispatch(a && a.action); });
    PF.onOpenPath(function (p) { self.openPath(p).catch(function (err) { self.toast('打开失败：' + (err && err.message || err), 'error'); }); });
    global.addEventListener('beforeunload', function (e) { if (!PF.isElectron && self.dirty) { e.preventDefault(); e.returnValue = ''; } });
    this.dom.content.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a.mf-link'); if (!a || (!e.ctrlKey && !e.metaKey)) return;
      var custom = a.getAttribute('data-mf-url');
      var href = custom !== null ? custom : (a.getAttribute('href') || '');
      if (!href) return;
      e.preventDefault();
      var local = self.resolveLocalPath(href);
      if (local && /\.(md|markdown|mdown|mkd|mkdn|mdx|txt)$/i.test(local)) {
        self.openPath(local).catch(function (err) { self.toast('打开失败：' + (err && err.message || err), 'error'); });
      } else {
        Promise.resolve(PF.openExternal(href)).then(function (r) { if (r && r.error) self.toast('无法打开链接：' + r.error, 'error'); }).catch(function () { self.toast('无法打开链接。', 'error'); });
      }
    });
  };

  function boot() { var app = new App(); app.init(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof window !== 'undefined' ? window : globalThis);

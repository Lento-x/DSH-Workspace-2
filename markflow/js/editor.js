/*!
 * MarkFlow - WYSIWYG block editor
 * Ordinary blocks stay rendered while they are edited. Source editing is kept
 * for code, math, raw HTML, front matter and the document-wide source mode.
 * Only a changed block is serialized back to Markdown when its edit commits.
 */
(function (global) {
  'use strict';

  var MF = global.MF || (global.MF = {});
  var RAW_TYPES = { code: 1, math: 1, frontmatter: 1, html: 1 };
  var FORMAT_ACTION = /^(paragraph|bold|italic|underline|strike|code|link|mark|h[1-6]|list|olist|quote|table|codeblock|image|hr|mathblock)$/;

  function Editor(app) {
    this.app = app;
    this.editing = -1;
    this.lastIndex = -1;
    this.rich = false;
    this.changed = false;
    this.dirtyBefore = false;
    this.downX = 0;
    this.downY = 0;
    this.dragged = false;
    this.bind();
  }

  Editor.prototype.bind = function () {
    var self = this;
    var c = this.app.content;

    c.addEventListener('mousedown', function (e) {
      self.downX = e.clientX; self.downY = e.clientY; self.dragged = false;
    });
    c.addEventListener('mousemove', function (e) {
      if (e.buttons && (Math.abs(e.clientX - self.downX) > 4 || Math.abs(e.clientY - self.downY) > 4)) self.dragged = true;
    });
    c.addEventListener('click', function (e) { self.onClick(e); });
    c.addEventListener('dblclick', function (e) {
      if (self.app.settings.clickMode === 'double') {
        var i = self.blockIndexFrom(e.target);
        if (i >= 0) { e.preventDefault(); self.enter(i, { range: self.currentRange() }); }
      }
    });
    c.addEventListener('input', function (e) {
      if (e.target && e.target.classList.contains('mf-src')) {
        self.autoGrow(e.target);
        var i = self.blockIndexFrom(e.target);
        if (i >= 0) { self.app.virt.invalidate(i); self.markChanged(); }
      } else if (self.rich) {
        var view = e.target && e.target.closest ? e.target.closest('.mf-view') : null;
        if (view && self.blockIndexFrom(view) === self.editing) self.markChanged();
      }
    });
    c.addEventListener('keydown', function (e) { self.onKey(e); });
    c.addEventListener('focusin', function (e) {
      if (e.target && e.target.classList.contains('mf-src')) {
        var i = self.blockIndexFrom(e.target);
        if (i >= 0 && i !== self.editing) self.enter(i);
      }
    });
    c.addEventListener('focusout', function (e) {
      if (e.target && e.target.classList.contains('mf-src')) {
        setTimeout(function () {
          if (self.editing >= 0 && !self.rich && document.activeElement !== e.target) self.commit(false);
        }, 0);
      } else if (e.target && e.target.classList && e.target.classList.contains('mf-view')) {
        var view = e.target;
        setTimeout(function () {
          if (self.editing >= 0 && self.rich && document.activeElement !== view && !view.contains(document.activeElement)) self.commit(false);
        }, 0);
      }
    });

    document.addEventListener('selectionchange', function () { self.scheduleContext(); });
    this._marked = [];
    this._inlineMarkerGroups = [];
    this._inlineMarkerId = 1;
    this._contextScheduled = false;

    document.addEventListener('load', function (e) {
      var t = e.target;
      if (t && t.tagName === 'IMG') {
        var i = self.blockIndexFrom(t);
        if (i >= 0) self.app.virt.invalidate(i);
      }
    }, true);

    global.addEventListener('resize', function () { self.app.virt.invalidateAll(); });
  };

  Editor.prototype.blockIndexFrom = function (node) {
    var el = node && node.closest ? node.closest('.mf-block') : null;
    if (!el) return -1;
    var i = parseInt(el.getAttribute('data-idx'), 10);
    return isNaN(i) ? -1 : i;
  };

  Editor.prototype.currentRange = function () {
    var sel = global.getSelection();
    return sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
  };

  Editor.prototype.scheduleContext = function () {
    if (this._contextScheduled) return;
    this._contextScheduled = true;
    var self = this;
    requestAnimationFrame(function () { self._contextScheduled = false; self.updateContext(); });
  };

  Editor.prototype.linkUrl = function (anchor) {
    var custom = anchor.getAttribute('data-mf-url');
    if (custom !== null) return custom;
    var href = anchor.getAttribute('href') || '';
    var base = this.app.baseUrl || '';
    return base && href.indexOf(base) === 0 ? href.slice(base.length) : href;
  };

  Editor.prototype.syncMarkerState = function () {
    var groups = this._inlineMarkerGroups || [];
    for (var i = 0; i < groups.length; i++) {
      var group = groups[i], owner = group.owner;
      if (!owner.isConnected) continue;
      var roles = ['open', 'sep', 'url', 'close'];
      for (var j = 0; j < roles.length; j++) {
        var role = roles[j], span = group.spans[role];
        if (!span) continue;
        owner.setAttribute('data-mf-' + role, span.isConnected ? span.textContent : '');
      }
    }
  };

  Editor.prototype.makeDelimiter = function (owner, role, text) {
    var span = document.createElement('span');
    span.className = 'mf-delimiter mf-delimiter-' + role;
    span.contentEditable = 'true';
    span.spellcheck = false;
    span.setAttribute('data-mf-for', owner.getAttribute('data-mf-inline-id'));
    span.setAttribute('data-mf-role', role);
    span.textContent = text;
    return span;
  };

  Editor.prototype.createInlineMarkers = function (owner) {
    if (!owner.getAttribute('data-mf-inline-id')) owner.setAttribute('data-mf-inline-id', String(this._inlineMarkerId++));
    var tag = owner.tagName;
    var defaults = { open: '**', close: '**' };
    if (tag === 'STRONG' || tag === 'B') defaults = { open: '**', close: '**' };
    else if (tag === 'EM' || tag === 'I') defaults = { open: '*', close: '*' };
    else if (tag === 'U') defaults = { open: '<u>', close: '</u>' };
    else if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') defaults = { open: '~~', close: '~~' };
    else if (tag === 'MARK') defaults = { open: '==', close: '==' };
    else if (tag === 'CODE') defaults = { open: '`', close: '`' };
    else if (tag === 'A') defaults = { open: '[', sep: '](', url: this.linkUrl(owner), close: ')' };
    else defaults = { open: '$', close: '$' };
    function value(name) { var current = owner.getAttribute('data-mf-' + name); return current === null ? defaults[name] : current; }
    var group = { owner: owner, spans: {} };
    var parent = owner.parentNode;
    group.spans.open = this.makeDelimiter(owner, 'open', value('open'));
    parent.insertBefore(group.spans.open, owner);
    if (tag === 'A') {
      group.spans.sep = this.makeDelimiter(owner, 'sep', value('sep'));
      group.spans.url = this.makeDelimiter(owner, 'url', value('url'));
      group.spans.close = this.makeDelimiter(owner, 'close', value('close'));
      parent.insertBefore(group.spans.sep, owner.nextSibling);
      parent.insertBefore(group.spans.url, group.spans.sep.nextSibling);
      parent.insertBefore(group.spans.close, group.spans.url.nextSibling);
    } else {
      group.spans.close = this.makeDelimiter(owner, 'close', value('close'));
      parent.insertBefore(group.spans.close, owner.nextSibling);
    }
    owner.classList.add('mf-has-markers');
    this._inlineMarkerGroups.push(group);
    this.syncMarkerState();
  };

  Editor.prototype.updateInlineMarkers = function (view, marked) {
    var groups = this._inlineMarkerGroups || [];
    this.syncMarkerState();
    var keep = [];
    for (var i = 0; i < groups.length; i++) {
      var group = groups[i];
      var retain = view && view.contentEditable === 'true' && marked.indexOf(group.owner) >= 0;
      if (retain) { keep.push(group); continue; }
      var roles = Object.keys(group.spans);
      for (var j = 0; j < roles.length; j++) group.spans[roles[j]].remove();
      group.owner.classList.remove('mf-has-markers');
    }
    this._inlineMarkerGroups = keep;
    if (!view || view.contentEditable !== 'true') return;
    for (var k = 0; k < marked.length; k++) {
      var owner = marked[k];
      var exists = keep.some(function (group) { return group.owner === owner; });
      if (!exists) this.createInlineMarkers(owner);
    }
  };

  Editor.prototype.updateContext = function () {
    var app = this.app;
    var formats = {};
    var previousIdx = this._marked && this._marked.length ? this.blockIndexFrom(this._marked[0]) : -1;
    if (this._marked) {
      for (var m = 0; m < this._marked.length; m++) this._marked[m].classList.remove('mf-inline-context');
    }
    if (previousIdx >= 0) app.virt.invalidate(previousIdx);
    this._marked = [];
    if (this.editing >= 0 && !this.rich) {
      var rawBlock = app.blocks[this.editing];
      if (rawBlock && rawBlock.type === 'code') formats.codeblock = true;
      if (rawBlock && rawBlock.type === 'math') formats.mathblock = true;
      this.updateInlineMarkers(null, []);
      app.updateFormatButtons(formats);
      return;
    }
    var sel = global.getSelection();
    if (!sel || !sel.rangeCount) { this.updateInlineMarkers(null, []); app.updateFormatButtons(formats); return; }
    var node = sel.anchorNode;
    var el = node && (node.nodeType === 1 ? node : node.parentElement);
    var view = el && el.closest ? el.closest('.mf-view') : null;
    if (!view || !app.content.contains(view)) { this.updateInlineMarkers(null, []); app.updateFormatButtons(formats); return; }

    var marked = this._marked;
    function walk(start) {
      var current = start;
      while (current && current !== view) {
        var tag = current.tagName;
        if (!tag) break;
        var inline = false;
        if (tag === 'STRONG' || tag === 'B') { formats.bold = true; inline = true; }
        else if (tag === 'EM' || tag === 'I') { formats.italic = true; inline = true; }
        else if (tag === 'U') { formats.underline = true; inline = true; }
        else if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') { formats.strike = true; inline = true; }
        else if (tag === 'MARK') { formats.mark = true; inline = true; }
        else if (tag === 'CODE' && !(current.parentElement && current.parentElement.tagName === 'PRE')) { formats.code = true; inline = true; }
        else if (tag === 'A') { formats.link = true; inline = true; }
        else if (current.classList.contains('katex') || current.classList.contains('mf-math') || current.classList.contains('mf-math-inline')) { formats.mathblock = true; inline = true; }
        if (/^H[1-6]$/.test(tag)) formats[tag.toLowerCase()] = true;
        else if (tag === 'P') formats.paragraph = true;
        else if (tag === 'UL') formats.list = true;
        else if (tag === 'OL') formats.olist = true;
        else if (tag === 'BLOCKQUOTE') formats.quote = true;
        else if (tag === 'PRE') formats.codeblock = true;
        else if (tag === 'TABLE') formats.table = true;
        else if (tag === 'IMG') formats.image = true;
        if (inline && marked.indexOf(current) < 0) marked.push(current);
        current = current.parentElement;
      }
    }
    walk(el);
    var delimiter = el && el.closest ? el.closest('.mf-delimiter') : null;
    if (delimiter) {
      var owner = view.querySelector('[data-mf-inline-id="' + delimiter.getAttribute('data-mf-for') + '"]');
      if (owner) walk(owner);
    }
    if (el === view || /^(P|DIV|H[1-6]|LI|TD|TH|BLOCKQUOTE)$/.test(el.tagName)) {
      var children = el.childNodes;
      var left = children[sel.anchorOffset - 1];
      var right = children[sel.anchorOffset];
      if (left && left.nodeType === 1 && /^(STRONG|B|EM|I|U|DEL|S|STRIKE|MARK|CODE|A|SPAN|IMG)$/.test(left.tagName)) walk(left);
      if (right && right.nodeType === 1 && /^(STRONG|B|EM|I|U|DEL|S|STRIKE|MARK|CODE|A|SPAN|IMG)$/.test(right.tagName)) walk(right);
    }
    this.updateInlineMarkers(view, marked);
    for (var i = 0; i < marked.length; i++) marked[i].classList.add('mf-inline-context');
    var contextIdx = this.blockIndexFrom(view);
    if (contextIdx >= 0) app.virt.invalidate(contextIdx);
    app.updateFormatButtons(formats);
  };

  Editor.prototype.onClick = function (e) {
    var copy = e.target.closest('[data-copy]');
    if (copy) {
      var wrap = copy.closest('.mf-code-wrap');
      var code = wrap && wrap.querySelector('pre code');
      if (code) {
        var txt = code.textContent;
        var done = function () { copy.textContent = '已复制'; setTimeout(function () { copy.textContent = '复制'; }, 1200); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, done);
        else {
          var ta = document.createElement('textarea');
          ta.value = txt; document.body.appendChild(ta); ta.select();
          try { document.execCommand('copy'); } catch (err) {}
          ta.remove(); done();
        }
      }
      e.preventDefault(); e.stopPropagation();
      return;
    }

    var task = e.target.closest('.mf-task');
    if (task) {
      var ti = this.blockIndexFrom(task);
      if (ti >= 0) this.toggleTask(ti, task);
      e.preventDefault();
      return;
    }

    var idx = this.blockIndexFrom(e.target);
    if (idx < 0) return;
    this.lastIndex = idx;
    if (this.dragged) return;

    var specialRange = null;
    var math = e.target.closest('.katex,.mf-math');
    if (math) {
      e.preventDefault();
      specialRange = document.createRange();
      specialRange.selectNodeContents(math);
      var mathSel = global.getSelection(); mathSel.removeAllRanges(); mathSel.addRange(specialRange);
    }
    var link = e.target.closest('a');
    if (link && (e.ctrlKey || e.metaKey)) { e.preventDefault(); return; }
    if (link) e.preventDefault();

    if (this.app.settings.clickMode === 'single') {
      if (idx === this.editing) return;
      var range = specialRange;
      if (!range && document.caretRangeFromPoint) range = document.caretRangeFromPoint(e.clientX, e.clientY);
      if (!range) range = this.currentRange();
      this.enter(idx, { range: range });
    }
  };

  Editor.prototype.toggleTask = function (idx, checkbox) {
    var app = this.app;
    var targetId = app.blocks[idx] ? app.blocks[idx].id : null;
    if (this.editing >= 0) {
      this.commit(false);
      if (targetId !== null) idx = app.indexOfId(targetId);
    }
    var b = app.blocks[idx];
    if (!b) return;
    var raw = MF.blockRaw(app.li, b);
    var boxen = app.virt.nodes.get(idx);
    var which = boxen ? Array.prototype.indexOf.call(boxen.querySelectorAll('.mf-task'), checkbox) : 0;
    var seen = -1;
    var out = raw.replace(/(\[[ xX]\])(?=[ \t]|$)/g, function (m, g1) {
      seen++;
      if (seen !== which) return m;
      return g1.charAt(1) === ' ' ? '[x]' : '[ ]';
    });
    if (out !== raw) app.applyEdit(idx, out);
  };

  Editor.prototype.isRichBlock = function (b) {
    return this.app.mode !== 'source' && b && !RAW_TYPES[b.type] && b.type !== 'blank';
  };

  Editor.prototype.restoreRange = function (view, range) {
    if (!range || !view.contains(range.commonAncestorContainer)) return false;
    var sel = global.getSelection();
    sel.removeAllRanges(); sel.addRange(range);
    return true;
  };

  Editor.prototype.placeCaret = function (view, atStart) {
    var target = view;
    if (view.children.length) {
      target = atStart ? view.firstElementChild : view.lastElementChild;
      if (target.classList.contains('mf-table-wrap')) {
        var cells = target.querySelectorAll('th,td');
        if (cells.length) target = atStart ? cells[0] : cells[cells.length - 1];
      } else if (target.tagName === 'UL' || target.tagName === 'OL') {
        var items = target.querySelectorAll(':scope > li');
        if (items.length) target = atStart ? items[0] : items[items.length - 1];
      } else if (target.tagName === 'BLOCKQUOTE' && target.children.length) {
        target = atStart ? target.firstElementChild : target.lastElementChild;
      }
    }
    var marker = document.createTextNode('\u200b');
    target.insertBefore(marker, atStart ? target.firstChild : null);
    var range = document.createRange();
    range.setStart(marker, atStart ? 0 : 1);
    range.collapse(true);
    var sel = global.getSelection();
    sel.removeAllRanges(); sel.addRange(range);
  };

  Editor.prototype.prepareQuoteMarkers = function (view) {
    var paragraphs = view.querySelectorAll('blockquote p');
    for (var i = 0; i < paragraphs.length; i++) {
      var p = paragraphs[i];
      if (p.querySelector(':scope > .mf-quote-marker')) continue;
      var depth = 0, parent = p.parentElement;
      while (parent && parent !== view) { if (parent.tagName === 'BLOCKQUOTE') depth++; parent = parent.parentElement; }
      var marker = document.createElement('span');
      marker.className = 'mf-quote-marker';
      marker.contentEditable = 'true';
      marker.spellcheck = false;
      marker.textContent = new Array(depth + 1).join('> ');
      p.insertBefore(marker, p.firstChild);
    }
  };

  Editor.prototype.enter = function (idx, opts) {
    opts = opts || {};
    if (idx === this.editing) {
      if (opts.range && this.rich) {
        var current = this.app.virt.nodes.get(idx);
        var currentView = current && current.querySelector('.mf-view');
        if (currentView) this.restoreRange(currentView, opts.range);
      }
      return;
    }
    var app = this.app;
    var range = opts.range || this.currentRange();
    var targetId = app.blocks[idx] ? app.blocks[idx].id : null;
    this.commit(false);
    if (targetId !== null && app.indexOfId) { var ni = app.indexOfId(targetId); if (ni >= 0) idx = ni; }
    var el = app.virt.nodes.get(idx);
    var b = app.blocks[idx];
    if (!el || !b) return;

    this.editing = idx;
    this.lastIndex = idx;
    this.changed = false;
    this.dirtyBefore = app.dirty;
    this.rich = this.isRichBlock(b);

    if (this.rich) {
      var view = el.querySelector('.mf-view');
      if (!view) { this.editing = -1; this.rich = false; return; }
      el.classList.add('mf-editing', 'mf-rich-editing');
      view.contentEditable = 'true';
      view.spellcheck = false;
      var fixed = view.querySelectorAll('.katex, .mf-math-block, .mf-fnref');
      for (var i = 0; i < fixed.length; i++) fixed[i].contentEditable = 'false';
      this.prepareQuoteMarkers(view);
      if (opts.focus !== false) {
        try { view.focus({ preventScroll: true }); } catch (e) { view.focus(); }
      }
      if (!this.restoreRange(view, range)) this.placeCaret(view, !!opts.atStart);
    } else {
      var raw = MF.blockRaw(app.li, b);
      var ta = el.querySelector('.mf-src');
      if (!ta) {
        ta = document.createElement('textarea');
        ta.className = 'mf-src';
        ta.setAttribute('spellcheck', 'false');
        ta.setAttribute('wrap', 'soft');
        el.appendChild(ta);
      }
      ta.value = raw.replace(/\n$/, '');
      ta.dataset.hadNl = /\n$/.test(raw) ? '1' : '';
      el.classList.add('mf-editing', 'mf-raw-editing');
      this.autoGrow(ta);
      try {
        if (opts.focus !== false) ta.focus({ preventScroll: true });
        var caret = opts.atStart ? 0 : ta.value.length;
        ta.setSelectionRange(caret, caret);
      } catch (e2) { if (opts.focus !== false) ta.focus(); }
    }
    app.virt.invalidate(idx);
    app.updateChrome();
    this.updateContext();
  };

  Editor.prototype.autoGrow = function (ta) {
    ta.style.height = 'auto';
    ta.style.height = (ta.scrollHeight + 2) + 'px';
  };

  Editor.prototype.markChanged = function () {
    if (this.editing < 0) return;
    var firstChange = !this.changed;
    this.changed = true;
    if (firstChange) {
      this.app.dirty = true;
      this.app.updateTitle();
    }
    this.app.virt.invalidate(this.editing);
    this.scheduleContext();
  };

  Editor.prototype.commit = function (cancel) {
    var idx = this.editing;
    if (idx < 0) return true;
    var app = this.app;
    var el = app.virt.nodes.get(idx);
    var b = app.blocks[idx];
    if (!el || !b) { this.editing = -1; this.rich = false; this.changed = false; return false; }

    var wasRich = this.rich;
    var wasChanged = this.changed;
    var oldRaw = MF.blockRaw(app.li, b);
    var view = wasRich ? el.querySelector('.mf-view') : null;
    var newRaw = null;
    if (wasRich && wasChanged && !cancel) {
      try {
        this.syncMarkerState();
        var opts = Object.assign(app.renderOpts(), { hadNewline: /\n$/.test(oldRaw) });
        newRaw = MF.viewToMarkdown(view, opts);
      } catch (e) {
        app.toast('暂时无法回写此区块，请继续编辑或使用源码模式。');
        return false;
      }
    }

    this.editing = -1;
    this.rich = false;
    this.changed = false;
    this.scheduleContext();
    el.classList.remove('mf-editing', 'mf-rich-editing', 'mf-raw-editing');

    if (wasRich) {
      if (!view) return true;
      view.contentEditable = 'false';
      if (cancel) {
        view.innerHTML = MF.renderBlock(app.li, b, app.renderOpts(), 0);
        app.dirty = this.dirtyBefore;
        app.updateTitle();
      } else if (wasChanged && newRaw !== oldRaw) {
        app.applyEdit(idx, newRaw);
        return true;
      } else {
        app.dirty = wasChanged ? this.dirtyBefore : app.dirty;
        view.innerHTML = MF.renderBlock(app.li, b, app.renderOpts(), 0);
        app.updateTitle();
      }
      app.virt.invalidate(idx);
      return true;
    }

    var ta = el.querySelector('.mf-src');
    if (!ta) { app.virt.invalidate(idx); return true; }
    if (cancel) { ta.value = oldRaw.replace(/\n$/, ''); app.dirty = this.dirtyBefore; app.updateTitle(); app.virt.invalidate(idx); return true; }
    newRaw = ta.value + (ta.dataset.hadNl === '1' ? '\n' : '');
    if (newRaw === oldRaw) {
      var rawView = el.querySelector('.mf-view');
      if (rawView) rawView.innerHTML = MF.renderBlock(app.li, b, app.renderOpts(), 0);
      app.dirty = this.dirtyBefore; app.updateTitle();
      app.virt.invalidate(idx);
      return true;
    }
    app.applyEdit(idx, newRaw);
    return true;
  };

  Editor.prototype.selectionIndex = function () {
    var sel = global.getSelection();
    if (!sel || !sel.rangeCount) return -1;
    var anchor = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
    var focus = sel.focusNode && (sel.focusNode.nodeType === 1 ? sel.focusNode : sel.focusNode.parentElement);
    var a = anchor && anchor.closest('.mf-view');
    var f = focus && focus.closest('.mf-view');
    if (!a || !f) return -1;
    if (a !== f) return -2;
    return this.blockIndexFrom(a);
  };

  Editor.prototype.activeView = function () {
    var el = this.app.virt.nodes.get(this.editing);
    return el && el.querySelector('.mf-view');
  };

  Editor.prototype.ensureViewSelection = function (view) {
    var idx = this.selectionIndex();
    if (idx !== this.editing) this.placeCaret(view, false);
    var sel = global.getSelection();
    return sel && sel.rangeCount ? sel.getRangeAt(0) : null;
  };

  Editor.prototype.exec = function (command, value) {
    document.execCommand('styleWithCSS', false, false);
    return document.execCommand(command, false, value);
  };

  Editor.prototype.insertInline = function (range, tag, className, plainText) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    var collapsed = range.collapsed;
    if (collapsed) {
      el.textContent = '\u200b';
      range.insertNode(el);
      range = document.createRange();
      range.setStart(el.firstChild, 1); range.collapse(true);
    } else {
      var text = range.toString();
      var contents = range.extractContents();
      if (plainText) el.textContent = text;
      else el.appendChild(contents);
      range.insertNode(el);
      range = document.createRange();
      range.selectNodeContents(el);
    }
    var sel = global.getSelection();
    sel.removeAllRanges(); sel.addRange(range);
    return el;
  };

  Editor.prototype.tableHtml = function (text) {
    var lines = text.replace(/\r/g, '').split('\n').filter(function (l) { return l.trim(); });
    var rows = [];
    if (lines.length > 1 && /[|\t,]/.test(text)) {
      for (var i = 0; i < lines.length; i++) rows.push(lines[i].split(/\||\t|,/).map(function (c) { return c.trim(); }));
    } else {
      rows = [[text.trim() || '列 1', '列 2'], ['', '']];
    }
    var cols = 1;
    for (var r = 0; r < rows.length; r++) cols = Math.max(cols, rows[r].length);
    var html = '<div class="mf-table-wrap"><table class="mf-table"><thead><tr>';
    for (var c = 0; c < cols; c++) html += '<th>' + MF.escapeHtml(rows[0][c] || '') + '</th>';
    html += '</tr></thead><tbody>';
    if (rows.length === 1) rows.push(new Array(cols + 1).join(',').split(',').map(function () { return ''; }));
    for (var r2 = 1; r2 < rows.length; r2++) {
      html += '<tr>';
      for (var c2 = 0; c2 < cols; c2++) html += '<td>' + MF.escapeHtml(rows[r2][c2] || '') + '</td>';
      html += '</tr>';
    }
    return html + '</tbody></table></div><p><br></p>';
  };

  Editor.prototype.listSelection = function (view, range, ordered) {
    var anchor = range.commonAncestorContainer;
    var anchorEl = anchor.nodeType === 1 ? anchor : anchor.parentElement;
    if (anchorEl && anchorEl.closest('li')) {
      this.exec(ordered ? 'insertOrderedList' : 'insertUnorderedList');
      return;
    }
    var blocks = Array.prototype.filter.call(view.children, function (el) {
      return /^(P|DIV|H[1-6]|BLOCKQUOTE|PRE)$/.test(el.tagName) && range.intersectsNode(el);
    });
    if (!blocks.length) {
      var block = anchorEl && anchorEl.closest('p,h1,h2,h3,h4,h5,h6,div,blockquote,pre');
      if (block && block !== view) blocks = [block];
    }
    if (!blocks.length) return;
    var list = document.createElement(ordered ? 'ol' : 'ul');
    blocks[0].parentNode.insertBefore(list, blocks[0]);
    for (var i = 0; i < blocks.length; i++) {
      var item = document.createElement('li');
      while (blocks[i].firstChild) item.appendChild(blocks[i].firstChild);
      list.appendChild(item);
      blocks[i].remove();
    }
    this.placeCaret(view, false);
  };

  Editor.prototype.normalizeRichView = function (view) {
    var i;
    var headings = view.querySelectorAll('h1,h2,h3,h4,h5,h6');
    for (i = 0; i < headings.length; i++) headings[i].className = 'mf-h mf-h' + headings[i].tagName.slice(1);
    var paragraphs = view.querySelectorAll('p');
    for (i = 0; i < paragraphs.length; i++) paragraphs[i].classList.add('mf-p');
    var lists = view.querySelectorAll('ul,ol');
    for (i = 0; i < lists.length; i++) lists[i].classList.add('mf-list');
    var items = view.querySelectorAll('li');
    for (i = 0; i < items.length; i++) items[i].classList.add('mf-li');
    var quotes = view.querySelectorAll('blockquote');
    for (i = 0; i < quotes.length; i++) quotes[i].classList.add('mf-quote');
    var pres = view.querySelectorAll('pre');
    for (i = 0; i < pres.length; i++) pres[i].classList.add('mf-pre');
    var links = view.querySelectorAll('a[href]');
    for (i = 0; i < links.length; i++) links[i].classList.add('mf-link');
    var tables = view.querySelectorAll('table');
    for (i = 0; i < tables.length; i++) {
      tables[i].classList.add('mf-table');
      if (!tables[i].parentElement.classList.contains('mf-table-wrap')) {
        var wrap = document.createElement('div');
        wrap.className = 'mf-table-wrap';
        tables[i].parentElement.replaceChild(wrap, tables[i]);
        wrap.appendChild(tables[i]);
      }
    }
  };

  Editor.prototype.setLinkUrl = function (anchor, url) {
    anchor.href = url;
    anchor.setAttribute('data-mf-url', url);
    var id = anchor.getAttribute('data-mf-inline-id');
    if (id) {
      var view = anchor.closest('.mf-view');
      var target = view && view.querySelector('.mf-delimiter-url[data-mf-for="' + id + '"]');
      if (target) target.textContent = url;
    }
  };

  Editor.prototype.applyFormat = function (kind) {
    if (!FORMAT_ACTION.test(kind)) return false;
    var selectionIdx = this.selectionIndex();
    if (selectionIdx === -2) { this.app.toast('跨区块选择时，请分别设置各区块的格式。'); return true; }
    var range = selectionIdx >= 0 ? this.currentRange() : null;
    var idx = selectionIdx >= 0 ? selectionIdx : this.editing;
    if (idx < 0 && this.lastIndex >= 0 && this.app.blocks[this.lastIndex]) idx = this.lastIndex;
    if (idx < 0) return false;
    if (idx !== this.editing) this.enter(idx, { range: range });
    if (this.editing < 0) return false;
    if (!this.rich) return this.applyRawFormat(kind);

    var view = this.activeView();
    if (!view) return false;
    if (range) this.restoreRange(view, range);
    range = this.ensureViewSelection(view);
    if (!range) return false;
    var selected = range.toString();
    var collapsed = range.collapsed;
    var blockChange = true;

    switch (kind) {
      case 'bold': this.exec('bold'); blockChange = !collapsed; break;
      case 'italic': this.exec('italic'); blockChange = !collapsed; break;
      case 'underline': if (collapsed) { this.exec('underline'); blockChange = false; } else this.insertInline(range, 'u', '', false); break;
      case 'strike': this.exec('strikeThrough'); blockChange = !collapsed; break;
      case 'code': this.insertInline(range, 'code', 'mf-code', true); break;
      case 'mark': this.insertInline(range, 'mark', '', false); break;
      case 'link': {
        var anchorNode = range.commonAncestorContainer;
        var anchorEl = anchorNode.nodeType === 1 ? anchorNode : anchorNode.parentElement;
        var existing = anchorEl && anchorEl.closest ? anchorEl.closest('a') : null;
        var url = global.prompt('链接地址', existing ? this.linkUrl(existing) : 'https://');
        if (url === null) return true;
        if (existing) {
          this.setLinkUrl(existing, url);
          var linkRange = document.createRange(); linkRange.selectNodeContents(existing);
          var linkSel = global.getSelection(); linkSel.removeAllRanges(); linkSel.addRange(linkRange);
        } else if (collapsed) {
          var a = this.insertInline(range, 'a', 'mf-link', true);
          this.setLinkUrl(a, url); a.textContent = url;
          var afterLink = document.createRange(); afterLink.setStartAfter(a); afterLink.collapse(true);
          var linkSelection = global.getSelection(); linkSelection.removeAllRanges(); linkSelection.addRange(afterLink);
        } else {
          this.exec('createLink', url);
        }
        break;
      }
      case 'paragraph': this.exec('formatBlock', '<p>'); break;
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
        this.exec('formatBlock', '<' + kind + '>'); break;
      case 'list': this.listSelection(view, range, false); break;
      case 'olist': this.listSelection(view, range, true); break;
      case 'quote': this.exec('formatBlock', '<blockquote>'); break;
      case 'codeblock': this.exec('formatBlock', '<pre>'); break;
      case 'table': this.exec('insertHTML', this.tableHtml(selected)); break;
      case 'mathblock': this.exec('insertHTML', '<div class="mf-math-block mf-math-raw" data-mf-math="1">' + MF.escapeHtml(selected || '公式') + '</div><p><br></p>'); break;
      case 'image': {
        var src = global.prompt('图片地址', 'https://');
        if (src === null) return true;
        this.exec('insertHTML', '<img class="mf-img" src="' + MF.escapeHtml(src) + '" alt="' + MF.escapeHtml(selected || '图片') + '">');
        break;
      }
      case 'hr':
        range.collapse(false);
        var sel = global.getSelection(); sel.removeAllRanges(); sel.addRange(range);
        this.exec('insertHTML', '<hr>');
        break;
      default: return false;
    }
    this.normalizeRichView(view);
    this.prepareQuoteMarkers(view);
    if (blockChange) this.markChanged();
    view.focus();
    return true;
  };

  Editor.prototype.replaceRawSelection = function (ta, text, start, end) {
    ta.setRangeText(text, start, end, 'end');
    ta.focus();
    this.autoGrow(ta);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  };

  Editor.prototype.applyRawFormat = function (kind) {
    var el = this.app.virt.nodes.get(this.editing);
    var ta = el && el.querySelector('.mf-src');
    if (!ta) return false;
    var s = ta.selectionStart, e = ta.selectionEnd;
    var selected = ta.value.slice(s, e);
    if (kind === 'bold') return this.wrapSelection('**');
    if (kind === 'italic') return this.wrapSelection('*');
    if (kind === 'underline') return this.wrapSelection('<u>', '</u>');
    if (kind === 'strike') return this.wrapSelection('~~');
    if (kind === 'mark') return this.wrapSelection('==');
    if (kind === 'code') return this.wrapSelection('`');
    if (kind === 'link') return this.wrapSelection('[', '](https://)');
    if (kind === 'paragraph' || /^h[1-6]$/.test(kind) || kind === 'list' || kind === 'olist' || kind === 'quote') {
      var ls = ta.value.lastIndexOf('\n', s - 1) + 1;
      var le = ta.value.indexOf('\n', e); if (le < 0) le = ta.value.length;
      var lines = ta.value.slice(ls, le).split('\n');
      for (var i = 0; i < lines.length; i++) {
        if (kind === 'paragraph') lines[i] = lines[i].replace(/^ {0,3}(?:#{1,6}|>|[-*+]|\d{1,9}[.)])[ \t]*/, '');
        else if (/^h[1-6]$/.test(kind)) lines[i] = new Array(+kind.slice(1) + 1).join('#') + ' ' + lines[i].replace(/^ {0,3}#{1,6}[ \t]*/, '');
        else if (kind === 'list') lines[i] = '- ' + lines[i].replace(/^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+/, '');
        else if (kind === 'olist') lines[i] = (i + 1) + '. ' + lines[i].replace(/^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+/, '');
        else lines[i] = '> ' + lines[i].replace(/^ {0,3}>[ \t]?/, '');
      }
      this.replaceRawSelection(ta, lines.join('\n'), ls, le);
      return true;
    }
    if (kind === 'codeblock') this.replaceRawSelection(ta, '```\n' + selected + '\n```', s, e);
    else if (kind === 'mathblock') this.replaceRawSelection(ta, '$$\n' + selected + '\n$$', s, e);
    else if (kind === 'table') this.replaceRawSelection(ta, selected.indexOf('\n') >= 0 && selected.indexOf('|') >= 0 ? selected : '| ' + (selected || '列 1') + ' | 列 2 |\n|---|---|\n|  |  |', s, e);
    else if (kind === 'image') this.replaceRawSelection(ta, '![' + (selected || '描述') + '](https://)', s, e);
    else if (kind === 'hr') this.replaceRawSelection(ta, '\n\n---\n\n', e, e);
    else return false;
    return true;
  };

  var LIST_MARKER = /^([ \t]*)([-*+]|(\d{1,9})([.)]))([ \t]+|$)/;

  Editor.prototype.richBoundary = function (view, up) {
    var sel = global.getSelection();
    if (!sel || !sel.isCollapsed || !view.contains(sel.anchorNode)) return false;
    var test = document.createRange();
    test.selectNodeContents(view);
    if (up) test.setEnd(sel.anchorNode, sel.anchorOffset);
    else test.setStart(sel.anchorNode, sel.anchorOffset);
    return cleanBoundary(test.toString()).length === 0;
  };

  function cleanBoundary(text) { return text.replace(/[\s\u200b]/g, ''); }

  Editor.prototype.onKey = function (e) {
    var ta = e.target;
    var richView = ta && ta.closest ? ta.closest('.mf-view[contenteditable="true"]') : null;
    var raw = ta && ta.classList && ta.classList.contains('mf-src');
    if (!richView && !raw) return;
    if (e.key === 'Escape' && this.app.openMenu) return;

    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); this.commit(false); if (raw) ta.blur(); else richView.blur(); return; }
    if (e.key === 'Escape') { e.preventDefault(); this.commit(true); if (raw) ta.blur(); else richView.blur(); return; }

    if (richView) {
      if (e.key === 'Tab' || ((e.ctrlKey || e.metaKey) && (e.key === '[' || e.key === ']'))) {
        e.preventDefault();
        var out = e.key === 'Tab' ? e.shiftKey : e.key === ']';
        var anchor = global.getSelection().anchorNode;
        var anchorEl = anchor && (anchor.nodeType === 1 ? anchor : anchor.parentElement);
        if (anchorEl && anchorEl.closest('li')) this.exec(out ? 'outdent' : 'indent');
        else this.exec('insertText', out ? '' : '  ');
        this.normalizeRichView(richView);
        this.markChanged();
        return;
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        var up = e.key === 'ArrowUp';
        if (this.richBoundary(richView, up)) { e.preventDefault(); this.moveVertical(up); }
      }
      return;
    }

    if (e.key === 'Tab' || ((e.ctrlKey || e.metaKey) && (e.key === '[' || e.key === ']'))) {
      e.preventDefault();
      this.indentOutdent(ta, e.key === 'Tab' ? e.shiftKey : e.key === ']');
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      var pos = ta.selectionStart;
      if (pos !== ta.selectionEnd) return;
      var start = ta.value.lastIndexOf('\n', pos - 1) + 1;
      var line = ta.value.slice(start, pos);
      var m = LIST_MARKER.exec(line);
      if (!m) return;
      e.preventDefault();
      var rest = line.slice(m[0].length);
      if (rest.trim() === '') {
        ta.setRangeText('', start, pos, 'end');
        this.autoGrow(ta);
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        return;
      }
      var nextMarker = m[3] ? (String(parseInt(m[3], 10) + 1) + m[4]) : m[2];
      var prefix = m[1] + nextMarker + (m[5] || ' ');
      var tm = /^(\[[ xX]\])([ \t]+|$)/.exec(rest);
      if (tm) prefix += '[ ] ';
      ta.setRangeText('\n' + prefix, pos, pos, 'end');
      this.autoGrow(ta);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }

    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      var up = e.key === 'ArrowUp';
      var p = ta.selectionStart;
      if (p !== ta.selectionEnd) return;
      var lineStart = ta.value.lastIndexOf('\n', p - 1) + 1;
      var lineEnd = ta.value.indexOf('\n', p); if (lineEnd === -1) lineEnd = ta.value.length;
      var atFirst = lineStart === 0 && p <= lineEnd;
      var atLast = lineEnd === ta.value.length && p >= lineStart;
      if (up && !atFirst) return;
      if (!up && !atLast) return;
      e.preventDefault();
      this.moveVertical(up);
    }
  };

  Editor.prototype.indentOutdent = function (ta, out) {
    var s = ta.selectionStart, en = ta.selectionEnd;
    if (s !== en && ta.value.slice(s, en).indexOf('\n') !== -1) {
      var ls = ta.value.lastIndexOf('\n', s - 1) + 1;
      var le = ta.value.indexOf('\n', en); if (le === -1) le = ta.value.length;
      var seg = ta.value.slice(ls, le);
      var mod = out ? seg.replace(/^([ \t]{1,2}| {1,2})/gm, '') : seg.replace(/^/gm, '  ');
      ta.setRangeText(mod, ls, le, 'select');
    } else if (out) {
      var a = ta.value.lastIndexOf('\n', s - 1) + 1;
      if (ta.value.slice(a, s) === '  ') ta.setRangeText('', a, s, 'end');
    } else {
      ta.setRangeText('  ', s, en, 'end');
    }
    this.autoGrow(ta);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  };

  Editor.prototype.moveVertical = function (up) {
    var app = this.app;
    var from = this.editing;
    var idx = from;
    for (var guard = 0; guard < app.blocks.length; guard++) {
      idx += up ? -1 : 1;
      if (idx < 0 || idx >= app.blocks.length) return;
      if (app.blocks[idx].type !== 'blank') break;
    }
    var targetBlock = app.blocks[idx];
    var targetId = targetBlock ? targetBlock.id : null;
    this.commit(false);
    var target = (targetId !== null && app.indexOfId) ? app.indexOfId(targetId) : idx;
    if (target < 0) return;
    this.enter(target, { atStart: !up });
  };

  Editor.prototype.wrapSelection = function (before, after) {
    var el = this.app.virt.nodes.get(this.editing);
    var ta = el && el.querySelector('.mf-src');
    if (!ta) return false;
    var s = ta.selectionStart, e = ta.selectionEnd;
    var sel = ta.value.slice(s, e), close = after === undefined ? before : after;
    var toggle = before !== '[' && close.indexOf('](') < 0;
    if (toggle && sel.length >= before.length + close.length && sel.indexOf(before) === 0 && sel.slice(-close.length) === close) {
      ta.setRangeText(sel.slice(before.length, sel.length - close.length), s, e, 'select');
    } else if (toggle && s >= before.length && e + close.length <= ta.value.length &&
               ta.value.slice(s - before.length, s) === before && ta.value.slice(e, e + close.length) === close) {
      ta.setRangeText(sel, s - before.length, e + close.length, 'select');
    } else {
      ta.setRangeText(before + sel + close, s, e, 'select');
    }
    ta.focus();
    this.autoGrow(ta);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  };

  Editor.prototype.nativeHistory = function (command) {
    if (this.editing < 0) return false;
    if (this.rich) {
      var view = this.activeView();
      if (!view) return false;
      view.focus();
      this.exec(command);
      this.normalizeRichView(view);
      this.markChanged();
      return true;
    }
    var el = this.app.virt.nodes.get(this.editing);
    var ta = el && el.querySelector('.mf-src');
    if (!ta) return false;
    ta.focus();
    document.execCommand(command);
    this.autoGrow(ta);
    return true;
  };

  Editor.prototype.selectText = function (view, query, occurrence, focus) {
    if (!view || !query) return false;
    var walker = document.createTreeWalker(view, NodeFilter.SHOW_TEXT);
    var nodes = [], text = '', node;
    while ((node = walker.nextNode())) {
      var parent = node.parentElement;
      if (parent && parent.closest('.katex, .mf-code-bar, script, style, .mf-delimiter, .mf-quote-marker')) continue;
      nodes.push({ node: node, start: text.length });
      text += node.nodeValue;
    }
    var at = -1, from = 0, remaining = occurrence || 0, lower = text.toLowerCase(), needle = query.toLowerCase();
    do { at = lower.indexOf(needle, from); if (at >= 0) from = at + Math.max(1, needle.length); } while (at >= 0 && remaining-- > 0);
    if (at < 0) return false;
    var end = at + query.length;
    var range = document.createRange(), started = false;
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i], len = n.node.nodeValue.length;
      if (!started && at >= n.start && at < n.start + len) { range.setStart(n.node, at - n.start); started = true; }
      if (started && end >= n.start && end <= n.start + len) { range.setEnd(n.node, end - n.start); break; }
    }
    if (!started) return false;
    var sel = global.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    if (focus !== false) view.focus({ preventScroll: true });
    return true;
  };

  Editor.prototype.isEditing = function () { return this.editing >= 0; };
  Editor.prototype.FORMAT_ACTION = FORMAT_ACTION;

  MF.Editor = Editor;
})(typeof window !== 'undefined' ? window : globalThis);

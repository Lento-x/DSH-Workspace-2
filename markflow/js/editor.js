/*!
 * MarkFlow - WYSIWYG block editor
 * ---------------------------------------------------------------------------
 * A block shows its rendered form. Focusing it swaps in a source textarea that
 * auto-grows; leaving it re-lexes ONLY that block and splices the result back.
 *
 * The document model is a gap buffer of blocks over an immutable original text.
 * Untouched blocks keep pointing at their original offsets; an edited block
 * materialises its own raw string. So an edit costs O(block) and never
 * O(document) - editing a 50 MB file is as cheap as editing a 5 KB one, and no
 * pass over the whole buffer is needed until you save.
 */
(function (global) {
  'use strict';

  var MF = global.MF || (global.MF = {});

  function Editor(app) {
    this.app = app;
    this.editing = -1;
    this.downX = 0;
    this.downY = 0;
    this.dragged = false;
    this.bind();
  }

  /* ---------------------------------------------------------------------- *
   * Events - delegated on the content root, never per block, so cost stays
   * flat no matter how many nodes are live.
   * ---------------------------------------------------------------------- */
  Editor.prototype.bind = function () {
    var self = this;
    var c = this.app.content;

    c.addEventListener('mousedown', function (e) {
      self.downX = e.clientX; self.downY = e.clientY; self.dragged = false;
    });
    c.addEventListener('mousemove', function (e) {
      if (Math.abs(e.clientX - self.downX) > 4 || Math.abs(e.clientY - self.downY) > 4) self.dragged = true;
    });
    c.addEventListener('click', function (e) { self.onClick(e); });
    c.addEventListener('dblclick', function (e) {
      if (self.app.settings.clickMode === 'double') {
        var i = self.blockIndexFrom(e.target);
        if (i >= 0) { e.preventDefault(); self.enter(i); }
      }
    });
    c.addEventListener('input', function (e) {
      if (e.target && e.target.classList.contains('mf-src')) {
        self.autoGrow(e.target);
        var i = self.blockIndexFrom(e.target);
        if (i >= 0) self.app.virt.invalidate(i);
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
        // Delay so a click on another block can take over without a double commit.
        setTimeout(function () {
          if (self.editing >= 0 && document.activeElement !== e.target) self.commit(false);
        }, 0);
      }
    });

    // Images and other async media change a block's height after layout.
    document.addEventListener('load', function (e) {
      var t = e.target;
      if (t && t.tagName === 'IMG') {
        var i = self.blockIndexFrom(t);
        if (i >= 0) self.app.virt.invalidate(i);
      }
    }, true);

    global.addEventListener('resize', function () { self.app.virt.requestRender(); });
  };

  Editor.prototype.blockIndexFrom = function (node) {
    var el = node && node.closest ? node.closest('.mf-block') : null;
    if (!el) return -1;
    var i = parseInt(el.getAttribute('data-idx'), 10);
    return isNaN(i) ? -1 : i;
  };

  Editor.prototype.onClick = function (e) {
    var self = this;

    // Copy button on a code block.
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

    // Task-list checkbox toggles the underlying [ ] / [x] in the source.
    var task = e.target.closest('.mf-task');
    if (task) {
      var ti = this.blockIndexFrom(task);
      if (ti >= 0) this.toggleTask(ti, task);
      e.preventDefault();
      return;
    }

    var idx = this.blockIndexFrom(e.target);
    if (idx < 0) return;

    // Let a drag-select finish instead of hijacking it into edit mode.
    if (this.dragged) return;

    // Clicking a link should follow it, not open the editor.
    if (e.target.closest('a')) return;

    if (this.app.settings.clickMode === 'single') {
      // Clicking the already-edited block keeps the caret where it landed.
      if (idx === this.editing) return;
      this.enter(idx);
    }
  };

  Editor.prototype.toggleTask = function (idx, checkbox) {
    var app = this.app;
    var b = app.blocks[idx];
    if (!b) return;
    var raw = MF.blockRaw(app.li, b);
    var boxen = app.virt.nodes.get(idx);
    var which = boxen ? Array.prototype.indexOf.call(boxen.querySelectorAll('.mf-task'), checkbox) : 0;
    var seen = -1;
    var out = raw.replace(/(\[[ xX]\])(?=[ \t]|$)/g, function (m, g1, offset) {
      seen++;
      if (seen !== which) return m;
      return g1.charAt(1) === ' ' ? '[x]' : '[ ]';
    });
    if (out !== raw) app.applyEdit(idx, out);
  };

  /* ---------------------------------------------------------------------- *
   * Enter / leave edit mode
   * ---------------------------------------------------------------------- */
  Editor.prototype.enter = function (idx) {
    if (idx === this.editing) return;
    var app = this.app;
    var targetId = app.blocks[idx] ? app.blocks[idx].id : null;
    this.commit(false);
    if (targetId !== null && app.indexOfId) { var ni = app.indexOfId(targetId); if (ni >= 0) idx = ni; }
    var el = app.virt.nodes.get(idx);
    var b = app.blocks[idx];
    if (!el || !b) return;

    var raw = MF.blockRaw(app.li, b);
    var ta = el.querySelector('.mf-src');
    if (!ta) {
      ta = document.createElement('textarea');
      ta.className = 'mf-src';
      ta.setAttribute('spellcheck', 'false');
      ta.setAttribute('wrap', 'soft');
      el.appendChild(ta);
    }
    // The trailing newline belongs to the block's terminator, not its content.
    ta.value = raw.replace(/\n$/, '');
    ta.dataset.hadNl = /\n$/.test(raw) ? '1' : '';
    el.classList.add('mf-editing');
    this.editing = idx;
    this.autoGrow(ta);
    try {
      ta.focus({ preventScroll: true });
      var end = ta.value.length;
      ta.setSelectionRange(end, end);
    } catch (e) { ta.focus(); }
    app.virt.invalidate(idx);
    app.reportEdit(idx);
  };

  Editor.prototype.autoGrow = function (ta) {
    ta.style.height = 'auto';
    ta.style.height = (ta.scrollHeight + 2) + 'px';
  };

  /** Tab / Shift+Tab / Ctrl+[ / Ctrl+] : indent or outdent the selection. */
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
      if (ta.value.slice(a, s) === '  ') { ta.setRangeText('', a, s, 'end'); }
    } else {
      ta.setRangeText('  ', s, en, 'end');
    }
    this.autoGrow(ta);
  };

  /**
   * Commit (or cancel) the focused block. cancel=true discards the buffer and
   * restores the rendered form untouched.
   */
  Editor.prototype.commit = function (cancel) {
    var idx = this.editing;
    if (idx < 0) return;
    this.editing = -1;

    var app = this.app;
    var el = app.virt.nodes.get(idx);
    if (!el) return;
    var ta = el.querySelector('.mf-src');
    var b = app.blocks[idx];
    el.classList.remove('mf-editing');
    if (!ta || !b) { app.virt.invalidate(idx); return; }

    var oldRaw = MF.blockRaw(app.li, b);
    if (cancel) { ta.value = oldRaw.replace(/\n$/, ''); app.virt.invalidate(idx); return; }

    var newRaw = ta.value + (ta.dataset.hadNl === '1' ? '\n' : '');
    if (newRaw === oldRaw) {
      // Nothing changed: just re-render in case the view was hidden.
      var view = el.querySelector('.mf-view');
      if (view) view.innerHTML = MF.renderBlock(app.li, b, app.renderOpts(), 0);
      app.virt.invalidate(idx);
      return;
    }
    app.applyEdit(idx, newRaw);
  };

  /* ---------------------------------------------------------------------- *
   * Keyboard
   * ---------------------------------------------------------------------- */
  var LIST_MARKER = /^([ \t]*)([-*+]|(\d{1,9})([.)]))([ \t]+|$)/;

  Editor.prototype.onKey = function (e) {
    var ta = e.target;
    if (!ta || !ta.classList || !ta.classList.contains('mf-src')) return;
    var self = this;

    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); this.commit(false); ta.blur(); return; }
    if (e.key === 'Escape') { e.preventDefault(); this.commit(true); ta.blur(); return; }

    if (e.key === 'Tab' || ((e.ctrlKey || e.metaKey) && (e.key === '[' || e.key === ']'))) {
      e.preventDefault();
      this.indentOutdent(ta, e.key === 'Tab' ? e.shiftKey : e.key === ']');
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      var pos = ta.selectionStart;
      if (pos !== ta.selectionEnd) return;                       // let a selection be replaced
      var start = ta.value.lastIndexOf('\n', pos - 1) + 1;
      var line = ta.value.slice(start, pos);
      var m = LIST_MARKER.exec(line);
      if (!m) return;

      e.preventDefault();
      var rest = line.slice(m[0].length);
      if (rest.trim() === '') {
        // Empty item: exit the list instead of spawning another marker.
        ta.setRangeText('', start, pos, 'end');
        this.autoGrow(ta);
        return;
      }
      var nextMarker = m[3] ? (String(parseInt(m[3], 10) + 1) + m[4]) : m[2];
      var prefix = m[1] + nextMarker + (m[5] || ' ');
      // Carry a task checkbox forward, unchecked.
      var tm = /^(\[[ xX]\])([ \t]+|$)/.exec(rest);
      if (tm) prefix += '[ ] ';
      ta.setRangeText('\n' + prefix, pos, pos, 'end');
      this.autoGrow(ta);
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

  /** Move focus to the previous / next editable block, preserving column intent. */
  Editor.prototype.moveVertical = function (up) {
    var app = this.app;
    var from = this.editing;
    var idx = from;
    // Step past zero-height separator blocks.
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
    this.enter(target);
    var el = app.virt.nodes.get(target);
    var ta = el && el.querySelector('.mf-src');
    if (!ta) return;
    var caret = up ? ta.value.length : 0;
    try { ta.setSelectionRange(caret, caret); } catch (e) {}
  };

  /* ---------------------------------------------------------------------- *
   * Document-level editing API used by toolbar / shortcuts
   * ---------------------------------------------------------------------- */

  /** Wrap the selection in the focused source block with a marker pair. */
  Editor.prototype.wrapSelection = function (before, after) {
    var el = this.app.virt.nodes.get(this.editing);
    var ta = el && el.querySelector('.mf-src');
    if (!ta) return false;
    var s = ta.selectionStart, e = ta.selectionEnd;
    var sel = ta.value.slice(s, e);
    ta.setRangeText(before + sel + (after === undefined ? before : after), s, e, 'select');
    ta.focus();
    this.autoGrow(ta);
    return true;
  };

  Editor.prototype.isEditing = function () { return this.editing >= 0; };

  MF.Editor = Editor;

})(typeof window !== 'undefined' ? window : globalThis);

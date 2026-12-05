export const FORM_FIELDS_SCRIPT = `  // ---- Form fields, saved into state.fields by name or id ----

  var SKIP = { password: 1, file: 1, hidden: 1, submit: 1, button: 1, reset: 1, image: 1 };
  var TYPED = { text: 1, search: 1, email: 1, url: 1, tel: 1, number: 1, textarea: 1, '': 1 };
  function keyOf(el) { return el.getAttribute('name') || el.id || ''; }
  function typeOf(el) { return el.tagName === 'TEXTAREA' ? 'textarea' : el.tagName === 'SELECT' ? 'select' : (el.getAttribute('type') || 'text').toLowerCase(); }
  function isField(el) {
    if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA' && el.tagName !== 'SELECT')) return false;
    return !SKIP[typeOf(el)] && !!keyOf(el) && !el.hasAttribute('data-wb-ignore');
  }
  function typed(el) { return !!TYPED[typeOf(el)]; }
  function named(key) {
    return Array.prototype.filter.call(document.querySelectorAll('input, textarea, select'), function (el) { return isField(el) && keyOf(el) === key; });
  }
  function readField(key) {
    var els = named(key);
    if (!els.length) return undefined;
    var t = typeOf(els[0]);
    if (t === 'radio') {
      for (var i = 0; i < els.length; i++) if (els[i].checked) return els[i].value;
      return null;
    }
    if (t === 'checkbox') {
      if (els.length === 1) return els[0].checked;
      return els.filter(function (el) { return el.checked; }).map(function (el) { return el.value; });
    }
    if (t === 'select' && els[0].multiple) return Array.prototype.map.call(els[0].selectedOptions, function (o) { return o.value; });
    return els[0].value;
  }
  function showField(key, value) {
    named(key).forEach(function (el) {
      var t = typeOf(el);
      if (t === 'radio') el.checked = el.value === value;
      else if (t === 'checkbox') el.checked = Array.isArray(value) ? value.indexOf(el.value) >= 0 : !!value;
      else if (t === 'select' && el.multiple) Array.prototype.forEach.call(el.options, function (o) { o.selected = Array.isArray(value) && value.indexOf(o.value) >= 0; });
      else el.value = value === null || value === undefined ? '' : String(value);
    });
  }
  function fields() { return isObj(state[FIELDS]) ? state[FIELDS] : {}; }

  // The typing rule: the field the owner is in keeps their value. A remote write to it is held (with a
  // small marker) until they stop: on blur or after a second idle, their last value is written if they
  // typed; if they didn't, the held value is shown.
  var focus = null;
  function emit(key) {
    var value = readField(key);
    if (value === undefined) return;
    if (focus && focus.key === key) {
      focus.dirty = false;
      focus.held = undefined;
      unmark();
    }
    write({ op: 'set', path: [FIELDS, key], value: value });
    reportFocus();
  }
  function idle() {
    if (!focus) return;
    clearTimeout(focus.timer);
    focus.timer = setTimeout(function () {
      if (focus && focus.dirty && !focus.composing) emit(focus.key);
    }, IDLE_MS);
  }
  function mark(el, who) {
    unmark();
    var r = el.getBoundingClientRect();
    var m = document.createElement('span');
    m.setAttribute('data-wb-marker', '');
    m.textContent = 'changed by ' + who;
    m.style.cssText = 'position:absolute;z-index:2147483647;pointer-events:none;font:11px/1.4 system-ui,sans-serif;padding:1px 6px;border-radius:3px;background:#ffd866;color:#222;box-shadow:0 1px 2px rgba(0,0,0,.25)';
    m.style.left = r.left + window.scrollX + 'px';
    m.style.top = r.bottom + window.scrollY + 2 + 'px';
    (document.body || document.documentElement).appendChild(m);
    if (focus) focus.marker = m;
  }
  function unmark() {
    if (focus && focus.marker) {
      focus.marker.remove();
      focus.marker = null;
    }
  }
  document.addEventListener('focusin', function (e) {
    var el = e.target;
    if (!isField(el) || !typed(el)) return;
    focus = { key: keyOf(el), el: el, dirty: false, composing: false, held: undefined, timer: 0, marker: null };
  }, true);
  document.addEventListener('focusout', function (e) {
    if (!focus || e.target !== focus.el) return;
    var f = focus;
    clearTimeout(f.timer);
    if (f.dirty) emit(f.key);
    else if (f.held !== undefined) showField(f.key, f.held.value);
    unmark();
    focus = null;
  }, true);
  document.addEventListener('compositionstart', function (e) {
    if (focus && e.target === focus.el) {
      focus.composing = true;
      clearTimeout(focus.timer);
    }
  }, true);
  document.addEventListener('compositionend', function (e) {
    if (focus && e.target === focus.el) {
      focus.composing = false;
      focus.dirty = true;
      idle();
    }
  }, true);
  document.addEventListener('input', function (e) {
    var el = e.target;
    if (!isField(el)) return;
    if (focus && el === focus.el) {
      focus.dirty = true;
      if (!focus.composing) idle();
    } else emit(keyOf(el));
  }, true);
  document.addEventListener('change', function (e) {
    var el = e.target;
    if (!isField(el) || (focus && el === focus.el)) return;
    emit(keyOf(el));
  }, true);

  /** Remote field values go into the page, except the one the owner is typing in. */
  function showRemote(before, changes) {
    var now = fields();
    var old = isObj(before[FIELDS]) ? before[FIELDS] : {};
    var keys = Object.keys(now).concat(Object.keys(old).filter(function (k) { return !Object.prototype.hasOwnProperty.call(now, k); }));
    keys.forEach(function (key) {
      var value = Object.prototype.hasOwnProperty.call(now, key) ? now[key] : null;
      if (focus && focus.key === key) {
        if (JSON.stringify(value) === JSON.stringify(readField(key))) return;
        var by = null;
        (changes || []).forEach(function (c) { if (c && Array.isArray(c.path) && c.path[0] === FIELDS && c.path[1] === key) by = c.author; });
        focus.held = { value: value };
        mark(focus.el, by && by.kind === 'worker' ? by.name : by ? 'you' : 'someone else');
        return;
      }
      showField(key, value);
    });
  }

  // ---- Focus, reported so a content reload can put it back (and the host can tell when typing stops) ----

  function focusOf(el) {
    if (!el || el === document.body || el === document.documentElement || ours(el)) return null;
    var f;
    if (isField(el)) {
      var key = keyOf(el);
      f = { key: key, index: Math.max(0, named(key).indexOf(el)) };
      if (focus && focus.el === el) {
        if (focus.composing) f.composing = true;
        else if (focus.dirty && typed(el)) f.value = String(el.value);
      }
    } else if (el.isContentEditable || el.tabIndex >= 0) f = { selector: cssPath(el) };
    else return null;
    try {
      if (typeof el.selectionStart === 'number') {
        f.start = el.selectionStart;
        f.end = el.selectionEnd;
        if (el.selectionDirection) f.direction = el.selectionDirection;
      }
    } catch (err) {
      // a field type without a caret (email, number)
    }
    return f;
  }
  var focusTimer = 0;
  var lastFocus = 'null';
  function reportFocus() {
    if (focusTimer) return;
    focusTimer = setTimeout(function () {
      focusTimer = 0;
      if (rendering || !started) return;
      var f = focusOf(document.activeElement);
      var s = JSON.stringify(f);
      if (s === lastFocus) return;
      lastFocus = s;
      post({ type: 'focus', field: f });
    }, 0);
  }
  ['focusin', 'focusout', 'input', 'keyup', 'mouseup', 'select', 'selectionchange', 'compositionstart', 'compositionend'].forEach(function (ev) {
    document.addEventListener(ev, reportFocus, true);
  });
  function restoreFocus(f) {
    var el = null;
    if (typeof f.key === 'string') {
      var els = named(f.key);
      el = els[Math.min(f.index || 0, els.length - 1)] || null;
    } else if (typeof f.selector === 'string') {
      try { el = document.querySelector(f.selector); } catch (err) { el = null; }
    }
    if (!el || typeof el.focus !== 'function') return;
    // What the owner typed after the last save; the host has written it into state already.
    if (typeof f.value === 'string' && isField(el) && typed(el)) el.value = f.value;
    el.focus({ preventScroll: true });
    if (typeof f.start === 'number') {
      try { el.setSelectionRange(f.start, typeof f.end === 'number' ? f.end : f.start, f.direction || 'none'); } catch (err) {
        // a field type without a caret
      }
    }
  }
`;

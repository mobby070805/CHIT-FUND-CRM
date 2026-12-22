// Small progressive enhancements. Every page works without this file.
(function () {
  // Confirm before destructive actions: <form data-confirm="Delete?">
  document.addEventListener('submit', function (e) {
    var f = e.target;
    var msg = f.getAttribute('data-confirm');
    if (msg && !window.confirm(msg)) return e.preventDefault();
    // Stop double taps on slow mobile networks: <form data-busy="Uploading…">
    if (f.hasAttribute('data-busy')) {
      if (f.dataset.sent) return e.preventDefault();
      f.dataset.sent = '1';
      var b = f.querySelector('button:not([type=button])');
      if (b) { b.disabled = true; b.textContent = f.getAttribute('data-busy'); }
    }
  });
  // Re-enable busy buttons if the page comes back from the browser cache (Back button).
  window.addEventListener('pageshow', function (e) {
    if (e.persisted) location.reload();
  });

  // Copy to clipboard: <button data-copy="text">
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-copy]');
    if (b) {
      e.preventDefault();
      navigator.clipboard.writeText(b.getAttribute('data-copy')).then(function () {
        var old = b.innerHTML;
        b.textContent = 'Copied';
        setTimeout(function () { b.innerHTML = old; }, 1500);
      });
    }
    var t = e.target.closest('[data-toggle]');
    if (t) {
      e.preventDefault();
      var el = document.getElementById(t.getAttribute('data-toggle'));
      if (el) {
        el.hidden = !el.hidden;
        t.setAttribute('aria-expanded', String(!el.hidden));
      }
    }
    var sp = e.target.closest('[data-show-pw]');
    if (sp) {
      var pw = document.getElementById(sp.getAttribute('data-show-pw'));
      var show = pw.type === 'password';
      pw.type = show ? 'text' : 'password';
      sp.textContent = show ? 'Hide' : 'Show';
    }
    var p = e.target.closest('[data-print]');
    if (p) { e.preventDefault(); window.print(); }
  });

  var calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Chakra wheel: point at or tap a blade to read that month in the middle.
  document.querySelectorAll('[data-wheel]').forEach(function (w) {
    var svg = w.querySelector('svg.wheel'), big = w.querySelector('[data-wheel-big]'), small = w.querySelector('[data-wheel-small]');
    var base = [big.textContent, small.textContent];
    function pick(b) {
      svg.querySelectorAll('.on').forEach(function (x) { x.classList.remove('on'); });
      svg.classList.toggle('picked', !!b);
      if (b) b.classList.add('on');
      big.textContent = b ? b.getAttribute('data-big') : base[0];
      small.textContent = b ? b.getAttribute('data-small') : base[1];
    }
    svg.addEventListener('pointerover', function (e) { if (e.target.matches('.blade')) pick(e.target); });
    svg.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') pick(null); });
    document.addEventListener('pointerdown', function (e) { if (!svg.contains(e.target)) pick(null); });
    // Rows elsewhere on the page can light their blade: <div data-month="3">
    document.querySelectorAll('[data-month]').forEach(function (row) {
      row.addEventListener('pointerenter', function () { pick(svg.querySelector('[data-blade="' + row.getAttribute('data-month') + '"]')); });
      row.addEventListener('pointerleave', function () { pick(null); });
    });
  });

  // Cracker sparks: <div data-sparks="id:count"> fires once each time the count changes.
  document.querySelectorAll('[data-sparks]').forEach(function (el) {
    var p = el.getAttribute('data-sparks').split(':');
    try {
      if (localStorage.getItem('sparks-' + p[0]) === p[1]) return;
      localStorage.setItem('sparks-' + p[0], p[1]);
    } catch (e) { return; }
    if (calm || !el.animate) return;
    setTimeout(function () {
      var r = el.getBoundingClientRect(), colours = ['#EA5A2A', '#C62828', '#FEF0C7', '#B54708'];
      for (var i = 0; i < 36; i++) {
        var s = document.createElement('i'), a = Math.random() * 6.283, d = 90 + Math.random() * 150;
        s.className = 'spark';
        s.style.cssText = 'left:' + (r.left + r.width / 2) + 'px;top:' + (r.top + r.height / 2) + 'px;background:' + colours[i % 4];
        document.body.appendChild(s);
        s.animate(
          [{ transform: 'none', opacity: 1 }, { transform: 'translate(' + Math.cos(a) * d + 'px,' + (Math.sin(a) * d + 50) + 'px) scale(.2)', opacity: 0 }],
          { duration: 900 + Math.random() * 600, easing: 'cubic-bezier(.1,.8,.3,1)', fill: 'forwards' }
        ).onfinish = s.remove.bind(s);
      }
    }, 600);
  });

  // Plan picker: choosing an amount updates the totals. Without this file each amount is a normal link.
  document.querySelectorAll('[data-plans]').forEach(function (box) {
    var months = Number(box.getAttribute('data-plans')), goal = {};
    function put(name, to) {
      goal[name] = to;
      box.querySelectorAll('[data-v="' + name + '"]').forEach(function (el) {
        var from = calm ? to : Number(el.textContent.replace(/\D/g, '')), t0 = performance.now();
        (function tick(now) {
          if (goal[name] !== to) return;
          var k = calm ? 1 : Math.min(1, Math.max(0, (now - t0) / 300));
          el.textContent = '₹' + Math.round(from + (to - from) * k).toLocaleString('en-IN');
          if (k < 1) requestAnimationFrame(tick);
        })(t0);
      });
    }
    box.addEventListener('click', function (e) {
      var c = e.target.closest('[data-amount]');
      if (!c || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      box.querySelectorAll('[data-amount]').forEach(function (x) { x.removeAttribute('aria-current'); });
      c.setAttribute('aria-current', 'true');
      var a = Number(c.getAttribute('data-amount'));
      put('amount', a); put('pay', a * months); put('bonus', a); put('total', a * months + a);
      box.querySelector('[data-plan-cta]').href = c.href;
    });
  });

  // Change part of a page without a reload: <a data-swap> refreshes every [data-live] block.
  var swapNo = 0;
  function swap(url) {
    var no = ++swapNo;
    return fetch(url).then(function (r) {
      if (!r.ok || r.redirected) throw new Error('reload');
      return r.text();
    }).then(function (html) {
      if (no !== swapNo) return;
      var doc = new DOMParser().parseFromString(html, 'text/html');
      document.querySelectorAll('[data-live]').forEach(function (el) {
        var fresh = doc.querySelector('[data-live="' + el.getAttribute('data-live') + '"]');
        if (fresh) el.innerHTML = fresh.innerHTML;
      });
      history.replaceState(null, '', url);
    }).catch(function () { location.href = url; });
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest('a[data-swap]');
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    swap(a.href).then(function () {
      var cur = document.querySelector('a[data-swap][aria-current]');
      if (cur) cur.focus({ preventScroll: true });
    });
  });

  // Admin: search as you type on the registrations page. Elsewhere, Enter opens that page.
  var search = document.querySelector('[data-search]'), wait;
  if (search && document.querySelector('[data-live="registrations"]')) {
    search.addEventListener('input', function () {
      clearTimeout(wait);
      wait = setTimeout(function () {
        var u = new URL(location.href);
        u.searchParams.delete('page');
        if (search.value.trim()) u.searchParams.set('q', search.value.trim()); else u.searchParams.delete('q');
        swap(u.href);
      }, 250);
    });
  }

  // Admin: click anywhere on a row to open it: <tr data-href>
  document.addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-href]');
    if (tr && !e.target.closest('a, button, form') && !String(getSelection())) location.href = tr.getAttribute('data-href');
  });

  // Admin: the Remind link opens WhatsApp; log the reminder in the background and show it without reloading.
  function markReminded(id) {
    var el = document.getElementById(id);
    if (el) { el.textContent = 'Just now'; el.className = 'font-semibold text-green'; }
  }
  document.addEventListener('submit', function (e) {
    if (e.target.getAttribute('data-reminded')) markReminded(e.target.getAttribute('data-reminded'));
  });
  document.addEventListener('click', function (e) {
    var a = e.target.closest('a[data-remind]');
    if (!a) return;
    fetch(a.getAttribute('data-remind'), {
      method: 'POST',
      credentials: 'same-origin',
      keepalive: true,
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-requested-with': 'fetch' },
      body: '_csrf=' + encodeURIComponent(a.getAttribute('data-csrf')),
    }).catch(function () {});
    markReminded(a.getAttribute('data-reminded'));
  });

  // "Select all" ticks every checkbox with that name in the same form.
  document.querySelectorAll('[data-check-all]').forEach(function (all) {
    var boxes = all.form.querySelectorAll('input[name="' + all.getAttribute('data-check-all') + '"]');
    all.addEventListener('change', function () { boxes.forEach(function (b) { b.checked = all.checked; }); });
    boxes.forEach(function (b) { b.addEventListener('change', function () { all.checked = Array.from(boxes).every(function (x) { return x.checked; }); }); });
  });

  // Admin: monthly amounts typed as a list show as the buttons customers will see.
  document.querySelectorAll('[data-amounts]').forEach(function (f) {
    var out = document.getElementById(f.getAttribute('data-amounts'));
    function show() {
      out.textContent = '';
      (f.value.match(/\d+/g) || []).forEach(function (n) {
        var s = document.createElement('span');
        s.className = 'pill pill-brand';
        s.textContent = '₹' + Number(n).toLocaleString('en-IN');
        out.appendChild(s);
      });
    }
    f.addEventListener('input', show);
    show();
  });

  // Admin: new registration shows what the customer pays and gets.
  document.querySelectorAll('[data-total]').forEach(function (f) {
    var out = f.querySelector('[data-total-out]');
    function show() {
      var a = parseInt(f.amount.value, 10), m = parseInt(f.months.value, 10), rs = function (n) { return '₹' + n.toLocaleString('en-IN'); };
      out.hidden = !(a > 0 && m > 0);
      if (!out.hidden) out.textContent = 'Pays ' + rs(a * m) + ' over ' + m + ' months, gets crackers worth ' + rs(a * m + a);
    }
    f.addEventListener('input', show);
    show();
  });

  // Admin: WhatsApp message previews with sample details, and buttons that add a detail.
  var lastWa = null, sample = {
    name: 'Ravi', amount: '₹500', reg_no: 'CHIT2027D0060', month_no: '2', months: '10', month: 'January 2027', due: '05 Jan 2027', paid: '₹500', pending: '₹4,500',
    paid_months: '1', phone: '98765 43210', password: 'abc23xyz', link: location.origin + '/', stage: 'on the way', note: 'LR 12345.', overdue_months: '1'
  };
  document.querySelectorAll('textarea[data-wa]').forEach(function (t) {
    var b = document.createElement('p');
    b.className = 'wa-bubble';
    t.after(b);
    function show() { b.textContent = t.value.replace(/\{(\w+)\}/g, function (m, k) { return sample[k] === undefined ? m : sample[k]; }); }
    t.addEventListener('input', show);
    t.addEventListener('focus', function () { lastWa = t; });
    show();
  });
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-insert]');
    var t = b && (lastWa || document.querySelector('textarea[data-wa]'));
    if (!t) return;
    if (!lastWa) t.selectionStart = t.value.length;
    t.focus();
    t.setRangeText(b.getAttribute('data-insert'), t.selectionStart, t.selectionEnd, 'end');
    t.dispatchEvent(new Event('input', { bubbles: true }));
  });

  // Open the calendar from anywhere in the field, not only its small icon.
  document.querySelectorAll('[data-calendar]').forEach(function (f) {
    f.addEventListener('click', function () { try { f.showPicker(); } catch (e) { /* older browser: the icon still works */ } });
  });

  // Admin bell: look for new customers and payments every 20 seconds and pop up the new ones.
  var bell = document.querySelector('[data-bell]');
  if (bell) {
    var pageTitle = document.title;
    var lastNote = function () { return Number(bell.querySelector('[data-bell-list]').getAttribute('data-last')); };
    var count = function () {
      var n = bell.querySelector('[data-bell-count]');
      document.title = (n ? '(' + n.getAttribute('data-bell-count') + ') ' : '') + pageTitle;
    };
    var seen = function () {
      var n = bell.querySelector('[data-bell-count]');
      if (!bell.open || !n) return;
      n.remove();
      count();
      fetch('/admin/notifications/seen', { method: 'POST', body: new URLSearchParams({ _csrf: bell.getAttribute('data-bell'), id: lastNote() }) });
    };
    var pop = function (note) {
      var box = document.querySelector('.toasts');
      if (!box) {
        box = document.createElement('div');
        box.className = 'toasts';
        box.setAttribute('role', 'status');
        document.body.append(box);
      }
      var t = note.cloneNode(true);
      box.append(t);
      setTimeout(function () { t.remove(); }, 10000);
    };
    var check = function () {
      fetch('/admin/notifications').then(function (r) {
        if (r.redirected) return clearInterval(timer); // logged out
        return r.ok ? r.text() : null;
      }).then(function (html) {
        if (!html) return;
        var old = lastNote(), fresh = document.createElement('div');
        fresh.innerHTML = html;
        var pending = fresh.querySelector('[data-bell-list]').getAttribute('data-pending-now');
        document.querySelectorAll('[data-pending]').forEach(function (b) { b.textContent = pending; b.hidden = pending === '0'; });
        if (Number(fresh.querySelector('[data-bell-list]').getAttribute('data-last')) === old) return;
        bell.innerHTML = fresh.innerHTML;
        count();
        seen();
        Array.from(bell.querySelectorAll('[data-note]')).filter(function (n) { return Number(n.getAttribute('data-note')) > old; }).slice(0, 3).forEach(pop);
      }).catch(function () { /* offline: try again next time */ });
    };
    var timer = setInterval(check, 20000);
    bell.addEventListener('toggle', seen);
    document.addEventListener('click', function (e) { if (!bell.contains(e.target)) bell.open = false; });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') bell.open = false; });
    count();
  }

  // Friendly field checks while typing: <input data-check="regex">
  document.querySelectorAll('[data-check]').forEach(function (f) {
    var re = new RegExp(f.getAttribute('data-check'));
    function mark(done) {
      var v = f.value.trim(), ok = re.test(v);
      f.classList.toggle('ok', ok);
      f.classList.toggle('bad', !ok && done && v !== '');
    }
    f.addEventListener('input', function () { mark(f.classList.contains('bad')); });
    f.addEventListener('blur', function () { mark(true); });
    mark(false);
  });

  // Drop a screenshot onto the upload box.
  document.querySelectorAll('[data-drop]').forEach(function (box) {
    var input = box.querySelector('input[type=file]');
    ['dragover', 'dragleave', 'drop'].forEach(function (ev) {
      box.addEventListener(ev, function (e) {
        e.preventDefault();
        box.classList.toggle('drop-over', ev === 'dragover');
        if (ev === 'drop' && e.dataTransfer.files.length) {
          input.files = e.dataTransfer.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
    });
  });

  document.addEventListener('click', function (e) {
    // Enlarge a picture on the same page: <a data-zoom href="image">
    var z = e.target.closest('a[data-zoom]');
    if (z && window.HTMLDialogElement && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      var d = document.createElement('dialog'), im = document.createElement('img');
      d.className = 'zoom'; im.src = z.href; im.alt = 'Payment screenshot';
      d.appendChild(im); document.body.appendChild(d);
      d.addEventListener('click', function () { d.close(); });
      d.addEventListener('close', function () { d.remove(); });
      d.showModal();
    }
    // Fill a field from a suggestion: <button data-fill="inputId">text</button>
    var f = e.target.closest('[data-fill]');
    if (f) { var i = document.getElementById(f.getAttribute('data-fill')); i.value = f.getAttribute('data-value') || f.textContent.trim(); i.focus(); i.dispatchEvent(new Event('input', { bubbles: true })); }
  });

  // Auto-submit filter selects: <select data-autosubmit>
  document.addEventListener('change', function (e) {
    if (e.target.hasAttribute('data-autosubmit')) e.target.form.submit();
  });

  // Keep the submit button off until every box is ticked: <form data-need-ticks>
  document.querySelectorAll('form[data-need-ticks]').forEach(function (f) {
    var btn = f.querySelector('button:not([type=button])');
    function sync() { btn.disabled = !!f.querySelector('input[type=checkbox]:not(:checked)'); }
    f.addEventListener('change', sync);
    window.addEventListener('pageshow', sync); // the browser may restore ticks after a reload
    sync();
  });

  // Shrink photos before upload: <input type="file" data-compress data-preview="imgId">
  document.querySelectorAll('input[type=file][data-compress]').forEach(function (input) {
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      var prev = input.getAttribute('data-preview') && document.getElementById(input.getAttribute('data-preview'));
      if (!file || !/^image\//.test(file.type)) return;
      if (prev) { prev.src = URL.createObjectURL(file); prev.hidden = false; }
      var box = input.closest('label');
      var lab = box && box.querySelector('[data-file-label]');
      var hint = box && box.querySelector('[data-file-hint]');
      if (lab) lab.lastChild.textContent = 'Change screenshot';
      if (hint) hint.textContent = file.name;
      if (file.size < 400 * 1024 || !window.DataTransfer) return;
      var img = new Image();
      img.onload = function () {
        var max = 1600, w = img.naturalWidth, h = img.naturalHeight;
        var s = Math.min(1, max / Math.max(w, h));
        var cv = document.createElement('canvas');
        cv.width = Math.round(w * s); cv.height = Math.round(h * s);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        cv.toBlob(function (blob) {
          if (!blob || blob.size >= file.size) return;
          var dt = new DataTransfer();
          dt.items.add(new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }));
          input.files = dt.files;
        }, 'image/jpeg', 0.75);
      };
      img.src = URL.createObjectURL(file);
    });
  });

  // Print pages: <body data-autoprint>
  if (document.body.hasAttribute('data-autoprint')) window.addEventListener('load', function () { setTimeout(window.print, 300); });
})();

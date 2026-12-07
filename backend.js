/* HealthVault - backend.js
   Talks to Supabase (auth, database, file storage).
   If config.js still has the placeholders, the app runs in demo mode:
   sample data stays on screen and nothing is saved.
   Sections: 1 Setup & helpers  2 Dialogs  3 Login  4 Page guard + sidebar
             5 Overview  6 Records  7 Analytics  8 Family  9 Check-in  10 Settings */

(function () {
  'use strict';

  /* ---------- 1. Setup & helpers ---------- */
  var cfg = window.HV_CONFIG || {};
  var live = !!(window.supabase && cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY &&
    cfg.SUPABASE_URL.indexOf('YOUR_') === -1 && cfg.SUPABASE_ANON_KEY.indexOf('YOUR_') === -1);
  var sb = live ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;
  var page = (location.pathname.split('/').pop() || 'index.html').replace('.html', '') || 'index';
  var user = null, profile = null, members = [];

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtDate(d) {
    return new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function mb(bytes) { return (bytes / 1048576).toFixed(1) + ' MB'; }
  function say(msg) { alert(msg); }

  function toast(msg) {
    var t = document.createElement('div');
    t.className = 'toast';
    t.setAttribute('role', 'status');
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 3200);
  }

  function pillClass(status) {
    if (status === 'Active' || status === 'High') return ' orange';
    if (status === 'Normal' || status === 'Done') return '';
    return ' gray';
  }
  var ICONS = { 'Lab Report': 'lab', 'Prescription': 'rx', 'Radiology': 'xray', 'Vaccination': 'vaccine' };

  function fail(err) {
    console.error(err);
    toast((err && err.message) || 'Something went wrong. Please try again.');
  }

  // ABHA number: digits only, stops at 14, dash appears right after the 2nd, 6th and 10th digit: 12-3456-7890-1234
  function formatAbha(raw, trailingDash) {
    var d = String(raw || '').replace(/\D/g, '').slice(0, 14);
    var out = [d.slice(0, 2), d.slice(2, 6), d.slice(6, 10), d.slice(10, 14)].filter(Boolean).join('-');
    if (trailingDash && (d.length === 2 || d.length === 6 || d.length === 10)) out += '-';
    return out;
  }
  function maskAbha(input) {
    if (!input) return;
    input.maxLength = 17;
    var prev = input.value || '';
    input.addEventListener('input', function () {
      var deleting = input.value.length < prev.length;   // backspace: don't re-add the dash, or it could never be deleted
      input.value = formatAbha(input.value, !deleting);
      prev = input.value;
    });
  }

  /* ---------- 2. Dialogs: one small form builder used everywhere ---------- */
  // fields: [{name,label,type,required,options,value,min,max,accept,placeholder}]
  function openForm(title, fields, submitLabel, onSubmit) {
    var d = document.createElement('dialog');
    d.className = 'modal';
    var html = '<form class="modal-form" novalidate><h3>' + esc(title) + '</h3>';
    fields.forEach(function (f, i) {
      var id = 'f' + i, req = f.required ? ' required' : '';
      html += '<label for="' + id + '">' + esc(f.label) + (f.optional ? ' <span class="opt">(optional)</span>' : '') + '</label>';
      if (f.type === 'select') {
        html += '<select class="input" id="' + id + '" name="' + f.name + '"' + req + '>';
        f.options.forEach(function (o) {
          var v = typeof o === 'string' ? o : o.value, l = typeof o === 'string' ? o : o.label;
          html += '<option value="' + esc(v) + '"' + (String(f.value) === String(v) ? ' selected' : '') + '>' + esc(l) + '</option>';
        });
        html += '</select>';
      } else {
        html += '<input class="input" id="' + id + '" name="' + f.name + '" type="' + (f.type || 'text') + '"' + req +
          (f.value != null ? ' value="' + esc(f.value) + '"' : '') +
          (f.min != null ? ' min="' + f.min + '"' : '') + (f.max != null ? ' max="' + f.max + '"' : '') +
          (f.accept ? ' accept="' + f.accept + '"' : '') +
          (f.placeholder ? ' placeholder="' + esc(f.placeholder) + '"' : '') + '>';
      }
    });
    html += '<p class="form-msg" role="alert"></p><div class="actions">' +
      '<button type="button" class="outline auto-width" data-cancel>Cancel</button>' +
      '<button type="submit" class="btn">' + esc(submitLabel) + '</button></div></form>';
    d.innerHTML = html;
    document.body.appendChild(d);

    var form = $('form', d), msg = $('.form-msg', d), submit = $('[type=submit]', d);
    fields.forEach(function (f, i) { if (f.mask === 'abha') maskAbha($('#f' + i, d)); });
    function close() { d.close(); d.remove(); }
    $('[data-cancel]', d).addEventListener('click', close);
    d.addEventListener('cancel', function (e) { e.preventDefault(); close(); });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!form.checkValidity()) { form.reportValidity(); return; }
      var values = {};
      new FormData(form).forEach(function (v, k) { values[k] = v; });
      msg.textContent = '';
      submit.disabled = true;
      // Read picked files into memory first: some phone file pickers hand over files that upload as empty otherwise
      Promise.all(Object.keys(values).filter(function (k) { return values[k] instanceof File; }).map(function (k) {
        var f = values[k];
        return f.arrayBuffer().then(function (buf) {
          var blob = new Blob([buf], { type: f.type || 'application/octet-stream' });
          blob.name = f.name; values[k] = blob;
        });
      })).then(function () { return onSubmit(values); }).then(function () { close(); }, function (err) {
        msg.textContent = (err && err.message) || 'Could not save. Please try again.';
        submit.disabled = false;
      });
    });
    d.showModal();
    var first = $('input,select', d); if (first) first.focus();
  }

  // simple read-only dialog with a Close button; returns the dialog so callers can wire extra buttons
  function openInfo(title, html) {
    var d = document.createElement('dialog');
    d.className = 'modal';
    d.innerHTML = '<div class="modal-form"><h3>' + esc(title) + '</h3>' + html +
      '<div class="actions"><button type="button" class="outline auto-width" data-close>Close</button></div></div>';
    document.body.appendChild(d);
    function close() { d.close(); d.remove(); }
    $('[data-close]', d).addEventListener('click', close);
    d.addEventListener('cancel', function (e) { e.preventDefault(); close(); });
    d.showModal();
    return d;
  }

  /* ---------- 3. Login page ---------- */
  // Sign in : email OR phone + password
  // Sign up : Patient  -> user name, ABHA number, email, phone, password, confirm password
  //           Doctor / Hospital / Lab -> name, type (e.g. ENT), email, phone, password, confirm password
  var ROLE_TEXT = {
    doctor:   { name: 'DOCTOR NAME',   nameHint: 'Dr. Anita Rao',        type: 'SPECIALITY',  typeHint: 'e.g. ENT, Cardiology' },
    hospital: { name: 'HOSPITAL NAME', nameHint: 'City Care Hospital',   type: 'TYPE',        typeHint: 'e.g. Multi-speciality, ENT' },
    lab:      { name: 'LAB NAME',      nameHint: 'Apollo Diagnostics',   type: 'LAB TYPE',    typeHint: 'e.g. Pathology, Radiology' }
  };

  function cleanPhone(raw) {               // -> 10 digits or ''
    var d = String(raw || '').replace(/\D/g, '');
    if (d.length === 12 && d.indexOf('91') === 0) d = d.slice(2);
    if (d.length === 11 && d.charAt(0) === '0') d = d.slice(1);
    return /^[6-9]\d{9}$/.test(d) ? d : '';
  }
  function cleanAbha(raw) {                // -> 12-3456-7890-1234 or ''
    var d = String(raw || '').replace(/\D/g, '');
    return d.length === 14 ? d.slice(0, 2) + '-' + d.slice(2, 6) + '-' + d.slice(6, 10) + '-' + d.slice(10) : '';
  }

  function initLogin() {
    var form = $('#login-form'), msg = $('#login-msg'), mode = 'signin';
    var toggle = $('#toggle-mode'), h2 = $('#login-title'), sub = $('#login-sub'), btn = $('#login-submit'), foot = $('#footer-text');
    var roleSel = $('#role');
    maskAbha($('#abha'));

    function applyRole() {
      var role = roleSel.value, isPatient = role === 'patient';
      $('#patient-fields').hidden = mode !== 'signup' || !isPatient;
      $('#provider-fields').hidden = mode !== 'signup' || isPatient;
      if (!isPatient) {
        var t = ROLE_TEXT[role];
        $('#provider-name-label').textContent = t.name; $('#provider-name').placeholder = t.nameHint;
        $('#provider-type-label').textContent = t.type; $('#provider-type').placeholder = t.typeHint;
      }
    }
    function applyMode() {
      var up = mode === 'signup';
      $('#role-row').hidden = !up;
      $('#email-row').hidden = !up;
      $('#phone-row').hidden = !up;
      $('#confirm-row').hidden = !up;
      $('#identifier-row').hidden = up;
      applyRole();
      h2.textContent = up ? 'Create your vault' : 'Welcome back';
      sub.textContent = up ? 'Sign up to keep your health records in one place' : 'Sign in to access your health records';
      btn.textContent = up ? 'Create Account' : 'Sign In';
      foot.textContent = up ? 'Already have an account?' : "Don't have an account?";
      toggle.textContent = up ? 'Sign in' : 'Create one free';
      $('#password').autocomplete = up ? 'new-password' : 'current-password';
      msg.textContent = '';
    }
    toggle.addEventListener('click', function () { mode = mode === 'signin' ? 'signup' : 'signin'; applyMode(); });
    roleSel.addEventListener('change', applyRole);

    if (!live) {   // demo mode: no checks, just open the Overview
      form.addEventListener('submit', function (e) { e.preventDefault(); location.href = 'index.html'; });
      return;
    }
    sb.auth.getSession().then(function (r) { if (r.data.session) location.replace('index.html'); });

    function done(r) {
      btn.disabled = false;
      if (r.error) { msg.textContent = r.error.message; return; }
      if (r.data.session) location.href = 'index.html';
      else msg.textContent = 'Check your email to confirm your account, then sign in.';
    }
    function oops(err) { btn.disabled = false; msg.textContent = (err && err.message) || 'Network error.'; }

    function signIn() {
      var id = $('#identifier').value.trim(), pw = $('#password').value;
      if (!id || !pw) { msg.textContent = 'Enter your email or phone number and your password.'; return; }
      var isEmail = id.indexOf('@') !== -1, phone = isEmail ? '' : cleanPhone(id);
      if (!isEmail && !phone) { msg.textContent = 'Enter a valid email or a 10-digit phone number.'; return; }
      btn.disabled = true; msg.textContent = '';
      var getEmail = isEmail ? Promise.resolve(id)
        : sb.rpc('email_for_phone', { p_phone: phone }).then(function (r) { return r.error ? null : r.data; });
      getEmail.then(function (email) {
        if (!email) { btn.disabled = false; msg.textContent = 'Incorrect email/phone or password.'; return; }
        return sb.auth.signInWithPassword({ email: email, password: pw }).then(done);
      }).catch(oops);
    }

    function signUp() {
      var role = roleSel.value, isPatient = role === 'patient';
      var email = $('#email').value.trim(), phone = cleanPhone($('#phone').value);
      var pw = $('#password').value, pw2 = $('#confirm').value;
      var meta = { role: role, phone: phone };

      if (isPatient) {
        var username = $('#username').value.trim(), abha = cleanAbha($('#abha').value);
        if (!/^[A-Za-z0-9._]{3,30}$/.test(username)) { msg.textContent = 'User name: 3–30 letters, numbers, dot or underscore.'; return; }
        if (!abha) { msg.textContent = 'ABHA number must be 14 digits.'; return; }
        meta.username = username; meta.abha_id = abha;
      } else {
        var pname = $('#provider-name').value.trim(), ptype = $('#provider-type').value.trim();
        if (!pname) { msg.textContent = 'Enter the ' + role + ' name.'; return; }
        if (!ptype) { msg.textContent = 'Enter the type (for example ENT).'; return; }
        meta.full_name = pname; meta.provider_type = ptype;
      }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg.textContent = 'Enter a valid email address.'; return; }
      if (!phone) { msg.textContent = 'Enter a valid 10-digit phone number.'; return; }
      if (pw.length < 8) { msg.textContent = 'Use a password with at least 8 characters.'; return; }
      if (pw !== pw2) { msg.textContent = 'The two passwords do not match.'; return; }

      btn.disabled = true; msg.textContent = '';
      sb.rpc('signup_conflict', { p_username: meta.username || null, p_phone: phone, p_abha: meta.abha_id || null }).then(function (c) {
        var which = c.error ? null : c.data;
        if (which) {
          btn.disabled = false;
          msg.textContent = { username: 'That user name is taken.', phone: 'That phone number is already registered.', abha: 'That ABHA number is already registered.' }[which] || 'Those details are already registered.';
          return;
        }
        return sb.auth.signUp({ email: email, password: pw, options: { data: meta } }).then(done);
      }).catch(oops);
    }

    form.addEventListener('submit', function (e) { e.preventDefault(); if (mode === 'signup') signUp(); else signIn(); });
    applyMode();
  }

  /* ---------- 4. Page guard + sidebar ---------- */
  function displayName() {
    return (profile && (profile.full_name || profile.username)) || (user && user.email) || 'Account Holder';
  }

  function fillSidebar() {
    var name = displayName();
    var n = $('.profile strong'), a = $('.profile small'), av = $('.profile .avatar');
    if (n) n.textContent = name;
    if (a) {
      var role = (profile && profile.role) || 'patient';
      a.textContent = role === 'patient'
        ? 'ABHA: ' + ((profile && profile.abha_id) || 'not set')
        : role.charAt(0).toUpperCase() + role.slice(1) + (profile.provider_type ? ' · ' + profile.provider_type : '');
    }
    if (profile && profile.role && profile.role !== 'patient') {
      $$('.nav a').forEach(function (l) { if (l.getAttribute('href') !== 'access.html') l.hidden = true; });
    }
    if (av) av.textContent = name.split(/\s+/).slice(0, 2).map(function (w) { return w[0]; }).join('').toUpperCase() || 'HV';
  }

  function demoButtons() {
    $$('[data-live]').forEach(function (b) {
      b.addEventListener('click', function () { say('Demo mode: add your Supabase keys in config.js to use this.'); });
    });
    var bar = document.createElement('div');
    bar.className = 'demo-bar';
    bar.textContent = 'Demo mode — sample data. Add your Supabase keys in config.js to turn on login and saving.';
    var c = $('.content'); if (c) c.insertBefore(bar, c.firstChild);
    var f = $('#checkin-form');
    if (f) f.addEventListener('submit', function (e) { e.preventDefault(); say('Demo mode: check-in not saved.'); });
  }

  function loadMembers() {
    return sb.from('family_members').select('*').order('created_at').then(function (r) {
      if (r.error) throw r.error;
      members = r.data || [];
    });
  }

  function guard() {
    var redirected = false;
    sb.auth.getSession().then(function (r) {
      if (!r.data.session) { location.replace('login.html'); return; }
      user = r.data.session.user;
      var out = $('.signout a');
      if (out) out.addEventListener('click', function (e) {
        e.preventDefault();
        sb.auth.signOut().then(function () { location.href = 'login.html'; });
      });
      return sb.from('profiles').select('*').eq('id', user.id).maybeSingle().then(function (p) {
        profile = p.data || {};
        fillSidebar();
        var role = profile.role || 'patient';
        if (role !== 'patient' && page !== 'access') { redirected = true; location.replace('access.html'); return; }
        if (role === 'patient' && page === 'access') { redirected = true; location.replace('index.html'); return; }
        return loadMembers();
      }).then(function () {
        if (redirected) return;
        var init = { index: initOverview, records: initRecords, analytics: initAnalytics,
                     family: initFamily, checkin: initCheckin, settings: initSettings, access: initAccess }[page];
        if (init) return init();
      });
    }).catch(fail);
  }

  /* ---------- 5. Overview ---------- */
  function reminderHtml(r, withMember) {
    var due = new Date(r.due_at), today = new Date();
    var isToday = due.toDateString() === today.toDateString();
    var when = isToday
      ? '<b class="time-soon">' + due.toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase() + '</b>'
      : '<b>' + due.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + '</b>';
    var m = withMember && r.member_id ? members.filter(function (x) { return x.id === r.member_id; })[0] : null;
    var sub = [m && m.name, r.subtitle].filter(Boolean).join(' · ');
    return '<div class="reminder"><span><b>' + esc(r.title) + '</b>' + (sub ? '<br><small>' + esc(sub) + '</small>' : '') + '</span>' + when + '</div>';
  }

  function loadReminders(box, opts) {
    var q = sb.from('reminders').select('*').eq('done', false)
      .gte('due_at', new Date(Date.now() - 864e5).toISOString()).order('due_at').limit(opts.limit);
    if (opts.familyOnly) q = q.not('member_id', 'is', null);
    return q.then(function (r) {
      if (r.error) throw r.error;
      $$('.reminder, .record, .empty', box).forEach(function (e) { e.remove(); });
      if (!r.data.length) { box.insertAdjacentHTML('beforeend', '<div class="empty">Nothing coming up.</div>'); return; }
      r.data.forEach(function (x) {
        box.insertAdjacentHTML('beforeend', opts.asRecord
          ? '<div class="record"><div class="record-icon" data-icon="calendar" aria-hidden="true"></div><div class="record-info"><b>' + esc(x.title) + '</b><small>' + esc(((members.filter(function (m) { return m.id === x.member_id; })[0] || {}).name || '') + (x.subtitle ? ' · ' + x.subtitle : '')) + '</small></div><b>' + fmtDate(x.due_at) + '</b></div>'
          : reminderHtml(x, true));
      });
    });
  }

  function addReminderDialog(after) {
    var opts = [{ value: '', label: 'Me' }].concat(members.map(function (m) { return { value: m.id, label: m.name }; }));
    var soon = new Date(Date.now() + 36e5); soon.setMinutes(0, 0, 0);
    var local = new Date(soon.getTime() - soon.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
    openForm('Add reminder', [
      { name: 'title', label: 'Title', required: true, placeholder: 'e.g. Metformin 500mg' },
      { name: 'subtitle', label: 'Note', optional: true, placeholder: 'e.g. After lunch · Daily' },
      { name: 'due', label: 'When', type: 'datetime-local', required: true, value: local },
      { name: 'member', label: 'For', type: 'select', options: opts }
    ], 'Add', function (v) {
      return sb.from('reminders').insert({
        title: v.title.trim(), subtitle: v.subtitle.trim() || null,
        due_at: new Date(v.due).toISOString(), member_id: v.member || null
      }).then(function (r) { if (r.error) throw r.error; toast('Reminder added'); return after(); });
    });
  }

  function initOverview() {
    var monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
    var since30 = new Date(Date.now() - 30 * 864e5).toISOString();
    var cnt = { count: 'exact', head: true };
    var stats = $$('.stat');
    Promise.all([
      sb.from('records').select('id', cnt),
      sb.from('records').select('id', cnt).gte('created_at', monthStart.toISOString()),
      sb.from('records').select('id', cnt).eq('type', 'Prescription').eq('status', 'Active'),
      sb.from('checkins').select('id', cnt).gte('taken_at', since30),
      sb.from('records').select('*').order('doc_date', { ascending: false }).limit(4)
    ]).then(function (r) {
      r.forEach(function (x) { if (x.error) throw x.error; });
      function set(i, num, label, sub) {
        var s = stats[i]; if (!s) return;
        $('b', s).textContent = num; if (label) $('p', s).textContent = label; $('small', s).textContent = sub;
      }
      set(0, r[0].count, null, '+' + r[1].count + ' this month');
      set(1, r[2].count, null, 'Marked active');
      set(2, r[3].count, 'Check-ins', 'Last 30 days');
      set(3, members.length, null, members.length ? 'In your vault' : 'Add one in Family');
      var box = $('#recent-records');
      $$('.record', box).forEach(function (e) { e.remove(); });
      if (!r[4].data.length) box.insertAdjacentHTML('beforeend', '<div class="empty">No records yet. Upload your first one in My Records.</div>');
      r[4].data.forEach(function (x) {
        box.insertAdjacentHTML('beforeend', '<div class="record"><div class="record-icon" data-icon="' + (ICONS[x.type] || 'records') + '" aria-hidden="true"></div>' +
          '<div class="record-info"><strong>' + esc(x.title) + '</strong><small>' + esc([x.type, x.provider, fmtDate(x.doc_date)].filter(Boolean).join(' · ')) + '</small></div>' +
          (x.status ? '<span class="pill' + pillClass(x.status) + '">' + esc(x.status) + '</span>' : '') + '</div>');
      });
    }).catch(fail);

    var rem = $('#reminders');
    var head = $('.panel-head', rem);
    head.innerHTML = 'Upcoming Reminders <button type="button" class="link-btn" id="add-reminder">+ Add</button>';
    $('#add-reminder').addEventListener('click', function () { addReminderDialog(function () { return loadReminders(rem, { limit: 3 }); }); });
    loadReminders(rem, { limit: 3 }).catch(fail);

    $('#show-qr').addEventListener('click', function () {
      // plain text QR: any phone scanner shows the details, no app or internet needed
      var text = 'HEALTHVAULT EMERGENCY CARD\nName: ' + displayName() + '\nBlood group: ' + (profile.blood_type || 'not set') +
        '\nAllergies: ' + (profile.allergies || 'none listed') + '\nABHA: ' + (profile.abha_id || 'not set');
      var qr = window.qrcode(0, 'M'); qr.addData(text); qr.make();
      openInfo('Emergency QR', '<div style="text-align:center">' + qr.createSvgTag(5, 8) + '</div>' +
        '<p><small>Shows: name, blood group, allergies and ABHA number. Update them in Settings > Edit profile.</small></p>');
    });
    $('#em-name').textContent = displayName();
    $('#em-info').textContent = 'Blood Type: ' + (profile.blood_type || 'not set') + ' · Allergies: ' + (profile.allergies || 'not set');
  }

  /* ---------- 6. Records ---------- */
  function initRecords() {
    var memberId = new URLSearchParams(location.search).get('member');
    var table = $('.table');

    function load() {
      var q = sb.from('records').select('*').order('doc_date', { ascending: false });
      if (memberId) q = q.eq('member_id', memberId);
      return q.then(function (r) {
        if (r.error) throw r.error;
        $$('.row[data-type]', table).forEach(function (e) { e.remove(); });
        var empty = $('#no-results');
        var html = r.data.map(function (x) {
          return '<div class="row" data-type="' + esc(x.type) + '">' +
            '<span class="doc"><b>' + (x.file_path ? '<a href="#" class="open-file" data-open="' + esc(x.file_path) + '">' + esc(x.title) + '</a>' : esc(x.title)) + '</b><small>' + esc(x.provider || '') + '</small></span>' +
            '<span data-label="Type">' + esc(x.type) + '</span>' +
            '<span data-label="Date">' + fmtDate(x.doc_date) + '</span>' +
            '<span data-label="Size">' + mb(x.size_bytes) + '</span>' +
            '<span data-label="Status">' + (x.status ? '<span class="pill' + pillClass(x.status) + '">' + esc(x.status) + '</span>' : '') +
            ' <button type="button" class="link-btn danger" data-del="' + x.id + '" data-path="' + esc(x.file_path || '') + '" aria-label="Delete ' + esc(x.title) + '">Delete</button></span></div>';
        }).join('');
        empty.insertAdjacentHTML('beforebegin', html);
        var total = r.data.reduce(function (s, x) { return s + (x.size_bytes || 0); }, 0);
        $('.page-head .subtitle').textContent = r.data.length + ' document' + (r.data.length === 1 ? '' : 's') + ' · ' + mb(total) + ' stored';
        empty.textContent = r.data.length ? 'No records match your search.' : 'No records yet. Press Upload to add your first one.';
        if (!r.data.length) empty.hidden = false; else if (window.HV) window.HV.applyRecordFilters();
      });
    }

    table.addEventListener('click', function (e) {
      var open = e.target.closest('[data-open]'), del = e.target.closest('[data-del]');
      if (open) {
        e.preventDefault();
        var w = window.open('', '_blank');
        sb.storage.from('records').createSignedUrl(open.getAttribute('data-open'), 60).then(function (r) {
          if (r.error) { if (w) w.close(); throw r.error; }
          if (w) w.location.href = r.data.signedUrl; else location.href = r.data.signedUrl;
        }).catch(fail);
      }
      if (del && confirm('Delete this record and its file? This cannot be undone.')) {
        var path = del.getAttribute('data-path');
        sb.from('records').delete().eq('id', del.getAttribute('data-del')).then(function (r) {
          if (r.error) throw r.error;
          if (path) return sb.storage.from('records').remove([path]);
        }).then(load).then(function () { toast('Record deleted'); }).catch(fail);
      }
    });

    $('#share-btn').addEventListener('click', function () {
      var d = openInfo('Share my records',
        '<p><small>Give the code to your doctor, hospital or lab. After they sign in and enter it, they can see all your records until it expires.</small></p>' +
        '<label for="sh-days">Valid for</label><select class="input" id="sh-days"><option value="1">1 day</option><option value="3">3 days</option>' +
        '<option value="7" selected>7 days</option><option value="30">30 days</option></select>' +
        '<div class="actions"><button type="button" class="btn" id="sh-new">Generate code</button></div><div id="sh-list"></div>');
      function list() {
        return sb.from('share_codes').select('*').eq('revoked', false).gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }).then(function (r) {
          if (r.error) throw r.error;
          $('#sh-list', d).innerHTML = r.data.length ? r.data.map(function (c) {
            return '<div class="reminder"><span><b>' + esc(c.code) + '</b><br><small>Expires ' + fmtDate(c.expires_at) + '</small></span>' +
              '<button type="button" class="link-btn danger" data-rev="' + c.id + '">Revoke</button></div>';
          }).join('') : '<div class="empty">No active codes.</div>';
        });
      }
      $('#sh-new', d).addEventListener('click', function () {
        var days = Number($('#sh-days', d).value);
        sb.rpc('create_share_code', { p_hours: days * 24 })
          .then(function (r) { if (r.error) throw r.error; return list(); }).catch(fail);
      });
      d.addEventListener('click', function (e) {
        var b = e.target.closest('[data-rev]'); if (!b) return;
        sb.from('share_codes').update({ revoked: true }).eq('id', b.getAttribute('data-rev'))
          .then(function (r) { if (r.error) throw r.error; return list(); }).catch(fail);
      });
      list().catch(fail);
    });

    $('#upload-btn').addEventListener('click', function () {
      var mopts = [{ value: '', label: 'Me' }].concat(members.map(function (m) { return { value: m.id, label: m.name }; }));
      openForm('Upload a record', [
        { name: 'title', label: 'Title', required: true, placeholder: 'e.g. Complete Blood Count' },
        { name: 'provider', label: 'Doctor / lab', optional: true, placeholder: 'e.g. Apollo Diagnostics' },
        { name: 'type', label: 'Type', type: 'select', required: true, options: ['Lab Report', 'Prescription', 'Radiology', 'Vaccination', 'Discharge'] },
        { name: 'doc_date', label: 'Document date', type: 'date', required: true, value: new Date().toISOString().slice(0, 10) },
        { name: 'status', label: 'Status', type: 'select', required: true, options: ['Normal', 'Active', 'Reviewed', 'Done', 'High'] },
        { name: 'member', label: 'For', type: 'select', options: mopts, value: memberId || '' },
        { name: 'file', label: 'File (PDF or image, up to 25 MB)', type: 'file', required: true, accept: '.pdf,image/*' }
      ], 'Upload', function (v) {
        var file = v.file;
        if (!file || !file.size) throw new Error('Could not read that file. Save it to Downloads and pick it again.');
        if (file.size > 26214400) throw new Error('That file is over 25 MB.');
        var path = user.id + '/' + (crypto.randomUUID ? crypto.randomUUID() : Date.now()) + '-' + file.name.replace(/[^\w.\-]+/g, '_');
        return sb.storage.from('records').upload(path, file, { contentType: file.type || undefined }).then(function (u) {
          if (u.error) throw u.error;
          return sb.from('records').insert({
            title: v.title.trim(), provider: v.provider.trim() || null, type: v.type, doc_date: v.doc_date,
            status: v.status, member_id: v.member || null, size_bytes: file.size, file_path: path
          }).then(function (r) {
            if (r.error) return sb.storage.from('records').remove([path]).then(function () { throw r.error; });
          });
        }).then(load).then(function () { toast('Record uploaded'); });
      });
    });

    load().catch(fail);
  }

  /* ---------- 7. Analytics ---------- */
  function initAnalytics() {
    sb.from('checkins').select('*').order('taken_at', { ascending: false }).limit(7).then(function (r) {
      if (r.error) throw r.error;
      var data = r.data.slice().reverse(), n = data.length;
      var box = $('#cond-list');
      if (box) {
        if (!n) box.innerHTML = '<div class="empty">Log a daily check-in to see this.</div>';
        else {
          var L = data[n - 1];
          box.innerHTML = conditionsHtml(conditions({ temp: Number(L.temperature), sys: L.systolic, dia: L.diastolic, sugar: L.blood_sugar, hr: L.heart_rate }, L.symptoms || []));
          $('#cond-date').textContent = 'Based on your latest check-in (' + fmtDate(L.taken_at) + ')';
        }
      }
      var fields = { sys: 'systolic', sugar: 'blood_sugar', hr: 'heart_rate', temp: 'temperature' };
      $$('.chart[data-metric]').forEach(function (chart) {
        var key = fields[chart.getAttribute('data-metric')];
        var vals = data.map(function (d) { return d[key] == null ? null : Number(d[key]); });
        var valEl = $('h4 b', chart), unit = $('small', valEl).outerHTML, svg = $('svg', chart), axis = $('.axis', chart);
        var pts = vals.map(function (v, i) { return { v: v, i: i }; }).filter(function (p) { return p.v != null; });
        $$('.line, polygon, .nodata', chart).forEach(function (e) { e.remove(); });
        if (!pts.length) {
          valEl.innerHTML = '– ' + unit;
          $('.fakechart', chart).insertAdjacentHTML('beforeend', '<div class="nodata">No check-ins yet</div>');
          axis.innerHTML = '';
          return;
        }
        var min = Math.min.apply(null, pts.map(function (p) { return p.v; })), max = Math.max.apply(null, pts.map(function (p) { return p.v; }));
        var span = max - min || 1;
        function X(i) { return n === 1 ? 250 : 10 + i * (465 / (n - 1)); }
        function Y(v) { return max === min ? 70 : 125 - ((v - min) / span) * 100; }
        var xy = pts.length === 1 ? [[10, Y(pts[0].v)], [475, Y(pts[0].v)]] : pts.map(function (p) { return [X(p.i), Y(p.v)]; });
        var line = xy.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ');
        var stroke = chart.getAttribute('data-color');
        svg.insertAdjacentHTML('beforeend',
          '<polygon points="' + line + ' ' + xy[xy.length - 1][0].toFixed(1) + ',140 ' + xy[0][0].toFixed(1) + ',140" fill="' + stroke + '" opacity=".08"/>' +
          '<polyline class="line" points="' + line + '" stroke="' + stroke + '"/>');
        var last = pts[pts.length - 1].v;
        valEl.innerHTML = (key === 'temperature' ? last.toFixed(1) : last) + ' ' + unit;
        axis.innerHTML = data.map(function (d) {
          return '<span>' + new Date(d.taken_at).toLocaleDateString('en-GB', { weekday: 'short' }) + '</span>';
        }).join('');
      });
    }).catch(fail);
  }

  /* ---------- 8. Family ---------- */
  function initFamily() {
    var grid = $('.family-grid'), up = $('.family-upcoming');

    function render() {
      return sb.from('records').select('member_id').not('member_id', 'is', null).then(function (r) {
        if (r.error) throw r.error;
        var counts = {}; r.data.forEach(function (x) { counts[x.member_id] = (counts[x.member_id] || 0) + 1; });
        if (!members.length) { grid.innerHTML = '<div class="empty panel" style="grid-column:1/-1">No family members yet. Press Add Member.</div>'; return; }
        grid.innerHTML = members.map(function (m) {
          return '<div class="member"><div class="avatar" aria-hidden="true">' + esc((m.name || '?')[0].toUpperCase()) + '</div>' +
            '<h3>' + esc(m.name) + '</h3><p>' + esc([m.relation, m.age != null ? m.age + ' yrs' : '', m.blood_type].filter(Boolean).join(' · ')) + '</p>' +
            '<div class="docs"><b>' + (counts[m.id] || 0) + '</b><br><small>DOCUMENTS</small></div>' +
            (m.linked_user_id ? '<div class="docs"><small>LINKED BY CODE</small></div>' : '<button class="outline" type="button" data-view="' + m.id + '">View Records</button>') +
            '<button type="button" class="link-btn danger" data-delm="' + m.id + '">Remove</button></div>';
        }).join('');
      });
    }

    grid.addEventListener('click', function (e) {
      var v = e.target.closest('[data-view]'), d = e.target.closest('[data-delm]');
      if (v) location.href = 'records.html?member=' + v.getAttribute('data-view');
      if (d && confirm('Remove this family member? Their records stay in your vault, unassigned.')) {
        sb.from('family_members').delete().eq('id', d.getAttribute('data-delm')).then(function (r) {
          if (r.error) throw r.error;
          return loadMembers();
        }).then(render).then(function () { return loadReminders(up, { limit: 5, familyOnly: true, asRecord: true }); }).catch(fail);
      }
    });

    $('#add-member').addEventListener('click', function () {
      openForm('Add family member', [
        { name: 'name', label: 'Name', required: true },
        { name: 'relation', label: 'Relation', optional: true, placeholder: 'e.g. Mother' },
        { name: 'age', label: 'Age', optional: true, type: 'number', min: 0, max: 130 },
        { name: 'blood_type', label: 'Blood group', optional: true, type: 'select', options: ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] }
      ], 'Add', function (v) {
        return sb.from('family_members').insert({
          name: v.name.trim(), relation: v.relation.trim() || null,
          age: v.age === '' ? null : Number(v.age), blood_type: v.blood_type || null
        }).then(function (r) {
          if (r.error) throw r.error;
          return loadMembers();
        }).then(render).then(function () { toast('Family member added'); });
      });
    });

    // ----- family by code: links instantly, no approval -----
    $('#my-code').textContent = profile.family_code || '—';
    $('#link-member').addEventListener('click', function () {
      openForm('Add family member by code', [
        { name: 'code', label: 'Their family code', required: true, placeholder: 'e.g. K7M2X9QA' },
        { name: 'relation', label: 'Relation', optional: true, placeholder: 'e.g. Father' }
      ], 'Add', function (v) {
        return sb.rpc('link_family_member', { p_code: v.code, p_relation: v.relation }).then(function (r) {
          if (r.error) throw r.error;
          return loadMembers();
        }).then(render).then(function () { toast('Linked'); });
      });
    });

    render().then(function () { return loadReminders(up, { limit: 5, familyOnly: true, asRecord: true }); }).catch(fail);
  }

  /* ---------- 9. Check-in ---------- */
  // Simple rule-based score using the same ranges shown under each input.
  function riskScore(v, symptoms) {
    var s = 0, why = [];
    function add(n, t) { s += n; why.push(t); }
    if (v.temp >= 38) add(2, 'Temperature is elevated (above 38 °C)');
    else if (v.temp >= 37.5) add(1, 'Low-grade temperature (37.5–38 °C)');
    if (v.sys >= 180 || v.dia >= 120) add(3, 'Blood pressure is very high');
    else if (v.sys >= 140 || v.dia >= 90) add(2, 'Blood pressure is high');
    else if (v.sys >= 130 || v.dia >= 80) add(1, 'Blood pressure is slightly raised');
    else if (v.sys < 90 || v.dia < 60) add(1, 'Blood pressure is low');
    if (v.sugar >= 200) add(3, 'Blood sugar is very high');
    else if (v.sugar >= 126) add(2, 'Blood sugar is in the diabetic range');
    else if (v.sugar >= 100) add(1, 'Blood sugar is in the pre-diabetic range');
    else if (v.sugar < 70) add(2, 'Blood sugar is low');
    if (v.hr > 130 || v.hr < 45) add(2, 'Heart rate is well outside the normal range');
    else if (v.hr > 100 || v.hr < 60) add(1, 'Resting heart rate is outside 60–100 BPM');
    symptoms.forEach(function (sym) {
      if (sym === 'Breathing Difficulty') add(3, 'Difficulty breathing reported');
      else if (sym !== 'None') add(1, sym + ' reported');
    });
    var level = s >= 5 || symptoms.indexOf('Breathing Difficulty') !== -1 ? 'High' : s >= 2 ? 'Moderate' : 'Low';
    if (!why.length) why.push('All readings are in the normal ranges');
    return { score: s, level: level, why: why };
  }

  // The 4 conditions we screen for. Rule-based, from the same inputs as the check-in. Not a diagnosis.
  function conditions(v, symptoms) {
    function has(n) { return symptoms.indexOf(n) !== -1; }
    var flu = ['Fever', 'Cough', 'Headache', 'Fatigue', 'Sore Throat'].filter(has).length;
    var bp = (v.sys >= 140 || v.dia >= 90) ? 2 : (v.sys >= 130 || v.dia >= 80) ? 1 : 0;
    var sugar = v.sugar >= 126 ? 2 : v.sugar >= 100 ? 1 : 0;
    var fever = (v.temp >= 38 && flu >= 1) ? 2 : (v.temp >= 37.5 || has('Fever') || flu >= 2) ? 1 : 0;
    var resp = (has('Breathing Difficulty') && (v.temp >= 37.5 || has('Cough'))) ? 2 :
               (has('Breathing Difficulty') || (has('Cough') && v.temp >= 37.5)) ? 1 : 0;
    return [['Hypertension (high BP)', bp], ['Diabetes / high sugar', sugar], ['Viral fever / flu', fever], ['Respiratory infection', resp]];
  }
  function conditionsHtml(list) {
    var label = ['Not indicated', 'Possible', 'Likely'], cls = ['', ' gray', ' orange'];
    return list.map(function (c) {
      return '<div class="reminder"><span><b>' + esc(c[0]) + '</b></span><span class="pill' + cls[c[1]] + '">' + label[c[1]] + '</span></div>';
    }).join('');
  }

  function initCheckin() {
    var form = $('#checkin-form'), result = $('#risk-result');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = $('[type=submit]', form);
      var v = { temp: parseFloat($('#temp').value), sys: parseInt($('#sys').value, 10), dia: parseInt($('#dia').value, 10),
                sugar: parseInt($('#sugar').value, 10), hr: parseInt($('#hr').value, 10) };
      if (v.dia >= v.sys) { say('Diastolic (lower) should be less than systolic (upper). Please check the blood pressure.'); return; }
      var symptoms = $$('.symptom[aria-pressed="true"]').map(function (s) { return s.textContent.trim(); });
      var risk = riskScore(v, symptoms);
      btn.disabled = true;
      sb.from('checkins').insert({
        temperature: v.temp, systolic: v.sys, diastolic: v.dia, blood_sugar: v.sugar, heart_rate: v.hr,
        symptoms: symptoms, risk_score: risk.score, risk_level: risk.level
      }).then(function (r) {
        btn.disabled = false;
        if (r.error) throw r.error;
        form.hidden = true; result.hidden = false;
        var pill = $('#risk-pill'); pill.textContent = risk.level + ' risk';
        pill.className = 'pill' + (risk.level === 'Low' ? '' : risk.level === 'Moderate' ? ' gray' : ' orange');
        $('#cond-list').innerHTML = conditionsHtml(conditions(v, symptoms));
        $('#risk-factors').innerHTML = risk.why.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('');
        $('#step-1').className = 'step-inactive'; $('#step-2').className = 'step-active';
        window.scrollTo(0, 0);
      }).catch(function (err) { btn.disabled = false; fail(err); });
    });
    $('#new-checkin').addEventListener('click', function () {
      form.reset(); $$('.symptom').forEach(function (s) { s.setAttribute('aria-pressed', 'false'); });
      result.hidden = true; form.hidden = false;
      $('#step-1').className = 'step-active'; $('#step-2').className = 'step-inactive';
    });
  }

  /* ---------- 10. Settings ---------- */
  function initSettings() {
    $('#fam-code').textContent = profile.family_code || '—';
    $('#copy-code').addEventListener('click', function () {
      var code = profile.family_code || '';
      if (!code) return;
      (navigator.clipboard ? navigator.clipboard.writeText(code) : Promise.reject())
        .then(function () { toast('Code copied'); }, function () { prompt('Copy your family code:', code); });
    });
    var sw = $('#notif');
    sw.checked = profile.notifications !== false;
    sw.addEventListener('change', function () {
      sb.from('profiles').update({ notifications: sw.checked }).eq('id', user.id).then(function (r) {
        if (r.error) throw r.error;
        profile.notifications = sw.checked; toast(sw.checked ? 'Notifications on' : 'Notifications off');
      }).catch(function (err) { sw.checked = !sw.checked; fail(err); });
    });

    $('#edit-profile').addEventListener('click', function () {
      openForm('Edit profile', [
        { name: 'full_name', label: 'Full name', optional: true, value: profile.full_name || '' },
        { name: 'abha_id', label: 'ABHA number', optional: true, mask: 'abha', value: profile.abha_id || '', placeholder: '12-3456-7890-1234' },
        { name: 'blood_type', label: 'Blood group', optional: true, type: 'select', value: profile.blood_type || '', options: ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] },
        { name: 'allergies', label: 'Allergies', optional: true, value: profile.allergies || '', placeholder: 'e.g. Penicillin' }
      ], 'Save', function (v) {
        if (v.abha_id.trim() && !cleanAbha(v.abha_id)) throw new Error('ABHA number must be 14 digits.');
        var patch = { full_name: v.full_name.trim() || null, abha_id: cleanAbha(v.abha_id) || null, blood_type: v.blood_type || null, allergies: v.allergies.trim() || null };
        return sb.from('profiles').upsert(Object.assign({ id: user.id }, patch)).then(function (r) {
          if (r.error) throw r.error;
          Object.assign(profile, patch); fillSidebar(); toast('Profile saved');
        });
      });
    });

    $('#change-password').addEventListener('click', function () {
      openForm('Change password', [
        { name: 'pw', label: 'New password (8+ characters)', type: 'password', required: true },
        { name: 'pw2', label: 'Confirm new password', type: 'password', required: true }
      ], 'Update', function (v) {
        if (v.pw.length < 8) throw new Error('Use at least 8 characters.');
        if (v.pw !== v.pw2) throw new Error('The two passwords do not match.');
        return sb.auth.updateUser({ password: v.pw }).then(function (r) {
          if (r.error) throw r.error; toast('Password updated');
        });
      });
    });
  }

  /* ---------- 11. Patient access (doctor / hospital / lab) ---------- */
  // Uses the database functions already in Supabase: redeem_share_code, my_patients.
  // Providers can read a patient's records and also add prescriptions / reports to them.
  function initAccess() {
    var list = $('#shared-list'), view = $('#patient-view'), patients = {}, current = null;

    function loadList() {
      return sb.rpc('my_patients').then(function (r) {
        if (r.error) throw r.error;
        patients = {};
        $$('.record, .empty', list).forEach(function (e) { e.remove(); });
        if (!r.data.length) { list.insertAdjacentHTML('beforeend', '<div class="empty">None yet.</div>'); return; }
        list.insertAdjacentHTML('beforeend', r.data.map(function (p) {
          patients[p.patient_id] = p;
          return '<div class="record"><div class="record-info"><strong>' + esc(p.name) + '</strong><small>Access until ' + fmtDate(p.expires_at) +
            '</small></div><button type="button" class="outline auto-width" data-pat="' + p.patient_id + '">View</button></div>';
        }).join(''));
      });
    }

    function show(pid) {
      current = pid;
      return sb.from('records').select('*').eq('owner_id', pid).is('member_id', null).order('doc_date', { ascending: false }).then(function (r) {
        if (r.error) throw r.error;
        var p = patients[pid] || {};
        view.hidden = false;
        view.innerHTML = '<div class="panel-head">' + esc(p.name || 'Patient') +
          ' <button type="button" class="link-btn" id="add-for-patient">+ Add record</button></div>' +
          '<div class="record"><div class="record-info"><small>Blood group: ' + esc(p.blood_type || 'not set') + ' · Allergies: ' + esc(p.allergies || 'none listed') +
          ' · ABHA: ' + esc(p.abha_id || 'not set') + '</small></div></div>' +
          (r.data.length ? r.data.map(function (x) {
            return '<div class="record"><div class="record-icon" data-icon="' + (ICONS[x.type] || 'records') + '" aria-hidden="true"></div><div class="record-info"><strong>' +
              (x.file_path ? '<a href="#" data-open="' + esc(x.file_path) + '">' + esc(x.title) + '</a>' : esc(x.title)) + '</strong><small>' +
              esc([x.type, x.provider, fmtDate(x.doc_date)].filter(Boolean).join(' · ')) + '</small></div></div>';
          }).join('') : '<div class="empty">This patient has no records yet.</div>');
        view.scrollIntoView();
      });
    }

    function addRecord() {
      openForm('Add record for ' + ((patients[current] || {}).name || 'patient'), [
        { name: 'title', label: 'Title', required: true, placeholder: 'e.g. Prescription - fever' },
        { name: 'type', label: 'Type', type: 'select', required: true, options: ['Prescription', 'Lab Report', 'Radiology', 'Vaccination', 'Discharge'] },
        { name: 'file', label: 'File (PDF or image, up to 25 MB)', type: 'file', required: true, accept: '.pdf,image/*' }
      ], 'Add', function (v) {
        var file = v.file;
        if (!file || !file.size) throw new Error('Could not read that file. Save it to Downloads and pick it again.');
        if (file.size > 26214400) throw new Error('That file is over 25 MB.');
        var pid = current;
        var path = pid + '/' + (crypto.randomUUID ? crypto.randomUUID() : Date.now()) + '-' + file.name.replace(/[^\w.\-]+/g, '_');
        return sb.storage.from('records').upload(path, file, { contentType: file.type || undefined }).then(function (u) {
          if (u.error) throw u.error;
          return sb.from('records').insert({
            owner_id: pid, added_by: user.id, title: v.title.trim(), provider: displayName(), type: v.type,
            doc_date: new Date().toISOString().slice(0, 10), status: 'Active', size_bytes: file.size, file_path: path
          }).then(function (r) {
            if (r.error) return sb.storage.from('records').remove([path]).then(function () { throw r.error; });
          });
        }).then(function () { return show(pid); }).then(function () { toast('Record added'); });
      });
    }

    view.addEventListener('click', function (e) {
      if (e.target.closest('#add-for-patient')) { addRecord(); return; }
      var o = e.target.closest('[data-open]'); if (!o) return;
      e.preventDefault();
      var w = window.open('', '_blank');
      sb.storage.from('records').createSignedUrl(o.getAttribute('data-open'), 60).then(function (r) {
        if (r.error) { if (w) w.close(); throw r.error; }
        if (w) w.location.href = r.data.signedUrl; else location.href = r.data.signedUrl;
      }).catch(fail);
    });
    list.addEventListener('click', function (e) {
      var b = e.target.closest('[data-pat]'); if (b) show(b.getAttribute('data-pat')).catch(fail);
    });
    $('#open-code').addEventListener('click', function () {
      var code = $('#code-in').value.trim();
      if (!code) { toast('Enter a share code.'); return; }
      sb.rpc('redeem_share_code', { p_code: code }).then(function (r) {
        if (r.error) throw r.error;
        $('#code-in').value = '';
        return loadList().then(function () { return show(r.data.patient_id); });
      }).catch(fail);
    });
    loadList().catch(fail);
  }

  /* ---------- Start ---------- */
  if (page === 'login') initLogin();
  else if (live) guard();
  else demoButtons();
})();

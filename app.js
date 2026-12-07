/* HealthVault - app.js
   Small helpers shared by every page. Plain JavaScript, no libraries.
   1 Greeting + today's date   2 Tabs / filters   3 Records search
   4 Check-in form             5 Switch + demo buttons                 */

(function () {
  'use strict';

  /* ---------- 1. Greeting + today's date ---------- */
  var now = new Date();
  var hour = now.getHours();
  var greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  var weekday = now.toLocaleDateString('en-GB', { weekday: 'long' });
  var rest = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

  document.querySelectorAll('[data-greeting]').forEach(function (el) { el.textContent = greeting; });
  document.querySelectorAll('[data-today]').forEach(function (el) { el.textContent = weekday + ', ' + rest; });

  /* ---------- 2. Tabs: one active tab per group ---------- */
  document.querySelectorAll('.tabs').forEach(function (group) {
    group.addEventListener('click', function (event) {
      var tab = event.target.closest('.tab');
      if (!tab || !group.contains(tab)) return;
      group.querySelectorAll('.tab').forEach(function (t) {
        var on = t === tab;
        t.classList.toggle('active', on);
        t.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      if (group.hasAttribute('data-filter-group')) applyRecordFilters();
    });
  });

  /* ---------- 3. Records page: filter by tab + search ---------- */
  function getRows() { return Array.prototype.slice.call(document.querySelectorAll('.row[data-type]')); }
  var searchBoxes = Array.prototype.slice.call(document.querySelectorAll('[data-record-search]'));

  function applyRecordFilters() {
    var rows = getRows();
    var emptyMsg = document.getElementById('no-results');
    if (!rows.length) return;
    var activeTab = document.querySelector('.tabs[data-filter-group] .tab.active');
    var type = activeTab ? activeTab.getAttribute('data-filter') : 'all';
    var query = (searchBoxes[0] ? searchBoxes[0].value : '').trim().toLowerCase();
    var shown = 0;
    rows.forEach(function (row) {
      var okType = type === 'all' || row.getAttribute('data-type') === type;
      var okText = !query || row.textContent.toLowerCase().indexOf(query) !== -1;
      row.hidden = !(okType && okText);
      if (!row.hidden) shown++;
    });
    if (emptyMsg) emptyMsg.hidden = shown !== 0;
  }

  searchBoxes.forEach(function (box) {
    box.addEventListener('input', function () {
      // keep the top bar and the page search box showing the same text
      searchBoxes.forEach(function (other) { if (other !== box) other.value = box.value; });
      applyRecordFilters();
    });
  });

  // On other pages, pressing Enter in the top search opens Records with that search
  var topSearch = document.querySelector('.topbar .search');
  if (topSearch && !document.querySelector('[data-filter-group]')) {
    topSearch.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        location.href = 'records.html?q=' + encodeURIComponent(topSearch.value.trim());
      }
    });
  }
  var params = new URLSearchParams(location.search);
  if (params.get('q')) {
    searchBoxes.forEach(function (box) { box.value = params.get('q'); });
    applyRecordFilters();
  }

  /* ---------- 4. Check-in form ---------- */
  document.querySelectorAll('.symptom').forEach(function (chip) {
    chip.addEventListener('click', function () {
      var group = chip.parentNode;
      var isNone = chip.hasAttribute('data-none');
      var on = chip.getAttribute('aria-pressed') !== 'true';
      chip.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (on) {
        // "None" clears every other symptom, and any symptom clears "None"
        group.querySelectorAll('.symptom').forEach(function (other) {
          if (other !== chip && (isNone || other.hasAttribute('data-none'))) {
            other.setAttribute('aria-pressed', 'false');
          }
        });
      }
    });
  });


  window.HV = { applyRecordFilters: applyRecordFilters };

  /* ---------- 5. Demo buttons (frontend only) ---------- */
  document.querySelectorAll('[data-demo]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      alert(btn.getAttribute('data-demo') + ' is not connected yet (frontend demo).');
    });
  });
})();

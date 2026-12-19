/* XYZ2-Lab visitor logging — static-site friendly
 * - Records each visitor's public IP into this browser's localStorage
 * - Emails the visit to the lab owner via FormSubmit (throttled to 1/hour per browser)
 * - On the Home page, a login console shows the local log and exports CSV
 */
(function () {
  'use strict';

  var LOG_KEY  = 'xyz2lab-visitor-log';
  var TS_KEY   = 'xyz2lab-visitor-ts';
  var THROTTLE = 60 * 60 * 1000; // 1 hour between email reports, per browser
  var FORM     = 'https://formsubmit.co/ajax/ykchang@bjtu.edu.cn';

  function nowText() {
    var d = new Date();
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
           p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  function getPublicIP() {
    function fromSb(r)   { return r.json().then(function (d) { return d && d.ip ? d.ip : null; }); }
    function fromIpip(r) { return r.json().then(function (d) { return d && d.data && d.data.ip ? d.data.ip : null; }); }
    return fetch('https://api.ip.sb/jsonip', { cache: 'no-store' })
      .then(function (r) { return r.ok ? fromSb(r) : Promise.reject(new Error('ip.sb')); })
      .catch(function () {
        return fetch('https://myip.ipip.net/json', { cache: 'no-store' })
          .then(function (r) { return r.ok ? fromIpip(r) : Promise.reject(new Error('ipip')); });
      })
      .catch(function () { return 'unknown'; });
  }

  // City-level geolocation only (country / region / city), no coordinates.
  function getCity(ip) {
    function fromWhois(r) {
      return r.json().then(function (d) {
        if (!d || !d.success) return '';
        return [d.country, d.region, d.city].filter(Boolean).join(' ');
      });
    }
    function fromIpip(r) {
      return r.json().then(function (d) {
        var loc = d && d.data && d.data.location;
        return Array.isArray(loc) ? loc.slice(0, 3).filter(Boolean).join(' ') : '';
      });
    }
    if (!ip || ip === 'unknown') return Promise.resolve('');
    return fetch('https://ipwho.is/' + encodeURIComponent(ip), { cache: 'no-store' })
      .then(function (r) { return r.ok ? fromWhois(r) : Promise.reject(new Error('ipwho')); })
      .catch(function () {
        return fetch('https://myip.ipip.net/json', { cache: 'no-store' })
          .then(function (r) { return r.ok ? fromIpip(r) : Promise.reject(new Error('ipip')); });
      })
      .catch(function () { return ''; });
  }

  function loadLog() {
    try { return JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); }
    catch (e) { return []; }
  }
  function saveLog(list) {
    try { localStorage.setItem(LOG_KEY, JSON.stringify(list.slice(-500))); } catch (e) {}
  }

  var page = location.pathname.split('/').pop() || 'index.html';

  getPublicIP().then(function (ip) {
    return getCity(ip).then(function (location) {
      var rec = {
        time: nowText(), ip: ip, location: location, page: page,
        ua: navigator.userAgent.slice(0, 150)
      };
      var list = loadLog();
      list.push(rec);
      saveLog(list);

      var last = Number(localStorage.getItem(TS_KEY) || 0);
      if (Date.now() - last >= THROTTLE) {
        var body = new FormData();
        body.append('_subject', 'XYZ2-Lab visitor ' + ip + ' @ ' + rec.time);
        body.append('Time', rec.time);
        body.append('Visitor IP', ip);
        body.append('Location', location || 'unknown');
        body.append('Page', rec.page);
        body.append('User Agent', rec.ua);
        fetch(FORM, { method: 'POST', body: body })
          .then(function () { localStorage.setItem(TS_KEY, String(Date.now())); })
          .catch(function () {});
      }
    });
  }).catch(function () {});

  function initConsole() {
    var box = document.getElementById('visitorConsole');
    if (!box) return;
    var user  = document.getElementById('visitorUser');
    var pass  = document.getElementById('visitorPass');
    var btn   = document.getElementById('visitorLoginBtn');
    var err   = document.getElementById('visitorErr');
    var cnt   = document.getElementById('visitorCount');
    var tbody = document.getElementById('visitorRows');
    var exp   = document.getElementById('visitorExport');
    if (!user || !pass || !btn || !tbody || !exp) return;

    function render() {
      var list = loadLog().slice().reverse();
      if (cnt) cnt.textContent = String(list.length);
      tbody.innerHTML = '';
      if (!list.length) {
        var tr0 = document.createElement('tr');
        var td0 = document.createElement('td');
        td0.colSpan = 5;
        td0.textContent = 'No records yet.';
        tr0.appendChild(td0);
        tbody.appendChild(tr0);
        return;
      }
      list.forEach(function (r) {
        var tr = document.createElement('tr');
        [r.time, r.ip, r.location || '\u2014', r.page, r.ua].forEach(function (v) {
          var td = document.createElement('td');
          td.textContent = v || '';
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
    }

    function login() {
      if (user.value.trim() === 'yakun' && pass.value === 'cky00111') {
        box.classList.add('unlocked');
        if (err) err.textContent = '';
        render();
      } else {
        if (err) err.textContent = 'Invalid username or password.';
      }
    }
    btn.addEventListener('click', login);
    pass.addEventListener('keydown', function (e) { if (e.key === 'Enter') login(); });

    exp.addEventListener('click', function () {
      var list = loadLog().slice().reverse();
      var lines = ['Time,IP,Location,Page,User Agent'];
      list.forEach(function (r) {
        function q(s) { return '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"'; }
        lines.push([q(r.time), q(r.ip), q(r.location), q(r.page), q(r.ua)].join(','));
      });
      var blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'xyz2lab-visitors.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initConsole);
  else initConsole();
})();

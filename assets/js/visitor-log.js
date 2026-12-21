/* XYZ2-Lab 访客记录 — WorkBuddy 云数据库
 * 只记录非敏感信息：访问时间、大致城市（国家/省/市）、设备类别、浏览器类别。
 * 不记录 IP 地址、完整 User-Agent、页面路径或任何个人身份信息（如手机号）。
 * IP 仅用于一次性城市查询，绝不入库；User-Agent 仅在本地解析出类别后立即丢弃。
 * 首页控制台读取云端记录并可导出 CSV。
 */
(function () {
  'use strict';

  var CLOUD = {
    endpoint: 'https://xyz2-lab.app.workbuddy.host',
    oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
    publishableKey: 'wbpk_NqAJjf1hRLLJtBDmcnRWqY_cP4YhLBoAgB3qqalKdc5bSXCjctW8UGF'
  };
  var SDK_URL = 'https://cdn.jsdelivr.net/npm/@tencent-ai/workbuddy-cloud-sdk@dev/lib/index.global.js';
  var TABLE = 'visitor_log';
  var SESSION_KEY = 'xyz2lab-visit-session';
  var cloud = null;
  var consoleRows = [];

  function loadSDK(cb) {
    if (window.WorkBuddyCloud && window.WorkBuddyCloud.createWorkBuddyCloud) {
      cb(true);
      return;
    }
    var s = document.createElement('script');
    s.src = SDK_URL;
    s.async = true;
    s.onload = function () {
      cb(!!(window.WorkBuddyCloud && window.WorkBuddyCloud.createWorkBuddyCloud));
    };
    s.onerror = function () { cb(false); };
    document.head.appendChild(s);
  }

  function initCloud(cb) {
    if (cloud) { cb(true); return; }
    loadSDK(function (ok) {
      if (!ok) { cb(false); return; }
      try {
        cloud = window.WorkBuddyCloud.createWorkBuddyCloud(CLOUD);
        cb(true);
      } catch (e) {
        cb(false);
      }
    });
  }

  // 只做城市级定位。公网 IP 仅临时用于查询，绝不持久化。
  function getCity() {
    function fromIpip(r) {
      return r.json().then(function (d) {
        var loc = d && d.data && d.data.location;
        return Array.isArray(loc) ? loc.slice(0, 3).filter(Boolean).join(' ') : '';
      });
    }
    function fromWhois(r) {
      return r.json().then(function (d) {
        if (!d || !d.success) return '';
        return [d.country, d.region, d.city].filter(Boolean).join(' ');
      });
    }
    return fetch('https://myip.ipip.net/json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? fromIpip(r) : Promise.reject(new Error('ipip')); })
      .then(function (city) {
        if (city) return city;
        return fetch('https://api.ip.sb/jsonip', { cache: 'no-store' })
          .then(function (r) { return r.json(); })
          .then(function (d) { return d && d.ip ? d.ip : ''; })
          .then(function (ip) {
            if (!ip) return '';
            return fetch('https://ipwho.is/' + encodeURIComponent(ip), { cache: 'no-store' })
              .then(function (r) { return r.ok ? fromWhois(r) : ''; });
          });
      })
      .catch(function () { return ''; });
  }

  // 从 User-Agent 中只解析出设备「类别」，原始 UA 不入库、不外传。
  function getDeviceType() {
    var ua = navigator.userAgent || '';
    if (/iPad|Tablet|(Android(?!.*Mobile))|Silk|Kindle/i.test(ua)) return 'Tablet';
    if (/iPhone|iPod|Android.*Mobile|Windows Phone|BlackBerry|Mobile Safari/i.test(ua)) return 'Mobile';
    if (/Mobile/i.test(ua)) return 'Mobile';
    return 'Desktop';
  }

  // 只解析出浏览器「类别」，不保存版本或完整 UA。
  function getBrowser() {
    var ua = navigator.userAgent || '';
    if (/Edg\//i.test(ua)) return 'Edge';
    if (/OPR\/|Opera/i.test(ua)) return 'Opera';
    if (/Chrome\/|CriOS\//i.test(ua)) return 'Chrome';
    if (/Firefox\/|FxiOS\//i.test(ua)) return 'Firefox';
    if (/Safari\//i.test(ua)) return 'Safari';
    return 'Other';
  }

  function recordVisit() {
    try {
      if (sessionStorage.getItem(SESSION_KEY)) return;
      sessionStorage.setItem(SESSION_KEY, '1');
    } catch (e) {}
    initCloud(function (ok) {
      if (!ok) return;
      getCity().then(function (city) {
        var row = {
          city: city || 'Unknown',
          device_type: getDeviceType(),
          browser: getBrowser()
          // visited_at 由数据库默认值 now() 填充
        };
        cloud.database.from(TABLE).insert(row)
          .then(function (res) {
            if (res && res.error) {
              try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
            }
          })
          .catch(function () {
            try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
          });
      });
    });
  }

  function loadCloudRows(cb) {
    initCloud(function (ok) {
      if (!ok) { cb([]); return; }
      cloud.database.from(TABLE)
        .select('visited_at,city,device_type,browser')
        .order('visited_at', { ascending: false })
        .limit(500)
        .then(function (res) { cb(res && res.data ? res.data : []); })
        .catch(function () { cb([]); });
    });
  }

  function fmtTime(value) {
    if (!value) return '';
    var d = new Date(value);
    if (isNaN(d.getTime())) return String(value);
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
           p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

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

    function render(rows) {
      consoleRows = rows || [];
      if (cnt) cnt.textContent = String(consoleRows.length);
      tbody.innerHTML = '';
      if (!consoleRows.length) {
        var tr0 = document.createElement('tr');
        var td0 = document.createElement('td');
        td0.colSpan = 4;
        td0.textContent = 'No records yet.';
        tr0.appendChild(td0);
        tbody.appendChild(tr0);
        return;
      }
      consoleRows.forEach(function (r) {
        var tr = document.createElement('tr');
        [fmtTime(r.visited_at), r.city || 'Unknown',
         r.device_type || 'Unknown', r.browser || 'Unknown'].forEach(function (v) {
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
        if (err) err.textContent = 'Loading records from the cloud...';
        loadCloudRows(function (rows) {
          if (err) err.textContent = '';
          render(rows);
        });
      } else {
        if (err) err.textContent = 'Invalid username or password.';
      }
    }
    btn.addEventListener('click', login);
    pass.addEventListener('keydown', function (e) { if (e.key === 'Enter') login(); });

    exp.addEventListener('click', function () {
      var lines = ['Time,City,Device,Browser'];
      consoleRows.forEach(function (r) {
        function q(s) { return '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"'; }
        lines.push([q(fmtTime(r.visited_at)), q(r.city || 'Unknown'),
                    q(r.device_type || 'Unknown'), q(r.browser || 'Unknown')].join(','));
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

  function start() {
    recordVisit();
    initConsole();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();

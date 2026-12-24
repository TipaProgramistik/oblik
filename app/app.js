(function () {
  'use strict';

  // ===================== СХЕМА =====================
  var SG = ['Справний на позиції', 'Справний на ППД', 'Ремонт на позиції', 'Ремонт на ППД', 'Втрачений'];
  // старі статуси (до 1.4) — лише показуємо; при редагуванні треба вибрати новий
  var SG_OLD = ['Справний', 'Ремонт', 'Резерв', 'Втрачено', 'Списано'];
  // наземка (ноутбуки): лише два статуси; старі записи показуємо вже з новими, у таблиці вони зміняться при першому збереженні
  var SN = ['Робоча', 'На ремонт'];
  function stationStatus(v) { return /^Справн/.test(v) ? SN[0] : /^Ремонт/.test(v) ? SN[1] : v; }
  var SB = ['Справна', 'Перевірити', 'Пошкоджена', 'Втрачена', 'Списана'];
  // шаблони моделей дронів (випадаюче меню); «Інша модель…» — вписати вручну
  var DRONE_MODELS = ['Хевішот (Heavy Shot)', 'Немезіс (Nemesis)', 'DJI Mavic 3', 'DJI Mavic 3T',
    'Autel EVO Max 4T', 'Autel EVO Max 4N', 'DJI Matrice 4'];
  var SCHEMA = {
    drones: { sheet: 'Дрони', title: 'Дрони', prefix: 'D', fields: [
      { key: 'name', label: 'Модель / тип', type: 'model', options: DRONE_MODELS, required: true },
      { key: 'serial', label: 'Серійний №', type: 'text' },
      { key: 'status', label: 'Статус', type: 'select', options: SG, required: true },
      { key: 'starlink', label: 'Кіт Старлінка (бортовий)', type: 'text' },
      { key: 'station', label: 'Наземка (ID ноутбука)', type: 'station' },
      { key: 'note', label: 'Примітка', type: 'textarea' }]},
    batteries: { sheet: 'АКБ', title: 'АКБ', prefix: 'B', fields: [
      { key: 'name', label: 'Тип (напр. 6S 10Ah)', type: 'text', required: true },
      { key: 'cycles', label: 'Цикли', type: 'number' },
      { key: 'status', label: 'Стан', type: 'select', options: SB, required: true },
      { key: 'note', label: 'Примітка', type: 'textarea' }]},
    stations: { sheet: 'Станції', title: 'Наземка', prefix: 'S', fields: [
      { key: 'name', label: 'Модель ноутбука', type: 'text', required: true },
      { key: 'serial', label: 'Серійний №', type: 'text' },
      { key: 'software', label: 'ПЗ / версія', type: 'text' },
      { key: 'status', label: 'Статус', type: 'select', options: SN, required: true },
      { key: 'note', label: 'Примітка', type: 'textarea' }]}
  };
  // Старлінк тепер — частина дрона (бортовий). Окремий аркуш «Старлінк» у старих базах не чіпаємо.
  var CATS = ['drones', 'batteries', 'stations'];
  // порядок у списку: спершу справні, далі ремонт, наприкінці втрачені (старі статуси — поруч зі схожими)
  var ORDER = ['Робоча', 'На ремонт', 'Справний на позиції', 'Справний на ППД', 'Справний', 'Резерв', 'Ремонт на позиції', 'Ремонт на ППД', 'Ремонт', 'Втрачений', 'Втрачено', 'Списано'];
  function rank(st) { var i = ORDER.indexOf(st); return i < 0 ? ORDER.length : i; }
  // архів: втрачений борт через 3 дні зникає зі списку й лежить в архіві безстроково.
  // Нічого не переноситься й не стирається: у таблиці лише дата втрати, архів рахується за нею.
  var LOST_COL = 'Втрачено з', ARCHIVE_MS = 3 * 24 * 60 * 60 * 1000;
  function isLost(st) { return st === 'Втрачений' || st === 'Втрачено'; }
  function lostSince(i) { return isLost(i.status) ? (i.lostAt || i.updated || '') : ''; }
  function archiveIn(i) { // скільки мс лишилось до архіву; null — не втрачений або дата невідома
    var m = lostSince(i).match(/^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)/);
    return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]).getTime() + ARCHIVE_MS - Date.now() : null;
  }
  function isArchived(i) { var t = archiveIn(i); return t !== null && t <= 0; }
  // дата втрати під час збереження: нова втрата — зараз; уже втрачений — дата не змінюється; знайшовся — порожньо
  function nextLostAt(now, old, reset) { return !isLost(now) ? '' : (old && isLost(old.status) && !reset ? lostSince(old) || stamp() : stamp()); }
  var LOG_SHEET = 'Журнал';
  var ROLES = { writer: 'Редактор', reader: 'Читач', commenter: 'Коментатор', owner: 'Командир', organizer: 'Командир', fileOrganizer: 'Редактор' };
  var CFG_SHEET = 'Службове', CFG_KEYS = ['reqFile', 'secret', 'defaultRole', 'blocked'];
  var REQ_SHEET = 'Запити', REQ_HEAD = ['Час', 'Пошта', 'Секрет', 'Стан', 'Роль'];
  var EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z]{2,}$/i;
  var LOG_HEAD = ['Час', 'Хто', 'Дія', 'Розділ', 'ID', 'Що змінено'];
  var MAX_LEN = 500;
  var ID_RE = /^[DBSK]-[A-Z0-9]{6,}$/;
  // ключ бази: UPA-<ID файлу запитів>.<секрет>
  var KEY_RE = /^UPA-([A-Za-z0-9_-]{20,})\.([A-Za-z0-9]{6,})$/;
  function parseKey(k) { var m = str(k).replace(/\s+/g, '').match(KEY_RE); return m ? { file: m[1], secret: m[2], key: m[0] } : null; }
  function headersFor(cat) { return ['ID'].concat(SCHEMA[cat].fields.map(function (f) { return f.label; }), ['Оновлено', 'Ким'], cat === 'drones' ? [LOST_COL] : []); }

  // ===================== УТИЛІТИ =====================
  function str(v) { return v === null || v === undefined ? '' : String(v); }
  function clean(v) { return str(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, MAX_LEN); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function stamp() { var d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  function newId(cat) {
    var a = new Uint8Array(5); crypto.getRandomValues(a);
    return SCHEMA[cat].prefix + '-' + Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('').toUpperCase();
  }
  function colLetter(n) { var s = ''; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
  function rng(sheet, a1) { return encodeURIComponent("'" + sheet.replace(/'/g, "''") + "'!" + a1); }
  function parseSheetId(s) {
    s = str(s).trim();
    var m = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/);
    if (m) return m[1];
    return /^[a-zA-Z0-9_-]{20,}$/.test(s) ? s : '';
  }
  function validate(cat, item) {
    var def = SCHEMA[cat];
    if (!def) throw new Error('Невідомий розділ');
    var out = { id: str(item.id) };
    if (out.id && !ID_RE.test(out.id)) throw new Error('Некоректний ID');
    def.fields.forEach(function (f) {
      var v = clean(item[f.key]);
      if (f.required && !v) throw new Error('Заповніть «' + f.label + '»');
      if (f.type === 'select' && !v && !f.required) v = f.options[0];
      if (f.type === 'select' && v && f.options.indexOf(v) < 0) throw new Error('Недопустиме значення «' + f.label + '»');
      if (f.hideIf && out[f.hideIf[0]] === f.hideIf[1]) v = '';
      if (f.type === 'number' && v && !/^\d{1,6}$/.test(v)) throw new Error('«' + f.label + '» — лише ціле число');
      if (f.type === 'station' && v && !/^S-[A-Z0-9]{6,}$/.test(v)) throw new Error('Некоректна наземка');
      out[f.key] = v;
    });
    return out;
  }
  function rowToItem(cat, map, row) {
    var o = { id: str(row[map['ID']]), updated: str(row[map['Оновлено']]), updatedBy: str(row[map['Ким']]) };
    if (cat === 'drones') o.lostAt = map[LOST_COL] === undefined ? '' : str(row[map[LOST_COL]]);
    SCHEMA[cat].fields.forEach(function (f) { o[f.key] = map[f.label] === undefined ? '' : str(row[map[f.label]]); });
    if (cat === 'stations') o.status = stationStatus(o.status);
    return o;
  }
  function headerMap(head) { var m = {}; (head || []).forEach(function (h, i) { m[str(h).trim()] = i; }); return m; }

  // ===================== ВХІД (через Android) =====================
  // Вхід і вибір бази виконує системний модуль Google на телефоні.
  // Токен доступу живе лише в пам'яті й ніде не зберігається.
  // ---- веб-версія (iPhone / браузер): ті самі команди, але через Google Identity Services і Google Picker ----
  var WEBCFG = window.OBLIK_WEB || null;
  var SCOPES = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email';
  var Web = {
    tc: null, pending: null, hint: '',
    tokenClient: function () {
      var self = this;
      if (self.tc) return self.tc;
      if (!window.google || !google.accounts || !google.accounts.oauth2) throw new Error('Не завантажився вхід Google. Перевірте інтернет і відкрийте сторінку ще раз.');
      self.tc = google.accounts.oauth2.initTokenClient({ client_id: WEBCFG.clientId, scope: SCOPES,
        callback: function (r) { var p = self.pending; self.pending = null; if (!p) return;
          if (r && r.access_token) p.res({ token: r.access_token }); else p.rej(Object.assign(new Error('Вхід скасовано'), { code: 'cancel' })); },
        error_callback: function (e) { var p = self.pending; self.pending = null; if (!p) return;
          p.rej(Object.assign(new Error(e && e.type === 'popup_failed_to_open' ? 'Браузер заблокував вікно входу Google. Дозвольте спливаючі вікна для цього сайту.' : 'Вхід скасовано'), { code: 'cancel' })); }
      });
      return self.tc;
    },
    auth: function (interactive) {
      var self = this;
      // без натискання кнопки браузер не відкриє вікно Google — тоді просимо увійти
      if (!interactive) return Promise.reject(Object.assign(new Error('Потрібен вхід'), { code: 'needLogin' }));
      return new Promise(function (res, rej) {
        try { var tc = self.tokenClient(); } catch (e) { return rej(e); }
        self.pending = { res: res, rej: rej };
        tc.requestAccessToken({ prompt: '', login_hint: self.hint || undefined });
      });
    },
    picker: function () {
      return new Promise(function (res, rej) {
        if (window.google && google.picker) return res();
        if (!window.gapi) return rej(new Error('Не завантажилось вікно вибору Google. Відкрийте сторінку ще раз.'));
        gapi.load('picker', { callback: res, onerror: function () { rej(new Error('Не завантажилось вікно вибору Google')); } });
      });
    },
    pick: function (fileId) {
      return this.picker().then(function () {
        return new Promise(function (res) {
          var view = new google.picker.DocsView(google.picker.ViewId.SPREADSHEETS).setMode(google.picker.DocsViewMode.LIST);
          if (/^[A-Za-z0-9_-]{20,}$/.test(fileId)) view.setFileIds(fileId);
          var p = new google.picker.PickerBuilder()
            .addView(view).setOAuthToken(Auth.token).setDeveloperKey(WEBCFG.apiKey).setAppId(WEBCFG.appId)
            .setLocale('uk').setTitle('Виберіть таблицю й натисніть «Вибрати»')
            .setCallback(function (d) {
              if (d.action === google.picker.Action.PICKED) res({ token: Auth.token, picked: (d.docs || []).map(function (x) { return x.id; }).join(',') });
              else if (d.action === google.picker.Action.CANCEL) res({ token: Auth.token, picked: '' });
            }).build();
          p.setVisible(true);
        });
      });
    },
    call: function (cmd, a) {
      switch (cmd) {
        case 'auth': return this.auth(a.interactive);
        case 'pick': return this.pick(a.fileId || '');
        case 'clearToken':
          if (a.token && window.google && google.accounts) try { google.accounts.oauth2.revoke(a.token, function () {}); } catch (e) {}
          return Promise.resolve({});
        case 'open': window.open(a.url, '_blank', 'noopener'); return Promise.resolve({});
        case 'share': return navigator.share ? navigator.share({ text: a.text }).then(function () { return {}; }) : Promise.reject(new Error('Скопіюйте ключ кнопкою «Копіювати»'));
        case 'info': return Promise.resolve({ versionCode: 0, versionName: str(WEBCFG.version || 'веб') });
      }
      return Promise.reject(new Error('Невідома команда'));
    }
  };

  var Bridge = {
    seq: 0, wait: {},
    call: function (cmd, args) {
      var self = this;
      if (WEBCFG && !window.Native) return Web.call(cmd, args || {});
      if (!window.Native) return Promise.reject(new Error('Ця функція працює лише в застосунку на Android'));
      var id = 'm' + (++self.seq);
      return new Promise(function (res, rej) {
        self.wait[id] = { res: res, rej: rej };
        window.Native.postMessage(JSON.stringify({ id: id, cmd: cmd, args: args || {} }));
      });
    }
  };
  if (window.Native) window.Native.onmessage = function (ev) {
    var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    var w = Bridge.wait[m.id]; if (!w) return; delete Bridge.wait[m.id];
    if (m.ok) w.res(m.data || {}); else { var e = new Error(m.error || 'Помилка'); e.code = m.code; w.rej(e); }
  };

  // ---- щойно наданий дозвіл / щойно створена база ----
  // Google інколи застосовує новий дозвіл не одразу: кілька хвилин може відповідати «потрібен вхід» (401) або «файл не знайдено» (404).
  // У цей час не просимо входити ще раз і не забуваємо базу, а чекаємо й повторюємо. На телефоні лежить лише час, без токенів і пошти.
  var FRESH_MS = 10 * 60 * 1000, WAITS = [1000, 2000, 4000, 8000, 15000, 30000, 30000, 30000, 30000];
  function mark(k) { try { localStorage.setItem('oblik.' + k, String(Date.now())); } catch (e) {} }
  function isFresh(k) { try { var d = Date.now() - Number(localStorage.getItem('oblik.' + k) || 0); return d >= 0 && d < FRESH_MS; } catch (e) { return false; } }
  var newFiles = {};
  function isNewFile(id) { return !!id && (Date.now() - (newFiles[id] || 0) < FRESH_MS || (id === getSheetId() && isFresh('created'))); }
  function settle(i) {
    if (i >= 1) {
      var t = 'Google застосовує дозвіл. Нічого підтверджувати не треба, зачекайте до 2–3 хвилин…', lt = document.querySelector('#view .lt');
      if (lt) { var sm = lt.querySelector('small') || lt.appendChild(el('small')); sm.textContent = t; } else toast(t);
    }
    // запасний вихід, якщо чекати не хочеться; коли Google відповість, база відкриється сама
    if (i === 4 && getSheetId() && document.querySelector('#view .lt')) $('view').appendChild(el('div', { style: 'text-align:center' }, [el('button', { class: 'link', text: 'Увійти вручну', on: { click: function () { screenLogin(); } } })]));
    return wait(WAITS[i]);
  }

  var Auth = {
    token: null, exp: 0, email: '', emailP: null,
    valid: function () { return !!this.token && Date.now() < this.exp; },
    // interactive — чекаємо пошту одразу; тихий вхід при запуску — пошта догружається паралельно з базою
    signIn: function (interactive) {
      var self = this;
      return Bridge.call('auth', { interactive: !!interactive }).then(function (d) {
        self.token = d.token; self.exp = Date.now() + 50 * 60 * 1000;
        if (interactive) mark('granted');
        if (self.email) return;
        self.emailP = fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: 'Bearer ' + self.token } })
          .then(function (x) { return x.ok ? x.json() : {}; })
          .then(function (u) { self.email = str(u.email); if ($('user') && !$('refresh').classList.contains('hidden')) $('user').textContent = self.email; }, function () {});
        if (interactive) return self.emailP;
      });
    },
    // перед будь-яким записом пошта має бути відома (вона пишеться в журнал)
    ready: function () { return Promise.resolve(this.emailP); },
    // тихе оновлення токена (без вікон), якщо дозвіл уже був наданий раніше
    ensure: function () {
      var self = this;
      if (self.valid()) return Promise.resolve(self.token);
      if (self.ensP) return self.ensP; // кілька запитів одночасно — одне оновлення
      function quiet(i) {
        return self.signIn(false).then(function () { return self.token; }, function (e) {
          if (e.code === 'needLogin' && window.Native && isFresh('granted') && i < WAITS.length) return settle(i).then(function () { return self.valid() ? self.token : quiet(i + 1); });
          if (e.code === 'needLogin' || e.code === 'cancel') throw AuthNeeded();
          throw e;
        });
      }
      function done() { self.ensP = null; }
      self.ensP = quiet(0);
      self.ensP.then(done, done);
      return self.ensP;
    },
    // bad — токен, який відхилив Google; якщо інший запит уже отримав новий, його не чіпаємо
    refresh: function (bad) {
      if (bad && this.token !== bad) return Promise.resolve();
      var t = this.token; this.token = null;
      return Bridge.call('clearToken', { token: t || '' }).catch(function () {});
    },
    pick: function (fileId) { return Bridge.call('pick', { fileId: fileId || '' }).then(function (d) { return str(d.picked); }); },
    signOut: function () {
      var t = this.token; this.token = null; this.exp = 0; this.email = '';
      return Bridge.call('clearToken', { token: t || '' }).catch(function () {});
    }
  };
  function AuthNeeded() { var e = new Error('Потрібен вхід'); e.auth = true; return e; }

  // ===================== ФОТО ДЛЯ «АВТО» =====================
  // Повертає фото як data:-адресу в пам'яті. Android: камера/галерея через застосунок (файл одразу стирається); веб: системний вибір.
  function takePhoto(source) {
    if (window.Native) return Bridge.call('photo', { source: source }).then(function (d) { return 'data:image/jpeg;base64,' + d.image; });
    return new Promise(function (res) {
      var i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*'; i.className = 'hidden';
      if (source === 'camera') i.setAttribute('capture', 'environment');
      i.addEventListener('change', function () { var f = i.files[0]; if (i.parentNode) i.parentNode.removeChild(i); if (f) res(f); });
      document.body.appendChild(i); i.click();
    }).then(window.OblikScan.fileUrl);
  }

  // ===================== СХОВИЩЕ: Google Таблиця =====================
  var API = 'https://sheets.googleapis.com/v4/spreadsheets';
  function SheetsStore(id) { this.id = id; this.sheetIds = {}; }
  SheetsStore.prototype.req = function (method, path, body, base, n) {
    var self = this, used = ''; n = n || 0;
    function again() { return self.req(method, path, body, base, n + 1); }
    return Auth.ensure().then(function (tok) {
      used = tok;
      return fetch((base || API) + path, {
        method: method, cache: 'no-store',
        headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined
      }).catch(function () { throw new Error('Немає зв\'язку з мережею'); });
    }).then(function (r) {
      // Google відхилив запит (нічого не записано), тож повтор безпечний
      if (r.status === 401 && isFresh('granted') && n < WAITS.length) return (n === 3 ? Auth.refresh(used) : Promise.resolve()).then(function () { return settle(n); }).then(again);
      if (r.status === 401 && !n) return Auth.refresh(used).then(again);
      if (r.status === 401) throw AuthNeeded();
      if (r.status === 404 && n < WAITS.length && isNewFile(self.id) && path.indexOf(self.id) >= 0) return settle(n).then(again);
      if (r.status === 204) return {};
      if (r.ok) return r.json();
      return r.json().catch(function () { return {}; }).then(function (j) {
        var msg = (j.error && j.error.message) || ('Помилка ' + r.status);
        if (r.status === 403 && /insufficient.*scope/i.test(msg)) { Auth.refresh(used); msg = 'Google не надав доступ до файлів програми. Увійдіть ще раз і дозвольте доступ до Google Диска.'; }
        else if (r.status === 403) msg = 'Немає прав на цю дію. Власник бази має надати вам роль «Редактор».';
        if (r.status === 404) msg = 'Немає доступу до бази. Можливо, командир прибрав вас з екіпажу — попросіть ключ і приєднайтеся знову.';
        if (r.status === 429) msg = 'Забагато запитів, зачекайте хвилину.';
        var e = new Error(msg); e.status = r.status; throw e;
      });
    });
  };
  SheetsStore.prototype.values = function (sheet, a1) {
    return this.req('GET', '/' + this.id + '/values/' + rng(sheet, a1) + '?valueRenderOption=FORMATTED_VALUE')
      .then(function (r) { return r.values || []; });
  };
  // Перевіряє структуру; створює відсутні аркуші/колонки (лише якщо є права на зміну)
  SheetsStore.prototype.init = function () {
    var self = this;
    return self.req('GET', '/' + self.id + '?fields=properties.title,sheets.properties(sheetId,title)').then(function (meta) {
      (meta.sheets || []).forEach(function (s) { self.sheetIds[s.properties.title] = s.properties.sheetId; });
      self.title = meta.properties && meta.properties.title;
      var need = CATS.map(function (c) { return SCHEMA[c].sheet; }).concat([LOG_SHEET])
        .filter(function (t) { return self.sheetIds[t] === undefined; });
      if (!need.length) return;
      return self.req('POST', '/' + self.id + ':batchUpdate', { requests: need.map(function (t) {
        return { addSheet: { properties: { title: t, gridProperties: { frozenRowCount: 1 } } } };
      }) }).then(function (r) {
        r.replies.forEach(function (x) { self.sheetIds[x.addSheet.properties.title] = x.addSheet.properties.sheetId; });
      });
    }).then(function () {
      var heads = CATS.map(function (c) { return { sheet: SCHEMA[c].sheet, head: headersFor(c) }; })
        .concat([{ sheet: LOG_SHEET, head: LOG_HEAD }]);
      return Promise.all(heads.map(function (h) {
        return self.values(h.sheet, '1:1').then(function (v) {
          var have = (v[0] || []).map(function (x) { return str(x).trim(); });
          var missing = h.head.filter(function (x) { return have.indexOf(x) < 0; });
          if (!missing.length) return;
          var start = have.length + 1;
          return self.req('PUT', '/' + self.id + '/values/' + rng(h.sheet, colLetter(start) + '1') + '?valueInputOption=RAW',
            { values: [missing] }).catch(function () { /* немає прав на зміну — працюємо як читач */ });
        });
      }));
    }).then(function () {
      return self.req('GET', encodeURIComponent(self.id) + '?fields=ownedByMe,name,capabilities(canEdit)', null, DRIVE);
    }).then(function (m) {
      self.owner = !!m.ownedByMe; self.canEdit = !!(m.capabilities && m.capabilities.canEdit);
      if (!self.title) self.title = m.name;
      return self.getCfg().catch(function () { self.cfg = {}; });
    });
  };
  // Швидкий запуск: опис таблиці, права, налаштування й усі дані — паралельно, за один «хід» до Google.
  // Якщо структура неповна (стара база, нема аркуша/колонки) — повільний шлях init() з виправленням.
  SheetsStore.prototype.boot = function () {
    var self = this;
    function soft(p) { return p.catch(function (e) { if (e.auth) throw e; return null; }); }
    var q = CATS.map(function (c) { return 'ranges=' + rng(SCHEMA[c].sheet, 'A1:Z'); }).concat(['ranges=' + rng(LOG_SHEET, '1:1')]).join('&');
    return Promise.all([
      self.req('GET', '/' + self.id + '?fields=properties.title,sheets.properties(sheetId,title)'),
      self.req('GET', encodeURIComponent(self.id) + '?fields=ownedByMe,name,capabilities(canEdit)', null, DRIVE),
      soft(self.req('GET', '/' + self.id + '/values:batchGet?' + q + '&valueRenderOption=FORMATTED_VALUE')),
      soft(self.values(CFG_SHEET, 'A1:B20'))
    ]).then(function (r) {
      var meta = r[0], m = r[1], data = r[2], cfg = r[3];
      (meta.sheets || []).forEach(function (s) { self.sheetIds[s.properties.title] = s.properties.sheetId; });
      self.title = (meta.properties && meta.properties.title) || m.name;
      self.owner = !!m.ownedByMe; self.canEdit = !!(m.capabilities && m.capabilities.canEdit);
      var c = {}; (cfg || []).forEach(function (x) { c[str(x[0])] = str(x[1]); }); self.cfg = c; self.applyCfg();
      var ok = !!data && data.valueRanges && data.valueRanges.length === CATS.length + 1;
      if (ok) {
        var heads = CATS.map(headersFor).concat([LOG_HEAD]);
        ok = heads.every(function (h, i) {
          var have = ((data.valueRanges[i].values || [])[0] || []).map(function (x) { return str(x).trim(); });
          return h.every(function (x) { return have.indexOf(x) >= 0; });
        });
      }
      if (!ok) return self.init().then(function () { return self.loadAll(); });
      return self.parseAll(data);
    });
  };
  SheetsStore.prototype.parseAll = function (r) {
    var out = {};
    CATS.forEach(function (c, i) {
      var rows = (r.valueRanges[i] && r.valueRanges[i].values) || [];
      var map = headerMap(rows[0]);
      out[c] = map['ID'] === undefined ? [] : rows.slice(1).filter(function (x) { return str(x[map['ID']]).trim(); })
        .map(function (x) { return rowToItem(c, map, x); });
    });
    return out;
  };
  SheetsStore.prototype.myRole = function () { return this.owner ? 'commander' : this.canEdit ? 'writer' : 'reader'; };
  SheetsStore.prototype.loadAll = function () {
    var self = this;
    var q = CATS.map(function (c) { return 'ranges=' + rng(SCHEMA[c].sheet, 'A1:Z'); }).join('&');
    return self.req('GET', '/' + self.id + '/values:batchGet?' + q + '&valueRenderOption=FORMATTED_VALUE').then(function (r) { return self.parseAll(r); });
  };
  SheetsStore.prototype.log = function (action, section, id, details) {
    var self = this;
    return Auth.ready().then(function () { return self.req('POST', '/' + self.id + '/values/' + rng(LOG_SHEET, 'A1:F1') + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',
      { values: [[stamp(), Auth.email, action, section, id, str(details).slice(0, 5000)]] }); });
  };
  SheetsStore.prototype.save = function (cat, input) {
    var self = this, def = SCHEMA[cat], c = validate(cat, input);
    // перечитуємо актуальний аркуш перед записом, щоб не затерти чужі зміни
    return Auth.ready().then(function () { return self.values(def.sheet, 'A1:Z'); }).then(function (rows) {
      var head = rows[0] || [], map = headerMap(head), width = head.length;
      if (map['ID'] === undefined) throw new Error('Пошкоджена структура аркуша «' + def.sheet + '»');
      var idx = -1;
      if (c.id) {
        for (var i = 1; i < rows.length; i++) if (str(rows[i][map['ID']]).trim() === c.id) { idx = i; break; }
        if (idx < 0) throw new Error('Запис не знайдено — можливо, його щойно видалили. Оновіть список.');
      }
      var row = idx > 0 ? rows[idx].slice() : [], changes = [], old = idx > 0 ? rowToItem(cat, map, rows[idx]) : null, reset = !!input.fromArchive;
      while (row.length < width) row.push('');
      def.fields.forEach(function (f) {
        var col = map[f.label]; if (col === undefined) return;
        var old = str(row[col]);
        if (old !== c[f.key]) changes.push(idx > 0 ? f.label + ': «' + old + '» → «' + c[f.key] + '»' : f.label + ': ' + c[f.key]);
        row[col] = c[f.key];
      });
      if (idx > 0 && !changes.length && !reset) return rowToItem(cat, map, row);
      var id = c.id || newId(cat);
      if (cat === 'drones' && map[LOST_COL] !== undefined) row[map[LOST_COL]] = nextLostAt(c.status, old, reset);
      row[map['ID']] = id; row[map['Оновлено']] = stamp(); row[map['Ким']] = Auth.email;
      var p = idx > 0
        ? self.req('PUT', '/' + self.id + '/values/' + rng(def.sheet, 'A' + (idx + 1) + ':' + colLetter(width) + (idx + 1)) + '?valueInputOption=RAW', { values: [row] })
        : self.req('POST', '/' + self.id + '/values/' + rng(def.sheet, 'A1:' + colLetter(width) + '1') + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS', { values: [row] });
      return p.then(function () { return self.log(reset ? 'Повернуто з архіву' : idx > 0 ? 'Редагування' : 'Додано', def.title, id, changes.filter(function (x) { return !/: $/.test(x); }).join('; ')); })
        .then(function () { return rowToItem(cat, map, row); });
    });
  };
  SheetsStore.prototype.remove = function (cat, id) {
    var self = this, def = SCHEMA[cat];
    if (!def || !ID_RE.test(str(id))) return Promise.reject(new Error('Некоректний ID'));
    return self.values(def.sheet, 'A1:Z').then(function (rows) {
      var map = headerMap(rows[0]), idx = -1;
      for (var i = 1; i < rows.length; i++) if (str(rows[i][map['ID']]).trim() === id) { idx = i; break; }
      if (idx < 0) throw new Error('Запис уже видалено. Оновіть список.');
      var item = rowToItem(cat, map, rows[idx]);
      return self.req('POST', '/' + self.id + ':batchUpdate', { requests: [{ deleteDimension: { range: {
        sheetId: self.sheetIds[def.sheet], dimension: 'ROWS', startIndex: idx, endIndex: idx + 1 } } }] })
        .then(function () {
          return self.log('Видалено', def.title, id, def.fields.map(function (f) { return f.label + ': ' + item[f.key]; }).join('; '));
        });
    });
  };
  SheetsStore.prototype.getLog = function (limit) {
    return this.values(LOG_SHEET, 'A2:F').then(function (rows) {
      return rows.slice(-limit).reverse().map(function (r) {
        return { time: str(r[0]), user: str(r[1]), action: str(r[2]), section: str(r[3]), id: str(r[4]), details: str(r[5]) };
      });
    });
  };
  var DRIVE = 'https://www.googleapis.com/drive/v3/files/';
  // ---- екіпаж (доступи Google Диска до таблиці бази) ----
  SheetsStore.prototype.members = function () {
    var self = this;
    return self.req('GET', encodeURIComponent(self.id) + '/permissions?fields=permissions(id,emailAddress,role,type,displayName)', null, DRIVE)
      .then(function (r) {
        self._perm = {};
        return (r.permissions || []).filter(function (p) { return p.type === 'user'; }).map(function (p) {
          self._perm[p.emailAddress] = p.id;
          return { email: p.emailAddress || p.displayName || '—', role: p.role };
        });
      });
  };
  SheetsStore.prototype.setRole = function (email, role) {
    return this.req('PATCH', encodeURIComponent(this.id) + '/permissions/' + encodeURIComponent((this._perm || {})[email] || ''), { role: role }, DRIVE);
  };
  SheetsStore.prototype.blockedList = function () { return str((this.cfg || {}).blocked).split(',').filter(Boolean); };
  SheetsStore.prototype.removeMember = function (email) {
    var self = this, b = self.blockedList();
    if (b.indexOf(email) < 0) b.push(email);
    return self.req('DELETE', encodeURIComponent(self.id) + '/permissions/' + encodeURIComponent((self._perm || {})[email] || ''), null, DRIVE)
      .then(function () { return self.setCfg({ blocked: b.join(',') }); });
  };
  SheetsStore.prototype.unblock = function (email) {
    return this.setCfg({ blocked: this.blockedList().filter(function (x) { return x !== email; }).join(',') });
  };
  SheetsStore.prototype.setDefaultRole = function (r) { this.defaultRole = r; return this.setCfg({ defaultRole: r }); };

  // ---- службові налаштування бази (прихований аркуш, змінювати може лише командир) ----
  SheetsStore.prototype.getCfg = function () {
    var self = this;
    if (self.sheetIds[CFG_SHEET] === undefined) { self.cfg = {}; return Promise.resolve(self.cfg); }
    return self.values(CFG_SHEET, 'A1:B20').then(function (rows) {
      var c = {}; rows.forEach(function (r) { c[str(r[0])] = str(r[1]); });
      self.cfg = c; self.applyCfg(); return c;
    });
  };
  SheetsStore.prototype.applyCfg = function () {
    var c = this.cfg || {};
    this.key = c.reqFile && c.secret ? 'UPA-' + c.reqFile + '.' + c.secret : '';
    this.defaultRole = c.defaultRole === 'reader' ? 'reader' : 'writer';
  };
  SheetsStore.prototype.setCfg = function (patch) {
    var self = this, c = {}, base = self.cfg || {};
    CFG_KEYS.forEach(function (k) { c[k] = patch[k] !== undefined ? str(patch[k]) : str(base[k]); });
    var p = Promise.resolve();
    if (self.sheetIds[CFG_SHEET] === undefined) {
      p = self.req('POST', '/' + self.id + ':batchUpdate', { requests: [{ addSheet: { properties: { title: CFG_SHEET, hidden: true } } }] })
        .then(function (r) {
          var sid = r.replies[0].addSheet.properties.sheetId; self.sheetIds[CFG_SHEET] = sid;
          return self.req('POST', '/' + self.id + ':batchUpdate', { requests: [{ addProtectedRange: { protectedRange: {
            range: { sheetId: sid }, description: 'Службові налаштування — лише командир', editors: { users: [Auth.email] } } } }] });
        });
    }
    var rows = CFG_KEYS.map(function (k) { return [k, c[k]]; });
    return p.then(function () {
      return self.req('PUT', '/' + self.id + '/values/' + rng(CFG_SHEET, 'A1:B' + rows.length) + '?valueInputOption=RAW', { values: rows });
    }).then(function () { self.cfg = c; self.applyCfg(); });
  };

  // ---- ключ: окремий файл «запитів», відкритий за посиланням лише на запис запитів ----
  // У ньому немає даних обліку — тільки пошти тих, хто просить доступ. Сама база доступна лише названим людям.
  function createReqFile(crew) {
    var t = new SheetsStore('');
    return t.req('POST', '', { properties: { title: 'Облік — запити (' + crew + ')', locale: 'uk_UA', timeZone: 'Europe/Kiev' },
      sheets: [{ properties: { title: REQ_SHEET, gridProperties: { frozenRowCount: 1 } } }] })
      .then(function (r) { t.id = r.spreadsheetId; newFiles[t.id] = Date.now();
        return t.req('PUT', '/' + t.id + '/values/' + rng(REQ_SHEET, 'A1:E1') + '?valueInputOption=RAW', { values: [REQ_HEAD] }); })
      .then(function () { return t.req('POST', encodeURIComponent(t.id) + '/permissions', { type: 'anyone', role: 'writer', allowFileDiscovery: false }, DRIVE); })
      .then(function () { return t.id; });
  }
  SheetsStore.prototype.makeKey = function () {
    var self = this, old = (self.cfg || {}).reqFile;
    return createReqFile(str(self.title).replace(/^Облік — /, '') || 'екіпаж').then(function (fid) {
      return self.setCfg({ reqFile: fid, secret: rnd(10), defaultRole: self.defaultRole || 'writer' });
    }).then(function () {
      if (old) self.req('DELETE', encodeURIComponent(old), null, DRIVE).catch(function () {}); // старий ключ більше не діє
      return self.key;
    });
  };
  SheetsStore.prototype.rotateKey = function () { return this.makeKey(); };

  // Програма командира сама відкриває доступ тим, хто надіслав запит із правильним ключем
  SheetsStore.prototype.processRequests = function () {
    var self = this, c = self.cfg || {};
    if (!self.owner || !c.reqFile) return Promise.resolve(0);
    var R = new SheetsStore(c.reqFile), blocked = self.blockedList(), n = 0;
    return Auth.ready().then(function () { return R.values(REQ_SHEET, 'A2:E'); }).then(function (rows) {
      var todo = [];
      rows.forEach(function (r, i) { if (str(r[3]).trim() === 'Очікує') todo.push({ row: i + 2, email: str(r[1]).trim().toLowerCase(), secret: str(r[2]).trim() }); });
      return todo.reduce(function (p, t) {
        return p.then(function () {
          var role = self.defaultRole || 'writer', st;
          if (!EMAIL_RE.test(t.email) || t.secret !== c.secret || blocked.indexOf(t.email) >= 0 || t.email === Auth.email) st = Promise.resolve(['Відхилено', '']);
          else st = self.req('POST', encodeURIComponent(self.id) + '/permissions?sendNotificationEmail=false', { type: 'user', role: role, emailAddress: t.email }, DRIVE)
            .then(function () {
              n++; self.log('Доступ', 'Екіпаж', '-', 'Приєднався за ключем: ' + t.email + ' як ' + ROLES[role]).catch(function () {});
              return ['OK:' + self.id, role];
            }, function (e) { return ['Помилка: ' + str(e.message).slice(0, 120), '']; });
          return st.then(function (v) {
            return R.req('PUT', '/' + R.id + '/values/' + rng(REQ_SHEET, 'D' + t.row + ':E' + t.row) + '?valueInputOption=RAW', { values: [v] });
          });
        });
      }, Promise.resolve()).then(function () { return n; });
    });
  };

  SheetsStore.create = function (crew) {
    var sheets = CATS.map(function (c) { return SCHEMA[c].sheet; }).concat([LOG_SHEET]).map(function (t) {
      return { properties: { title: t, gridProperties: { frozenRowCount: 1 } } };
    });
    var tmp = new SheetsStore('');
    return tmp.req('POST', '', { properties: { title: 'Облік — ' + crew, locale: 'uk_UA', timeZone: 'Europe/Kiev' }, sheets: sheets })
      .then(function (r) {
        tmp.id = r.spreadsheetId;
        newFiles[tmp.id] = Date.now(); setSheetId(tmp.id); mark('created'); // запам'ятовуємо одразу, щоб не створити другу базу
        var data = CATS.map(function (c) { return { range: "'" + SCHEMA[c].sheet + "'!A1", values: [headersFor(c)] }; })
          .concat([{ range: "'" + LOG_SHEET + "'!A1", values: [LOG_HEAD] }]);
        return tmp.req('POST', '/' + tmp.id + '/values:batchUpdate', { valueInputOption: 'RAW', data: data });
      }).then(function () { return tmp.id; });
  };

  // ===================== СХОВИЩЕ: ДЕМО =====================
  // Імітує базу на Диску командира й вхід за ключем. Нічого нікуди не надсилає.
  function rnd(n, abc) {
    abc = abc || 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
    var a = new Uint8Array(n); crypto.getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return abc[b % abc.length]; }).join('');
  }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function DemoStore() {
    var n = 0, T = '2026-12-06 10:00', U = 'komandyr@example.com';
    function mk(c, o) { o.id = SCHEMA[c].prefix + '-DEMO' + (++n) + '00'; o.updated = T; o.updatedBy = U; return o; }
    this.data = {
      stations: [mk('stations', { name: 'Panasonic CF-54', serial: '4KTSA0123', software: 'Win10 / ПЗ 2.1', status: 'Робоча', note: '' }),
                 mk('stations', { name: 'Dell Latitude 5420', serial: 'DL-7781', software: 'Win11', status: 'На ремонт', note: '' })],
      batteries: [mk('batteries', { name: 'Mavic 3 АКБ', cycles: '112', status: 'Справна', note: '' })]
    };
    var s1 = this.data.stations[0].id, s2 = this.data.stations[1].id;
    this.data.drones = [mk('drones', { name: 'DJI Mavic 3T', serial: '1581F5FH', status: 'Справний на позиції', starlink: '', station: '', note: '' }),
      mk('drones', { name: 'Хевішот (Heavy Shot)', serial: 'HS-0142', status: 'Справний на позиції', starlink: 'KIT-30019', station: s1, note: '' }),
      mk('drones', { name: 'Немезіс (Nemesis)', serial: 'NM-077', status: 'Ремонт на ППД', starlink: 'KIT-30022', station: s2, note: 'мотор №3' }),
      mk('drones', { name: 'Хевішот (Heavy Shot)', serial: 'HS-0150', status: 'Втрачений', lostAt: stamp(), starlink: 'KIT-30055', station: '', note: '' }),
      mk('drones', { name: 'Autel EVO Max 4T', serial: '7HAT0099', status: 'Втрачений', starlink: 'KIT-30011', station: '', note: '' }),
      mk('drones', { name: 'Немезіс (Nemesis)', serial: 'NM-081', status: 'Резерв', starlink: 'KIT-30040', station: '', note: 'старий статус — для перевірки' })];
    this.logs = []; this.mk = mk;
    this.title = 'Облік — Екіпаж 3';
    this.key = '';
    this.defaultRole = 'writer';
    this.crew = [
      { email: U, role: 'owner', joined: T },
      { email: 'pilot1@example.com', role: 'writer', joined: '2026-12-05 18:40' },
      { email: 'shturman@example.com', role: 'reader', joined: '2026-12-06 08:15' }
    ];
  }
  DemoStore.prototype.newKey = function () { this.key = 'UPA-1' + rnd(32, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-') + '.' + rnd(8); return this.key; };
  DemoStore.prototype.createBase = function (crew) {
    var self = this;
    return wait(1800).then(function () { self.title = 'Облік — ' + crew; return self.newKey(); }); // у демо лишаємо двох умовних членів екіпажу, щоб було видно керування
  };
  DemoStore.prototype.join = function (email, key, onStep) {
    var self = this;
    onStep('Вхід через Google…', 'Увійдіть поштою ' + email);
    return wait(1500).then(function () {
      Auth.email = email;
      onStep('Надсилаю запит до бази командира…');
      return wait(1500);
    }).then(function () {
      onStep('Чекаю, поки база командира відкриє доступ…', 'Зазвичай кілька секунд, якщо в командира відкрита програма');
      return wait(2600);
    }).then(function () {
      self.crew.push({ email: email, role: self.defaultRole, joined: stamp() });
      self.key = 'UPA-1' + rnd(32) + '.' + rnd(8); // у екіпажу ключ не показується
      return { title: self.title, role: self.defaultRole };
    });
  };
  DemoStore.prototype.members = function () { return wait(500).then(() => this.crew.slice()); };
  DemoStore.prototype.setRole = function (email, role) { this.crew.forEach(function (m) { if (m.email === email) m.role = role; }); return Promise.resolve(); };
  DemoStore.prototype.removeMember = function (email) { this.crew = this.crew.filter(function (m) { return m.email !== email; }); this.blocked = (this.blocked || []).concat([email]); return wait(400); };
  DemoStore.prototype.blockedList = function () { return (this.blocked || []).slice(); };
  DemoStore.prototype.unblock = function (email) { this.blocked = this.blockedList().filter(function (x) { return x !== email; }); return Promise.resolve(); };
  DemoStore.prototype.setDefaultRole = function (r) { this.defaultRole = r; return Promise.resolve(); };
  DemoStore.prototype.rotateKey = function () { var self = this; return wait(1400).then(function () { return self.newKey(); }); };
  DemoStore.prototype.init = function () { return Promise.resolve(); };
  DemoStore.prototype.loadAll = function () { var d = JSON.parse(JSON.stringify(this.data)); return wait(600).then(function () { return d; }); };
  DemoStore.prototype.save = function (cat, input) {
    try { var c = validate(cat, input); } catch (e) { return Promise.reject(e); }
    var a = this.data[cat], i = a.findIndex(function (x) { return x.id === c.id; });
    if (cat === 'drones') c.lostAt = nextLostAt(c.status, a[i], input.fromArchive);
    if (i < 0) { c = this.mk(cat, c); c.updated = stamp(); a.push(c); } else { c.updated = stamp(); c.updatedBy = Auth.email; a[i] = c; }
    this.logs.push({ time: stamp(), user: Auth.email, action: input.fromArchive ? 'Повернуто з архіву' : i < 0 ? 'Додано' : 'Редагування', section: SCHEMA[cat].title, id: c.id, details: c.name });
    return wait(500).then(function () { return JSON.parse(JSON.stringify(c)); });
  };
  DemoStore.prototype.remove = function (cat, id) {
    this.data[cat] = this.data[cat].filter(function (x) { return x.id !== id; });
    this.logs.push({ time: stamp(), user: Auth.email, action: 'Видалено', section: SCHEMA[cat].title, id: id, details: '' });
    return Promise.resolve();
  };
  DemoStore.prototype.log = function (action, section, id, details) {
    this.logs.push({ time: stamp(), user: Auth.email, action: action, section: section, id: id, details: details });
    return Promise.resolve();
  };
  DemoStore.prototype.getLog = function (limit) { var l = this.logs.slice(-limit).reverse(); return wait(900).then(function () { return l; }); };

  // ===================== ВХІД ЗА КЛЮЧЕМ (справжній) =====================
  var Real = {
    createBase: function (name) {
      return SheetsStore.create(name).then(function (id) {
        setSheetId(id);
        var st = new SheetsStore(id); S.store = st;
        return st.init().then(function () { return st.makeKey(); });
      });
    },
    join: function (email, key, step, cancelled) {
      var k = parseKey(key), R = new SheetsStore(k.file), me = '', t0 = Date.now();
      function stop() { if (cancelled()) throw new Error('Скасовано'); }
      step('Вхід через Google…', 'Увійдіть поштою ' + email);
      Web.hint = email;
      return Auth.signIn(true).then(function () {
        stop(); me = str(Auth.email).toLowerCase();
        if (!me) throw new Error('Не вдалося визначити вашу пошту Google');
        if (me !== email) return ask('Ви увійшли як ' + me + ',\nа вказали ' + email + '.\n\nПриєднатися як ' + me + '?', 'Так').then(function (ok) {
          if (!ok) throw new Error('Скасовано. Увійдіть тією поштою, яку вказали.');
        });
      }).then(function () {
        stop(); step('Підтвердіть у вікні Google…', 'Виберіть файл «Облік — запити»');
        return Auth.pick(k.file);
      }).then(function (picked) {
        stop();
        if (picked.split(',').indexOf(k.file) < 0) throw new Error('Ключ не діє (можливо, командир його змінив) або вікно Google закрито. Попросіть свіжий ключ.');
        step('Надсилаю запит до бази командира…');
        return R.req('POST', '/' + R.id + '/values/' + rng(REQ_SHEET, 'A1:E1') + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',
          { values: [[stamp(), me, k.secret, 'Очікує', '']] }).catch(function (e) {
            if (e.status === 404 || e.status === 403) throw new Error('Ключ не діє — можливо, командир його змінив. Попросіть новий.');
            throw e;
          });
      }).then(function () {
        step('Чекаю, поки база командира відкриє доступ…', 'Зазвичай до хвилини, якщо в командира відкрита програма «Облік»');
        return poll();
      }).then(function (res) {
        stop(); step('Доступ відкрито! Підтвердіть базу у вікні Google…');
        return Auth.pick(res.main).then(function (picked) {
          if (picked.split(',').indexOf(res.main) < 0) throw new Error('Базу не вибрано. Натисніть «Приєднатися» ще раз.');
          setSheetId(res.main);
          var st = new SheetsStore(res.main); S.store = st;
          step('Підключення до бази…');
          return st.init().then(function () { return { title: st.title || 'Облік', role: st.myRole() }; });
        });
      });
      function poll() {
        stop();
        return R.values(REQ_SHEET, 'A2:E').then(function (rows) {
          for (var i = rows.length - 1; i >= 0; i--) {
            var r = rows[i]; if (str(r[1]).trim().toLowerCase() !== me) continue;
            var st = str(r[3]).trim();
            if (st.indexOf('OK:') === 0) return { main: st.slice(3) };
            if (st === 'Відхилено') throw new Error('Запит відхилено: ключ застарів або командир прибрав вас з екіпажу.');
            if (st.indexOf('Помилка') === 0) throw new Error(st);
            break;
          }
          if (Date.now() - t0 > 20 * 60 * 1000) throw new Error('Командир ще не відкрив програму. Запит збережено — спробуйте пізніше.');
          return wait(5000).then(poll);
        });
      }
    }
  };
  function backend() { return S.store instanceof DemoStore ? S.store : Real; }

  // програма командира перевіряє нові запити, поки відкрита
  var reqTimer = null, reqBusy = false;
  function watchRequests(on) {
    if (reqTimer) { clearInterval(reqTimer); reqTimer = null; }
    if (!on || !(S.store instanceof SheetsStore) || S.role !== 'commander') return;
    var run = function () {
      if (reqBusy || document.hidden || !(S.store instanceof SheetsStore)) return;
      reqBusy = true;
      S.store.processRequests().then(function (n) { if (n) toast('До екіпажу приєднано: ' + n); }).catch(function () {}).then(function () { reqBusy = false; });
    };
    run(); reqTimer = setInterval(run, 15000);
  }

  // ===================== ІНТЕРФЕЙС =====================
  var S = { store: null, data: {}, tab: 'drones', q: '', filter: '', log: null, busy: false, retry: null, role: '' };
  var TABS = [['drones', 'Дрони'], ['batteries', 'АКБ'], ['stations', 'Наземка']];
  var CLOSED_TABS = { batteries: true }; // вкладка ще в розробці
  var COLORS = { 'Робоча': 'var(--ok)', 'На ремонт': 'var(--warn)', 'Справний на позиції': 'var(--ok)', 'Справний на ППД': 'var(--ok2)',
    'Ремонт на позиції': 'var(--warn)', 'Ремонт на ППД': 'var(--warn2)', 'Втрачений': 'var(--bad)',
    'Справний': 'var(--ok)', 'Справна': 'var(--ok)', 'Ремонт': 'var(--warn)', 'Перевірити': 'var(--warn)',
    'Резерв': 'var(--res)', 'Втрачено': 'var(--bad)', 'Втрачена': 'var(--bad)', 'Пошкоджена': 'var(--bad)',
    'Списано': 'var(--gray)', 'Списана': 'var(--gray)' };
  // значок Wi-Fi (Старлінк) — малюнок, однаковий на всіх телефонах
  function wifiIcon() {
    var NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'wifi'); svg.setAttribute('aria-label', 'Старлінк');
    ['M2 8.8a15 15 0 0 1 20 0', 'M5.5 12.4a10 10 0 0 1 13 0', 'M9 15.9a5 5 0 0 1 6 0'].forEach(function (d) {
      var p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); svg.appendChild(p);
    });
    var c = document.createElementNS(NS, 'circle'); c.setAttribute('cx', '12'); c.setAttribute('cy', '19.3'); c.setAttribute('r', '1.6'); svg.appendChild(c);
    return svg;
  }
  function byId(cat, id) { return (S.data[cat] || []).filter(function (x) { return x.id === id; })[0]; }
  function stationName(st) { return st ? (st.serial ? '№ ' + st.serial : st.name) : ''; }
  function droneName(d) { return d.serial ? '№ ' + d.serial : d.name; }
  function dronesOf(stationId) { return (S.data.drones || []).filter(function (d) { return d.station === stationId && !isArchived(d); }); }

  // DOM лише через textContent — дані ніколи не вставляються як HTML
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (k === 'text') e.textContent = v;
      else if (k === 'on') Object.keys(v).forEach(function (ev) { e.addEventListener(ev, v[ev]); });
      else if (k === 'style') e.style.cssText = v;
      else e.setAttribute(k, v);
    });
    (kids || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function $(id) { return document.getElementById(id); }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
  function show(id, on) { $(id).classList.toggle('hidden', !on); }
  function toast(msg, err) {
    var t = $('toast'); t.textContent = msg; t.className = 'toast' + (err ? ' err' : ''); t.style.display = 'block';
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.style.display = 'none'; }, err ? 5000 : 2400);
  }
  // анімований чоловічок із планшетом
  function loader(text, sub) {
    var n = $('loaderTpl').content.firstElementChild.cloneNode(true);
    var lt = n.querySelector('.lt'); lt.textContent = text || 'Завантаження…';
    if (sub) lt.appendChild(el('small', { text: sub }));
    return n;
  }
  function busyView(text, sub) { var v = $('view'); clear(v); v.appendChild(loader(text, sub)); }
  // власне вікно підтвердження (системне confirm() на iPhone виглядає чужорідно)
  function ask(text, yes, danger) {
    return new Promise(function (res) {
      $('dlgText').textContent = text;
      var y = $('dlgYes'), no = $('dlgNo');
      y.textContent = yes || 'Так'; y.className = 'btn ' + (danger ? 'del' : 'pri'); y.style.flex = '1';
      function done(v) { $('dlg').classList.remove('show'); y.onclick = no.onclick = null; res(v); }
      y.onclick = function () { done(true); }; no.onclick = function () { done(false); };
      $('dlg').classList.add('show');
    });
  }
  function copyText(text, what) {
    function legacy() {
      var t = el('textarea', { style: 'position:fixed;top:-100px;opacity:0' }); t.value = text; document.body.appendChild(t);
      t.select(); t.setSelectionRange(0, text.length);
      var ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(t); return ok;
    }
    var p = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(text).then(function () { return true; }, legacy) : Promise.resolve(legacy());
    return p.then(function (ok) { toast(ok ? (what || 'Ключ') + ' скопійовано' : 'Не вдалося скопіювати — виділіть текст і скопіюйте вручну', !ok); });
  }
  function shareText(text) {
    if (window.Native) return Bridge.call('share', { text: text }).catch(function (e) { toast(e.message, true); });
    if (navigator.share) return navigator.share({ text: text }).catch(function (e) { if (!e || e.name !== 'AbortError') return copyText(text); });
    return copyText(text);
  }
  function keyMessage(key) {
    return 'Ключ до бази «' + (S.store.title || 'Облік') + '».\nВідкрий застосунок «Облік» → «Я з екіпажу» → вкажи свою пошту й встав ключ:\n' + key;
  }
  function setChrome(on) {
    show('refresh', on); show('menu', on); show('fab', on && S.tab !== 'log' && S.tab !== 'archive' && !CLOSED_TABS[S.tab] && S.role !== 'reader');
    $('user').textContent = on ? (Auth.email || '') : '';
    if (!on) clear($('tabs'));
  }
  function fail(e, retry) {
    if (e && e.auth) { S.retry = retry || null; return screenLogin('Сесія завершилась. Увійдіть ще раз — зміни не втрачено.'); }
    toast(e.message || String(e), true);
  }
  function getSheetId() { try { return localStorage.getItem('oblik.sheet') || ''; } catch (e) { return ''; } }
  function setSheetId(v) { try { if (v) localStorage.setItem('oblik.sheet', v); else localStorage.removeItem('oblik.sheet'); } catch (e) {} }

  // ---- повторний вхід (база вже підключена) ----
  function screenLogin(msg) {
    closeForm(true); setChrome(false); watchRequests(false);
    var v = $('view'); clear(v);
    var btn = el('button', { class: 'btn pri', text: 'Увійти через Google' });
    btn.addEventListener('click', function () {
      btn.disabled = true; btn.textContent = '…';
      Auth.signIn(true).then(function () {
        var r = S.retry; S.retry = null;
        if (r && S.store) { setChrome(true); watchRequests(true); return r(); }
        return start();
      }).catch(function (e) { toast(e.message, true); btn.disabled = false; btn.textContent = 'Увійти через Google'; });
    });
    v.appendChild(el('div', { class: 'card' }, [el('h3', { text: 'Вхід' }), el('p', { text: msg || 'Увійдіть своїм Google-акаунтом.' }), btn]));
  }

  // підключити базу за посиланням / зі свого Диска (для старих баз і повторного входу командира)
  function connectExisting(id) {
    return Auth.signIn(true).then(function () { return Auth.pick(id || ''); }).then(function (picked) {
      var ids = picked.split(',').map(function (x) { return x.trim(); }).filter(Boolean);
      if (!ids.length) throw new Error('Базу не вибрано');
      setSheetId(id && ids.indexOf(id) >= 0 ? id : ids[0]); S.store = null; return start();
    });
  }

  // ---- вхід: вибір ролі ----
  function screenWelcome(msg) {
    closeForm(true); setChrome(false);
    var v = $('view'); clear(v);
    v.appendChild(el('div', { class: 'card' }, [
      el('h3', { text: 'Вхід до обліку' }),
      el('p', { text: msg || 'Хто ви в екіпажі?' }),
      el('button', { class: 'role', on: { click: screenCommander } }, [
        el('div', { class: 'ic', text: '🎖' }),
        el('div', {}, [el('b', { text: 'Я командир' }), el('span', { text: 'Створити базу екіпажу й отримати ключ' })])
      ]),
      el('button', { class: 'role', on: { click: function () { screenJoin(); } } }, [
        el('div', { class: 'ic', text: '👥' }),
        el('div', {}, [el('b', { text: 'Я з екіпажу' }), el('span', { text: 'Приєднатися до бази командира за ключем' })])
      ]),
      el('p', { class: 'hint', text: 'Дані зберігаються лише на Google Диску командира. Інших файлів на Диску застосунок не бачить.' })
    ]));
  }

  // ---- командир: вхід → назва → створити базу ----
  function screenCommander() {
    var v = $('view'); clear(v);
    var signed = !!Auth.email && S.role !== 'crew' && (S.store instanceof DemoStore || Auth.valid());
    var crew = el('input', { type: 'text', placeholder: 'Назва екіпажу (напр. «Екіпаж 3»)', maxlength: '40', autocomplete: 'off' });
    var mk = el('button', { class: 'btn pri', text: signed ? 'Створити базу' : 'Увійти через Google і створити базу' });
    mk.addEventListener('click', function () {
      var name = clean(crew.value).slice(0, 40);
      if (!name) return toast('Вкажіть назву екіпажу', true);
      // вікно входу Google відкриваємо одразу по натисканню (інакше Safari його заблокує)
      var demo = S.store instanceof DemoStore;
      var login = signed || demo ? Promise.resolve() : Auth.signIn(true);
      login.then(function () { return ask('Створити базу «Облік — ' + name + '» на Google Диску ' + (Auth.email || 'вашому') + '?', 'Створити'); }).then(function (ok) {
        if (!ok) return;
        var had = getSheetId();
        var p = signed || !demo ? Promise.resolve() : (busyView('Вхід через Google…'), wait(1300).then(function () { Auth.email = 'komandyr@example.com'; }));
        p.then(function () {
          busyView('Створюю базу на вашому Google Диску…', 'Таблиця «Облік — ' + name + '»');
          return backend().createBase(name);
        }).then(function (key) {
          S.role = 'commander'; S.tab = 'drones'; screenKeyReady(key);
        }).catch(function (e) {
          // таблиця вже створена, але щось не завершилось — відкриваємо її, а не пропонуємо створити другу
          if (!demo && getSheetId() && getSheetId() !== had) { toast('Базу створено, але ключ ще не готовий: ☰ → Кабінет командира → «Створити ключ»', true); return start(); }
          toast(e.message || String(e), true); screenCommander();
        });
      }).catch(function (e) { toast(e.message, true); });
    });
    v.appendChild(el('div', { class: 'card' }, [
      el('h3', { text: '🎖 Командир' }),
      el('ol', { class: 'steps' }, [
        el('li', { text: 'Увійдіть своїм Google-акаунтом — база створиться на вашому Диску.' }),
        el('li', { text: 'Отримаєте ключ бази. Надішліть його екіпажу (Signal тощо).' }),
        el('li', { text: 'Екіпаж вкаже свою пошту й ключ — і доступ відкриється сам.' })
      ]),
      el('div', { class: 'stack' }, [crew, mk]),
      el('button', { class: 'link', style: 'display:block', text: 'Вже маєте базу? Вибрати її зі свого Диска', on: { click: function () {
        if (S.store instanceof DemoStore) return toast('У демо це не працює — відкриється вікно Google з вашими таблицями');
        busyView('Вхід через Google…');
        connectExisting('').catch(function (e) { fail(e); screenCommander(); });
      } } }),
      el('button', { class: 'link', style: 'display:block', text: '← Назад', on: { click: function () { screenWelcome(); } } })
    ]));
  }

  function screenKeyReady(key) {
    setChrome(false);
    var v = $('view'); clear(v);
    v.appendChild(el('div', { class: 'card' }, [
      el('h3', { text: '✅ Базу створено' }),
      el('p', { text: 'Це ключ вашої бази. Надішліть його новому члену екіпажу — більше нічого робити не треба.' }),
      el('div', { class: 'keybox', text: key }),
      el('div', { class: 'btns' }, [
        el('button', { class: 'btn', text: '📋 Копіювати', on: { click: function () { copyText(key); } } }),
        el('button', { class: 'btn', text: '📤 Надіслати', on: { click: function () { shareText(keyMessage(key)); } } })
      ]),
      el('p', { class: 'hint', text: 'Ключ завжди можна знайти тут: ☰ → Кабінет командира.' }),
      el('div', { class: 'stack', style: 'margin-top:12px' }, [
        el('button', { class: 'btn pri', text: 'Перейти до обліку →', on: { click: function () { load().then(function () { watchRequests(true); }); } } })
      ])
    ]));
  }

  // ---- екіпаж: пошта + ключ ----
  function screenJoin(prefill) {
    var v = $('view'); clear(v);
    prefill = prefill || {};
    var email = el('input', { type: 'email', placeholder: 'name@gmail.com', autocomplete: 'email', maxlength: '120', inputmode: 'email', autocapitalize: 'off' });
    var key = el('textarea', { class: 'key', rows: '3', placeholder: 'UPA-…', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    email.value = prefill.email || ''; key.value = prefill.key || '';
    var go = el('button', { class: 'btn pri', text: 'Приєднатися' });
    go.addEventListener('click', function () {
      var e = email.value.trim().toLowerCase(), k = parseKey(key.value);
      if (!EMAIL_RE.test(e)) return toast('Перевірте адресу пошти', true);
      if (!k) return toast('Ключ неправильний. Скопіюйте його повністю, починаючи з «UPA-»', true);
      var cancelled = false;
      function step(t, sub) {
        if (cancelled) return;
        busyView(t, sub);
        $('view').appendChild(el('div', { style: 'text-align:center' }, [el('button', { class: 'link', text: 'Скасувати', on: { click: function () {
          cancelled = true; screenJoin({ email: e, key: k.key });
        } } })]));
      }
      backend().join(e, k.key, step, function () { return cancelled; }).then(function (r) {
        if (cancelled) return;
        S.role = r.role; S.tab = 'drones';
        toast('Ви в екіпажі «' + r.title.replace(/^Облік — /, '') + '». Роль: ' + ROLES[r.role]);
        load();
      }).catch(function (x) { if (cancelled) return; fail(x); screenJoin({ email: e, key: k.key }); });
    });
    var kids = [
      el('h3', { text: '👥 Приєднатися до екіпажу' }),
      el('label', { class: 'lbl', text: 'Ваша пошта Google — нею ви будете входити' }),
      el('div', { class: 'stack' }, [email]),
      el('label', { class: 'lbl', text: 'Ключ від командира' }),
      el('div', { class: 'stack' }, [key, go]),
      el('p', { class: 'hint', text: 'Відкриється вікно Google — увійдіть саме цією поштою. Підтверджувати листи не треба.' })
    ];
    if (S.store instanceof DemoStore) kids.push(el('button', { class: 'link', text: '🧪 Підставити демо-ключ', on: { click: function () {
      if (!email.value) email.value = 'novyi.boec@example.com';
      key.value = 'UPA-1' + rnd(32) + '.' + rnd(8);
    } } }));
    else kids.push(el('button', { class: 'link', style: 'display:block', text: 'Маю посилання на таблицю (старий спосіб)', on: { click: function () {
      var link = key.value.trim();
      var id = parseSheetId(link);
      if (!id) return toast('Вставте посилання на Google Таблицю в поле ключа й натисніть ще раз', true);
      busyView('Підключення…');
      connectExisting(id).catch(function (x) { fail(x); screenJoin({ email: email.value }); });
    } } }));
    kids.push(el('button', { class: 'link', style: 'display:block', text: '← Назад', on: { click: function () { screenWelcome(); } } }));
    v.appendChild(el('div', { class: 'card' }, kids));
    setTimeout(function () { (email.value ? key : email).focus(); }, 50);
  }

  function start() {
    if (S.store instanceof DemoStore) {
      busyView('Запуск…');
      return wait(600).then(function () { screenWelcome(); });
    }
    var id = getSheetId();
    if (!id) { busyView('Запуск…'); return Auth.signIn(false).catch(function () {}).then(function () { screenWelcome(); }); }
    busyView('Завантаження…');
    return Auth.ensure().then(function () {
      S.store = new SheetsStore(id);
      return S.store.boot();
    }).then(function (d) {
      S.role = S.store.myRole();
      S.data = d; S.log = null; render();
      watchRequests(true);
    }).catch(function (e) {
      if (e.auth) return screenLogin();
      screenNoBase(e);
    });
  }

  // база підключена, але зараз не відкрилась: не забуваємо її, даємо повторити
  function screenNoBase(e) {
    closeForm(true); setChrome(false); watchRequests(false);
    var v = $('view'); clear(v);
    v.appendChild(el('div', { class: 'card' }, [
      el('h3', { text: 'База зараз не відкрилась' }), el('p', { text: e.message || String(e) }),
      el('div', { class: 'stack' }, [el('button', { class: 'btn pri', text: 'Спробувати ще раз', on: { click: function () { start(); } } })]),
      el('button', { class: 'link', style: 'display:block', text: 'Підключити іншу базу', on: { click: function () { S.store = null; screenWelcome(); } } })
    ]));
  }

  function load() {
    busyView('Завантаження…', 'Рахую борти й наземки');
    return S.store.loadAll().then(function (d) { S.data = d; S.log = null; render(); })
      .catch(function (e) {
        if (e.auth) return fail(e, load);
        $('view').replaceChildren(el('div', { class: 'empty', text: 'Помилка: ' + e.message }));
      });
  }

  function renderTabs() {
    var n = $('tabs'); clear(n);
    TABS.forEach(function (t) {
      n.appendChild(el('button', { class: S.tab === t[0] ? 'on' : '', text: t[1], on: { click: function () {
        S.tab = t[0]; S.q = ''; S.filter = ''; render();
      } } }));
    });
  }

  function render() {
    setChrome(true); renderTabs();
    if (S.tab === 'log') return renderLog();
    if (S.tab === 'archive') return renderArchive();
    var v = $('view'); clear(v);
    if (CLOSED_TABS[S.tab]) {
      v.appendChild(el('div', { class: 'card soon' }, [el('div', { class: 'ic', text: '🛠' }), el('h3', { text: 'Ще у розробці' }),
        el('p', { text: 'Розділ «' + SCHEMA[S.tab].title + '» з’явиться в одному з наступних оновлень.' })]));
      return;
    }
    var def = SCHEMA[S.tab], items = listed(S.tab);
    var stF = def.fields.filter(function (f) { return f.key === 'status'; })[0];
    var chips = el('div', { class: 'chips' });
    chips.appendChild(chip('Всього', items.length, ''));
    stF.options.concat(stF.options === SG ? SG_OLD : stF.options === SN ? ['Резерв', 'Втрачений', 'Втрачено', 'Списано'] : []).forEach(function (o) {
      var c = items.filter(function (i) { return i.status === o; }).length;
      if (c) chips.appendChild(chip(o + (stF.options.indexOf(o) < 0 ? ' (старий)' : ''), c, o));
    });
    if (S.tab === 'drones') {
      var sl = items.filter(function (i) { return !!i.starlink; }).length;
      if (sl) chips.appendChild(chip([wifiIcon(), 'Зі Старлінком'], sl, '__sl'));
    }
    v.appendChild(chips);
    var search = el('input', { type: 'search', placeholder: 'Пошук: серійний, Старлінк, модель…' });
    search.value = S.q;
    search.addEventListener('input', function () { S.q = search.value; drawList(); });
    v.appendChild(search);
    v.appendChild(el('div', { class: 'list', id: 'list' }));
    drawList();
    function chip(label, count, val) {
      return el('span', { class: 'chip' + (S.filter === val ? ' on' : ''),
        style: val && COLORS[val] ? 'border-color:' + COLORS[val] : '',
        on: { click: function () { S.filter = (S.filter === val ? '' : val); render(); } } },
        [].concat(label, [el('b', { text: String(count) })]));
    }
  }

  // те, що показуємо у вкладці: без архіву
  function listed(cat) { return (S.data[cat] || []).filter(function (i) { return cat !== 'drones' || !isArchived(i); }); }
  function drawList() {
    var def = SCHEMA[S.tab], list = $('list'); clear(list);
    var q = S.q.trim().toLowerCase(), all = listed(S.tab);
    var items = all.filter(function (i) {
      if (S.filter === '__sl') { if (!i.starlink) return false; }
      else if (S.filter && i.status !== S.filter) return false;
      if (!q) return true;
      var extra = S.tab === 'drones' ? stationName(byId('stations', i.station)) : dronesOf(i.id).map(droneName).join(' ');
      return i.id.toLowerCase().indexOf(q) >= 0 || extra.toLowerCase().indexOf(q) >= 0 ||
        def.fields.some(function (f) { return str(i[f.key]).toLowerCase().indexOf(q) >= 0; });
    }).sort(function (a, b) {
      return rank(a.status) - rank(b.status) || str(a.serial || a.name).localeCompare(str(b.serial || b.name), 'uk', { numeric: true }) || str(a.name).localeCompare(str(b.name), 'uk');
    });
    if (!items.length) {
      list.appendChild(el('div', { class: 'empty', text: all.length ? 'Нічого не знайдено' : 'Поки порожньо. Натисніть «+», щоб додати.' }));
      return;
    }
    items.forEach(function (i) {
      // головне — серійний № борта і № Старлінка, далі модель
      var title = el('div', { class: 't' });
      title.appendChild(el('span', { text: i.serial ? '№ ' + i.serial : i.name }));
      if (i.starlink) title.appendChild(el('span', { class: 'sl' }, [wifiIcon(), i.starlink]));
      var link = '';
      if (S.tab === 'drones' && i.station) { var st = byId('stations', i.station); link = '💻 ' + (st ? stationName(st) : 'наземку видалено'); }
      if (S.tab === 'stations') { var ds = dronesOf(i.id); if (ds.length) link = '✈ ' + ds.map(droneName).join(', '); }
      var left = S.tab === 'drones' ? archiveIn(i) : null;
      var sub = [left === null ? '' : 'в архів ' + (left > 864e5 ? 'через ' + Math.ceil(left / 864e5) + ' дн.' : 'менш ніж за добу'), i.serial ? i.name : '', link, i.cycles && (i.cycles + ' цикл.'), i.software, i.note]
        .filter(Boolean).join(' · ');
      var col = COLORS[i.status] || 'var(--gray)';
      list.appendChild(el('div', { class: 'row', style: 'border-left-color:' + col, on: { click: function () { openForm(i); } } }, [
        el('div', { class: 'main' }, [title, el('div', { class: 's', text: sub || '—' })]),
        el('span', { class: 'badge', style: 'background:' + col, text: i.status })
      ]));
    });
  }

  // ---- архів втрачених бортів ----
  function renderArchive() {
    var v = $('view'), all = (S.data.drones || []).filter(isArchived).sort(function (a, b) { return lostSince(b).localeCompare(lostSince(a)); });
    clear(v);
    v.appendChild(el('div', { class: 'archh' }, [el('b', { text: '🗄 Архів · ' + all.length }), el('button', { class: 'link', text: '← До дронів', on: { click: function () { S.tab = 'drones'; S.q = ''; render(); } } })]));
    v.appendChild(el('p', { class: 'hint', style: 'margin:0 0 10px', text: 'Борти зі статусом «Втрачений» потрапляють сюди через 3 дні й зберігаються безстроково.' }));
    var search = el('input', { type: 'search', placeholder: 'Пошук в архіві: серійний, Старлінк, модель…' }), list = el('div', { class: 'list' });
    search.addEventListener('input', draw); v.appendChild(search); v.appendChild(list); draw();
    function draw() {
      clear(list);
      var q = search.value.trim().toLowerCase(), items = all.filter(function (i) { return [i.id, i.serial, i.name, i.starlink, i.note].join(' ').toLowerCase().indexOf(q) >= 0; });
      if (!items.length) list.appendChild(el('div', { class: 'empty', text: all.length ? 'Нічого не знайдено' : 'Архів порожній' }));
      items.forEach(function (i) {
        var title = el('div', { class: 't' }, [el('span', { text: droneName(i) })]);
        if (i.starlink) title.appendChild(el('span', { class: 'sl' }, [wifiIcon(), i.starlink]));
        list.appendChild(el('div', { class: 'row', style: 'border-left-color:var(--bad)', on: { click: function () { openArchived(i); } } }, [
          el('div', { class: 'main' }, [title, el('div', { class: 's', text: (i.serial ? i.name + ' · ' : '') + 'втрачено ' + lostSince(i).slice(0, 10) })])]));
      });
    }
  }
  function openArchived(i) {
    var sh = $('sheet'); clear(sh);
    var st = byId('stations', i.station);
    sh.appendChild(el('h3', { text: 'Архів: ' + droneName(i) }));
    [['Модель', i.name], ['Серійний №', i.serial, 'Серійний №'], ['Кіт Старлінка', i.starlink, 'Кіт Старлінка'], ['Статус', i.status], ['Втрачено з', lostSince(i)],
      ['Наземка (ноутбук)', st ? stationName(st) : ''], ['Примітка', i.note], ['Останній запис', i.updated + (i.updatedBy ? ' · ' + i.updatedBy : '')]].forEach(function (r) {
      if (!r[1]) return;
      sh.appendChild(el('div', { class: 'f' }, [el('label', { text: r[0] }), el('div', { class: 'withcopy' }, [
        el('div', { class: 'linked sel', text: r[1] }), r[2] ? copyBtn(function () { return r[1]; }, r[2]) : null])]));
    });
    sh.appendChild(el('div', { class: 'stack' }, [
      el('button', { class: 'btn', text: '📋 Копіювати все', on: { click: function () {
        copyText([i.name, i.serial && 'Серійний №: ' + i.serial, i.starlink && 'Кіт Старлінка: ' + i.starlink, 'Втрачено з: ' + lostSince(i), i.note && 'Примітка: ' + i.note].filter(Boolean).join('\n'), 'Дані борта');
      } } }),
      S.role !== 'reader' ? el('button', { class: 'btn pri', text: '↩ Повернути з архіву', on: { click: function () { openRestore(i); } } }) : null,
      el('button', { class: 'btn', text: 'Закрити', on: { click: function () { closeForm(); } } })
    ]));
    $('modal').classList.add('show');
  }
  function openRestore(i) {
    var sh = $('sheet'); clear(sh);
    sh.appendChild(el('h3', { text: 'Повернути ' + droneName(i) }));
    sh.appendChild(el('p', { class: 'hint', style: 'margin:0 0 12px', text: 'Виберіть статус, з яким борт повернеться у список. «Втрачений» залишить його у списку ще на 3 дні.' }));
    var stack = el('div', { class: 'stack' });
    SG.forEach(function (st) {
      stack.appendChild(el('button', { class: 'btn', style: 'border-left:4px solid ' + COLORS[st], text: st, on: { click: function () { go(st); } } }));
    });
    stack.appendChild(el('button', { class: 'btn', text: 'Назад', on: { click: function () { openArchived(i); } } }));
    sh.appendChild(stack);
    function go(st) {
      var p = { id: i.id, status: st, fromArchive: true };
      SCHEMA.drones.fields.forEach(function (f) { if (f.key !== 'status') p[f.key] = i[f.key]; });
      S.busy = true; Array.prototype.forEach.call(sh.querySelectorAll('button'), function (b) { b.disabled = true; });
      S.store.save('drones', p).then(function (saved) {
        S.data.drones = S.data.drones.map(function (x) { return x.id === saved.id ? saved : x; });
        S.log = null; S.busy = false; closeForm(); S.tab = 'drones'; S.q = ''; S.filter = ''; render(); toast('Повернуто: ' + droneName(saved));
      }).catch(function (e) { S.busy = false; fail(e, function () { S.tab = 'archive'; render(); }); if (!e.auth) openRestore(i); });
    }
  }
  function copyBtn(get, what) {
    return el('button', { class: 'copy', type: 'button', title: 'Копіювати', 'aria-label': 'Копіювати: ' + what, text: '📋', on: { click: function () {
      var v = str(get()).trim(); if (!v) return toast('Поле порожнє', true); copyText(v, what);
    } } });
  }

  function renderLog() {
    var v = $('view'); clear(v);
    if (!S.log) {
      v.appendChild(loader('Завантаження журналу…'));
      S.store.getLog(150).then(function (r) { S.log = r; if (S.tab === 'log') renderLog(); })
        .catch(function (e) { fail(e, function () { S.tab = 'log'; return load(); }); });
      return;
    }
    var list = el('div', { class: 'list' }); v.appendChild(list);
    if (!S.log.length) list.appendChild(el('div', { class: 'empty', text: 'Журнал порожній' }));
    S.log.forEach(function (l) {
      list.appendChild(el('div', { class: 'log' }, [
        el('div', { class: 'h', text: l.action + ' · ' + l.section + ' · ' + l.id }),
        el('div', { class: 's', text: l.time + ' — ' + l.user }),
        l.details ? el('div', { class: 'd', text: l.details }) : null
      ]));
    });
  }

  // ---- «+»: ручний чи авто ----
  function openAdd() {
    var sh = $('sheet'); clear(sh);
    sh.appendChild(el('h3', { text: 'Додати: ' + SCHEMA[S.tab].title }));
    sh.appendChild(el('button', { class: 'role', id: 'addManual', on: { click: function () { openForm(null); } } }, [
      el('div', { class: 'ic', text: '✍️' }), el('div', {}, [el('b', { text: 'Ручний' }), el('span', { text: 'Ввести дані самому' })])]));
    sh.appendChild(el('button', { class: 'role', id: 'addAuto', on: { click: function () { openAuto(); } } }, [
      el('div', { class: 'ic', text: '📷' }), el('div', {}, [el('b', {}, ['Авто', el('i', { class: 'exp', text: 'експеримент' })]),
        el('span', { text: 'Сфотографувати наліпку — програма сама заповнить поля' })])]));
    sh.appendChild(el('div', { class: 'btns' }, [el('button', { class: 'btn', text: 'Скасувати', on: { click: function () { closeForm(); } } })]));
    $('modal').classList.add('show');
  }
  // keep — що вже введено у формі (для «ще одне фото»): заповнені поля не змінюємо
  function openAuto(keep, error) {
    var sh = $('sheet'), cat = S.tab; clear(sh);
    function back() { if (keep) openForm(null, keep.values, keep.scan); else openAdd(); }
    function shot(source) {
      // камеру відкриваємо одразу по натисканню (інакше Safari заблокує)
      takePhoto(source).then(function (url) {
        if (!sh.contains(tip)) return; // вікно вже закрили
        recognize(cat, url, keep);
      }).catch(function (e) { if (e.code !== 'cancel') toast(e.message, true); });
    }
    sh.appendChild(el('h3', { text: keep ? 'Авто: ще одне фото' : 'Авто: ' + SCHEMA[cat].title }));
    if (error) sh.appendChild(el('div', { class: 'warn', text: error }));
    var tip = el('ul', { class: 'steps' }, (cat === 'drones'
      ? ['Зніміть табличку з номером борта або білу панель: зверху номер борта, нижче кіт Старлінка (KIT…).', 'Старлінк на іншій наліпці? Після першого фото можна додати друге.']
      : ['Зніміть наліпку на дні ноутбука: модель і S/N (у Dell — Service Tag).']
    ).concat(['Ближче, щоб наліпка займала більшу частину кадру, без відблисків.', 'Рядки з номерами не мають бути перекриті кабелем чи рукою.']).map(function (t) { return el('li', { text: t }); }));
    sh.appendChild(tip);
    sh.appendChild(el('div', { class: 'stack' }, [
      el('button', { class: 'btn pri', text: '📷 Зробити фото', on: { click: function () { shot('camera'); } } }),
      el('button', { class: 'btn', text: '🖼 Вибрати з галереї', on: { click: function () { shot('gallery'); } } }),
      error && !keep ? el('button', { class: 'btn', text: '✍️ Ввести вручну', on: { click: function () { openForm(null); } } }) : null,
      el('button', { class: 'btn', text: 'Назад', on: { click: back } })
    ]));
    sh.appendChild(el('p', { class: 'hint', text: '🔒 Фото обробляється лише на цьому телефоні: нікуди не надсилається й у базу не записується.' }));
    $('modal').classList.add('show');
  }
  function recognize(cat, url, keep) {
    var sh = $('sheet'); clear(sh);
    var ld = loader('Готую розпізнавання…', window.Native ? '' : 'Перший раз завантажується модуль, близько 20 МБ'), lt = ld.querySelector('.lt');
    sh.appendChild(ld);
    sh.appendChild(el('div', { class: 'btns' }, [el('button', { class: 'btn', text: 'Скасувати', on: { click: function () { window.OblikScan.stop(); } } })]));
    window.OblikScan.run(cat, url, function (step, p) {
      if (step === 'read') lt.textContent = p ? 'Читаю наліпку… ' + Math.round(p * 100) + '%' : 'Шукаю текст і штрихкоди…';
    }).then(function (r) {
      if (!sh.contains(ld)) return;
      if (!Object.keys(r.fields).length && !r.more.length) return openAuto(keep, 'На фото не знайшлося ні номера, ні моделі. Спробуйте ближче й при кращому світлі.');
      var values = keep ? Object.assign({}, keep.values) : {}, scan = { fields: keep ? Object.assign({}, keep.scan.fields) : {}, more: (keep ? keep.scan.more : []).concat(r.more) };
      Object.keys(r.fields).forEach(function (k) {
        var was = scan.fields[k], v = clean(r.fields[k].value);
        if (!str(values[k]).trim()) { values[k] = v; scan.fields[k] = r.fields[k]; }
        // попередній номер був сумнівний і його не правили вручну — беремо надійніший, старий лишаємо у «Ще знайдено»
        else if (k === 'serial' && was && was.weak && !r.fields[k].weak && values[k] === was.value) { scan.more.unshift(values[k]); values[k] = v; scan.fields[k] = r.fields[k]; }
        else if (k === 'serial' && values[k] !== r.fields[k].value) { scan.more.unshift(r.fields[k].value); if (!r.fields[k].weak) scan.conflict = r.fields[k].value; }
      });
      openForm(null, values, scan);
    }).catch(function (e) {
      if (!sh.contains(ld)) return;
      openAuto(keep, e.code === 'cancel' ? '' : e.message);
    });
  }

  function openForm(item, prefill, scan) {
    var def = SCHEMA[S.tab], cat = S.tab, isNew = !item, ro = S.role === 'reader';
    item = item || {};
    var src = prefill || item;
    var sh = $('sheet'); clear(sh);
    sh.appendChild(el('h3', { text: isNew ? 'Додати: ' + def.title : (item.serial ? '№ ' + item.serial + ' · ' + item.name : item.name) }));
    if (!isNew) sh.appendChild(el('div', { class: 'meta', text: 'ID ' + item.id + ' · оновлено ' + item.updated + ' · ' + item.updatedBy }));
    if (scan) sh.appendChild(el('div', { class: 'warn', text: 'Заповнено з фото. Звірте кожен знак із наліпкою перед збереженням: 0 і O, 1 і I, 5 і S, 8 і B легко сплутати.' }));
    var inputs = {}, wraps = {};
    def.fields.forEach(function (f) {
      var inp, box;
      if (f.type === 'model') {
        // випадаюче меню шаблонів + «Інша модель…»
        var sel = el('select'), other = el('input', { type: 'text', maxlength: '120', placeholder: 'Впишіть модель', autocomplete: 'off', style: 'margin-top:6px' });
        if (isNew) sel.appendChild(el('option', { value: '', text: '— виберіть модель —' }));
        f.options.forEach(function (o) { sel.appendChild(el('option', { value: o, text: o })); });
        sel.appendChild(el('option', { value: '__other', text: 'Інша модель…' }));
        var cur = str(src[f.key]);
        if (!cur) sel.value = '';
        else if (f.options.indexOf(cur) >= 0) sel.value = cur;
        else { sel.value = '__other'; other.value = cur; }
        var sync = function () { other.classList.toggle('hidden', sel.value !== '__other'); if (sel.value === '__other') other.focus(); };
        sel.addEventListener('change', sync); other.classList.toggle('hidden', sel.value !== '__other');
        sel.disabled = other.disabled = ro;
        box = el('div', {}, [sel, other]);
        inp = { get value() { return sel.value === '__other' ? other.value : sel.value; }, addEventListener: function () {} };
      } else if (f.type === 'select') {
        inp = el('select');
        var curS = str(src[f.key]), legacy = !!curS && f.options.indexOf(curS) < 0;
        if (legacy) inp.appendChild(el('option', { value: '', text: '— виберіть новий статус —' }));
        f.options.forEach(function (o) { inp.appendChild(el('option', { value: o, text: o })); });
        inp.value = legacy ? '' : (curS || f.options[0]);
        if (legacy) box = el('div', {}, [inp, el('div', { class: 'meta', style: 'margin-top:4px', text: 'Був статус: «' + curS + '» — такого більше немає, виберіть новий.' })]);
      } else if (f.type === 'station') {
        // прив'язка ноутбука (наземки) до борта
        inp = el('select');
        inp.appendChild(el('option', { value: '', text: '— не прив’язано —' }));
        var curSt = str(src[f.key]);
        (S.data.stations || []).slice().sort(function (a, b) { return stationName(a).localeCompare(stationName(b), 'uk', { numeric: true }); }).forEach(function (st) {
          var busy = dronesOf(st.id).filter(function (d) { return d.id !== item.id; });
          inp.appendChild(el('option', { value: st.id, text: stationName(st) + (st.serial ? ' · ' + st.name : '') + (busy.length ? ' (вже: ' + busy.map(droneName).join(', ') + ')' : '') }));
        });
        if (curSt && !byId('stations', curSt)) inp.appendChild(el('option', { value: curSt, text: 'Наземку видалено (' + curSt + ')' }));
        inp.value = curSt;
        if (!(S.data.stations || []).length) box = el('div', {}, [inp, el('div', { class: 'meta', style: 'margin-top:4px', text: 'Спершу додайте ноутбук у вкладці «Наземка».' })]);
      } else if (f.type === 'textarea') {
        inp = el('textarea', { rows: '3', maxlength: String(MAX_LEN) }); inp.value = src[f.key] || '';
      } else {
        inp = el('input', { type: f.type === 'number' ? 'number' : 'text', maxlength: String(MAX_LEN),
          inputmode: f.type === 'number' ? 'numeric' : 'text', autocomplete: 'off' });
        if (f.type === 'number') inp.min = '0';
        inp.value = src[f.key] || '';
      }
      if (inp.nodeType && ro) inp.disabled = true;
      inputs[f.key] = inp;
      var lbl = f.type === 'station' ? 'Наземка (ноутбук)' : f.label;
      var lab = el('label', { text: lbl + (f.required ? ' *' : '') });
      if (f.key === 'starlink') lab.insertBefore(wifiIcon(), lab.firstChild);
      if ((f.key === 'serial' || f.key === 'starlink') && !box) box = el('div', { class: 'withcopy' }, [inp, copyBtn(function () { return inp.value; }, f.key === 'serial' ? 'Серійний №' : 'Кіт Старлінка')]);
      wraps[f.key] = el('div', { class: 'f' }, [lab, box || inp]);
      if (scan) scanHint(f, wraps[f.key], inp);
      sh.appendChild(wraps[f.key]);
    });
    // що саме прочитано з фото: вирізка наліпки, джерело, інші знайдені номери, збіг із базою
    function scanHint(f, wrap, inp) {
      var r = scan.fields[f.key];
      if (r) {
        wrap.classList.add('auto'); if (r.sure) wrap.classList.add('sure');
        if (r.img) wrap.appendChild(el('img', { class: 'snip', src: r.img, alt: 'Фрагмент фото' }));
        wrap.appendChild(el('div', { class: 'src', text: r.sure ? '✓ Зчитано зі штрихкоду / QR' : (r.note || 'Прочитано з тексту — звірте') }));
      }
      if (f.key !== 'serial') return;
      if (scan.conflict) wrap.appendChild(el('div', { class: 'src bad', text: '⚠ На іншому фото номер ' + scan.conflict + '. Перевірте, чи обидва фото з одного борта, і звірте кіт Старлінка.' }));
      if (scan.more.length) {
        var box = el('div', { class: 'chips' }, [el('span', { class: 'src', text: 'Ще знайдено:' })]);
        scan.more.filter(function (v, i, a) { return a.indexOf(v) === i && v !== clean(inp.value); }).forEach(function (v) {
          box.appendChild(el('span', { class: 'chip', text: v, on: { click: function () { inp.value = v; dup(); } } }));
        });
        wrap.appendChild(box);
      }
      var d = el('div', { class: 'src bad' }); wrap.appendChild(d);
      function dup() {
        var v = clean(inp.value).toUpperCase(), same = v && (S.data[cat] || []).filter(function (x) { return str(x.serial).toUpperCase() === v; })[0];
        d.textContent = same ? '⚠ Такий номер уже є в базі: ' + same.name + ' (' + (cat === 'drones' && isArchived(same) ? 'в архіві' : same.status) + ')' : '';
      }
      inp.addEventListener('input', dup); dup();
    }
    // у картці наземки — які борти до неї прив'язані
    if (cat === 'stations' && !isNew) {
      var ds = dronesOf(item.id);
      sh.appendChild(el('div', { class: 'f' }, [el('label', { text: 'Прив’язані борти' }),
        el('div', { class: 'linked', text: ds.length ? ds.map(function (d) { return droneName(d) + ' · ' + d.name; }).join('\n') : 'Немає. Прив’язати можна в картці борта (поле «Наземка»).' })]));
    }
    // поля, що залежать від інших (серійний Старлінка — лише якщо Старлінк є)
    function vis() { def.fields.forEach(function (f) { if (f.hideIf) wraps[f.key].classList.toggle('hidden', inputs[f.hideIf[0]].value === f.hideIf[1]); }); }
    def.fields.forEach(function (f) { if (f.hideIf) inputs[f.hideIf[0]].addEventListener('change', vis); });
    vis();

    if (scan) sh.appendChild(el('div', { class: 'btns', style: 'margin-bottom:10px' }, [el('button', { class: 'btn', text: '📷 Ще одне фото', on: { click: function () {
      var v = {}; Object.keys(inputs).forEach(function (k) { v[k] = inputs[k].value; });
      openAuto({ values: v, scan: scan });
    } } })]));
    var save = el('button', { class: 'btn pri', text: 'Зберегти' });
    var btns = el('div', { class: 'btns' });
    if (!isNew && !ro) btns.appendChild(el('button', { class: 'btn del', text: '🗑', title: 'Видалити', on: { click: doDelete } }));
    btns.appendChild(el('button', { class: 'btn', text: ro ? 'Закрити' : 'Скасувати', on: { click: function () { closeForm(); } } }));
    if (!ro) btns.appendChild(save);
    sh.appendChild(btns);
    if (ro) sh.appendChild(el('div', { class: 'meta', style: 'text-align:center;margin-top:10px', text: 'Ваша роль — Читач: лише перегляд' }));
    save.addEventListener('click', doSave);

    function busy(b) {
      S.busy = b;
      Array.prototype.forEach.call(sh.querySelectorAll('button'), function (x) { x.disabled = b; });
      save.textContent = b ? '…' : 'Зберегти';
    }
    function doSave() {
      var payload = { id: item.id || '' };
      Object.keys(inputs).forEach(function (k) { payload[k] = inputs[k].value; });
      try { validate(cat, payload); } catch (e) { return toast(e.message, true); }
      busy(true);
      S.store.save(cat, payload).then(function (saved) {
        var arr = S.data[cat], i = arr.findIndex(function (x) { return x.id === saved.id; });
        if (i >= 0) arr[i] = saved; else arr.push(saved);
        S.log = null; busy(false); closeForm(); render(); toast('Збережено');
      }).catch(function (e) { busy(false); fail(e, function () { render(); openForm(isNew ? null : item, payload, scan); toast('Перевірте дані й натисніть «Зберегти» ще раз'); }); });
    }
    function doDelete() {
      var linked = cat === 'stations' ? dronesOf(item.id) : [];
      ask('Видалити «' + (item.serial ? '№ ' + item.serial + ' · ' : '') + item.name + '»?\nКопія запису залишиться в журналі.' +
        (linked.length ? '\n\nДо неї прив’язані борти: ' + linked.map(droneName).join(', ') + '. У них з’явиться позначка «наземку видалено».' : ''), 'Видалити', true).then(function (ok) {
        if (!ok) return;
        busy(true);
        S.store.remove(cat, item.id).then(function () {
          S.data[cat] = S.data[cat].filter(function (x) { return x.id !== item.id; });
          S.log = null; busy(false); closeForm(); render(); toast('Видалено');
        }).catch(function (e) { busy(false); fail(e, load); });
      });
    }
    $('modal').classList.add('show');
  }
  function closeForm(force) {
    if (!force && S.busy) return;
    $('modal').classList.remove('show'); clear($('sheet')); // фото й введене не лишаються в пам'яті сторінки
    if (window.OblikScan) window.OblikScan.stop();
  }

  function openMenu() {
    var sh = $('sheet'); clear(sh);
    sh.appendChild(el('h3', { text: 'Меню' }));
    var stack = el('div', { class: 'stack' });
    if (S.role === 'commander') stack.appendChild(el('button', { class: 'btn pri', text: '🔑 Кабінет командира — ключ і екіпаж', on: { click: openCabinet } }));
    stack.appendChild(el('button', { class: 'btn', text: '📜 Журнал змін', on: { click: function () {
      closeForm(true); S.tab = 'log'; S.log = null; render();
    } } }));
    stack.appendChild(el('button', { class: 'btn', text: '🗄 Архів', on: { click: function () { closeForm(true); S.tab = 'archive'; render(); } } }));
    stack.appendChild(el('button', { class: 'btn', text: '⚙ Налаштування', on: { click: openSettings } }));
    stack.appendChild(el('button', { class: 'btn', text: '⟳ Перевірити оновлення', on: { click: function () { checkUpdate(true); } } }));
    stack.appendChild(el('button', { class: 'btn', text: 'Закрити', on: { click: function () { closeForm(true); } } }));
    sh.appendChild(stack);
    sh.appendChild(el('div', { class: 'meta', style: 'margin-top:12px;text-align:center', text: 'Облік ' + (S.appVersion || (WEBCFG && WEBCFG.version) || '1.5.1') }));
    $('modal').classList.add('show');
  }

  // ---- кабінет командира: ключ + екіпаж ----
  function openCabinet() {
    var sh = $('sheet'); clear(sh);
    var st = S.store;
    sh.appendChild(el('h3', { text: '🔑 Кабінет командира' }));
    sh.appendChild(el('div', { class: 'meta', text: 'База: ' + (st.title || '—') }));
    sh.appendChild(el('div', { class: 'sec', text: 'Ключ бази' }));
    var kb = el('div', { class: 'keybox', text: st.key || 'Ключа ще немає — натисніть «Створити ключ» нижче' });
    sh.appendChild(kb);
    sh.appendChild(el('div', { class: 'btns' }, [
      el('button', { class: 'btn', text: '📋 Копіювати', on: { click: function () { copyText(st.key); } } }),
      el('button', { class: 'btn', text: '📤 Надіслати', on: { click: function () { shareText(keyMessage(st.key)); } } })
    ]));
    sh.appendChild(el('p', { class: 'hint', text: 'Новий член екіпажу вкаже свою пошту й цей ключ — доступ відкриється автоматично.' }));

    sh.appendChild(el('div', { class: 'sec', text: 'Роль для нових' }));
    var dr = el('select'); [['writer', 'Редактор — додає й змінює'], ['reader', 'Читач — лише перегляд']].forEach(function (r) { dr.appendChild(el('option', { value: r[0], text: r[1] })); });
    dr.value = st.defaultRole || 'writer';
    dr.addEventListener('change', function () {
      st.setDefaultRole(dr.value).then(function () { toast('Нові учасники: ' + ROLES[dr.value]); }).catch(function (x) { fail(x); });
    });
    sh.appendChild(dr);

    sh.appendChild(el('div', { class: 'sec', text: 'Екіпаж' }));
    var list = el('div', { class: 'list', style: 'margin-top:0' }, [loader('Завантаження екіпажу…')]);
    sh.appendChild(list);
    var blk = el('div');
    sh.appendChild(blk);

    sh.appendChild(el('div', { class: 'stack', style: 'margin-top:16px' }, [
      el('button', { class: st.key ? 'btn del' : 'btn pri', style: 'flex:1', text: st.key ? '♻ Змінити ключ' : '🔑 Створити ключ', on: { click: function () {
        (st.key ? ask('Змінити ключ?\nСтарий ключ перестане працювати. Ті, хто вже в екіпажі, доступ НЕ втратять.', 'Змінити', true) : Promise.resolve(true)).then(function (ok) {
          if (!ok) return;
          kb.textContent = '…';
          st.rotateKey().then(function (k) { watchRequests(true); openCabinet(); toast('Новий ключ готовий'); st.log('Ключ', 'Екіпаж', '-', 'Ключ змінено').catch(function () {}); })
            .catch(function (x) { kb.textContent = st.key; fail(x); });
        });
      } } }),
      el('button', { class: 'btn', text: 'Назад', on: { click: openMenu } })
    ]));
    $('modal').classList.add('show');
    draw();

    function draw() {
      st.members().then(function (ms) {
        clear(list);
        ms.sort(function (a, b) { return a.role === 'owner' ? -1 : b.role === 'owner' ? 1 : 0; }).forEach(function (m) {
          var row = el('div', { class: 'row', style: 'cursor:default' }, [
            el('div', { class: 'main' }, [el('div', { class: 't', text: m.email }),
              el('div', { class: 's', text: (ROLES[m.role] || m.role) + (m.joined ? ' · з ' + m.joined : '') })])
          ]);
          if (m.role !== 'owner') {
            var sel = el('select', { style: 'width:auto;padding:6px' });
            [['writer', 'Редактор'], ['reader', 'Читач']].forEach(function (r) { sel.appendChild(el('option', { value: r[0], text: r[1] })); });
            sel.value = m.role === 'reader' ? 'reader' : 'writer';
            sel.addEventListener('change', function () {
              st.setRole(m.email, sel.value).then(function () {
                st.log('Доступ', 'Екіпаж', '-', m.email + ' → ' + ROLES[sel.value]).catch(function () {});
                toast('Змінено'); draw();
              }).catch(function (x) { fail(x); draw(); });
            });
            var rm = el('button', { class: 'btn del', text: '✕', title: 'Прибрати з екіпажу' });
            rm.addEventListener('click', function () {
              ask('Прибрати ' + m.email + ' з екіпажу?\nВін одразу втратить доступ до бази й не зможе повернутися зі старим ключем.', 'Прибрати', true).then(function (ok) {
                if (!ok) return;
                st.removeMember(m.email).then(function () {
                  st.log('Доступ', 'Екіпаж', '-', 'Прибрано ' + m.email).catch(function () {});
                  toast('Доступ прибрано'); draw();
                }).catch(function (x) { fail(x); });
              });
            });
            row.appendChild(sel); row.appendChild(rm);
          }
          list.appendChild(row);
        });
        clear(blk);
        var bl = st.blockedList();
        if (bl.length) {
          blk.appendChild(el('div', { class: 'sec', text: 'Заблоковані (не зможуть приєднатися за ключем)' }));
          bl.forEach(function (b) {
            blk.appendChild(el('div', { class: 'row', style: 'cursor:default' }, [
              el('div', { class: 'main' }, [el('div', { class: 't', text: b })]),
              el('button', { class: 'btn', style: 'flex:0 0 auto;padding:8px 10px', text: 'Розблокувати', on: { click: function () {
                st.unblock(b).then(function () { toast('Розблоковано'); draw(); }).catch(function (x) { fail(x); });
              } } })
            ]));
          });
        }
      }).catch(function (x) { clear(list); list.appendChild(el('div', { class: 'empty', text: x.message })); });
    }
  }

  function openSettings() {
    var sh = $('sheet'); clear(sh);
    var demo = S.store instanceof DemoStore;
    sh.appendChild(el('h3', { text: 'Налаштування' }));
    sh.appendChild(el('div', { class: 'meta', text: 'Акаунт: ' + (Auth.email || '—') + ' · Роль: ' + (S.role === 'commander' ? 'Командир' : ROLES[S.role] || '—') + (S.store && S.store.title ? ' · База: ' + S.store.title : '') }));
    var stack = el('div', { class: 'stack' });
    if (S.role === 'commander' && !demo) stack.appendChild(el('button', { class: 'btn', text: 'Відкрити таблицю в Google', on: { click: function () {
      Bridge.call('open', { url: 'https://docs.google.com/spreadsheets/d/' + getSheetId() + '/edit' }).catch(function () {});
    } } }));
    stack.appendChild(el('button', { class: 'btn', text: S.role === 'commander' ? 'Вийти з цієї бази' : 'Вийти з екіпажу (на цьому телефоні)', on: { click: function () {
      ask('Відключити цей телефон від бази?\nДані в базі залишаться. Повернутися можна з ключем.', 'Відключити').then(function (ok) {
        if (!ok) return;
        closeForm(true); watchRequests(false); setSheetId(''); S.role = ''; S.data = {};
        if (demo) { S.store = new DemoStore(); Auth.email = ''; }
        screenWelcome();
      });
    } } }));
    stack.appendChild(el('button', { class: 'btn del', style: 'flex:1', text: 'Вийти з акаунта', on: { click: function () {
      closeForm(true); watchRequests(false);
      if (demo) { S.store = new DemoStore(); Auth.email = ''; S.role = ''; return screenWelcome('Ви вийшли. На телефоні дані бази не зберігаються.'); }
      Auth.signOut().then(function () { S.store = null; S.data = {}; S.role = ''; screenWelcome('Ви вийшли. На телефоні дані бази не зберігаються.'); });
    } } }));
    stack.appendChild(el('button', { class: 'btn', text: 'Назад', on: { click: openMenu } }));
    sh.appendChild(stack);
    $('modal').classList.add('show');
  }

  // ---- події ----
  $('modal').addEventListener('click', function (e) { if (e.target.id === 'modal') closeForm(); });
  $('fab').addEventListener('click', openAdd);
  $('refresh').addEventListener('click', function () { load(); if (reqTimer && S.store instanceof SheetsStore) S.store.processRequests().then(function (n) { if (n) toast('До екіпажу приєднано: ' + n); }).catch(function () {}); });
  $('menu').addEventListener('click', openMenu);
  // кнопка «Назад» Android: спершу закриває вікна
  window.__back = function () {
    if ($('dlg').classList.contains('show')) { $('dlgNo').click(); return true; }
    if ($('modal').classList.contains('show')) { closeForm(); return true; }
    if (S.store && (S.tab === 'log' || S.tab === 'archive') && !$('menu').classList.contains('hidden')) { S.tab = 'drones'; render(); return true; }
    return false;
  };

  // ---- перевірка оновлень ----
  var UPDATE_JSON = 'https://tipaprogramistik.github.io/oblik/version.json';
  var UPDATE_PREFIX = 'https://github.com/TipaProgramistik/oblik/releases/';
  function checkUpdate(manual) {
    if (!window.Native) { if (manual) { closeForm(true); toast(WEBCFG ? 'Веб-версія оновлюється сама — у вас остання' : 'У демо оновлення не перевіряються'); } return; }
    if (manual) toast('Перевіряю…');
    Bridge.call('info', {}).then(function (me) {
      S.appVersion = str(me.versionName);
      return fetch(UPDATE_JSON + '?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; })
        .then(function (v) {
          if (!v || typeof v.versionCode !== 'number') { if (manual) toast('Не вдалося перевірити оновлення', true); return; }
          if (v.versionCode <= me.versionCode) { if (manual) { closeForm(true); toast('У вас остання версія ' + S.appVersion); } return; }
          var url = str(v.apk);
          if (url.indexOf(UPDATE_PREFIX) !== 0) return; // лише з власного репозиторію
          var box = $('upd'); clear(box);
          box.appendChild(el('div', { class: 't', text: 'Доступна нова версія ' + str(v.versionName).slice(0, 20) + (v.notes ? ': ' + str(v.notes).slice(0, 200) : '') }));
          box.appendChild(el('button', { class: 'btn pri', text: 'Оновити', on: { click: function () {
            Bridge.call('open', { url: url }).catch(function () {});
            toast('Завантажте файл і відкрийте його → «Оновити»');
          } } }));
          show('upd', true);
          if (manual) { closeForm(true); toast('Є нова версія ' + str(v.versionName).slice(0, 20)); }
        });
    }).catch(function () { if (manual) toast('Немає зв\'язку — спробуйте пізніше', true); });
  }

  // ---- старт ----
  window.DEMO = !window.Native && !WEBCFG;
  if (window.DEMO) { show('demo', true); S.store = new DemoStore(); start(); }
  else { start(); setTimeout(checkUpdate, 2500); } // перевірка оновлень — після того, як база вже показана

  window.__oblik = { parseSheetId: parseSheetId, parseKey: parseKey, validate: validate, colLetter: colLetter };
})();

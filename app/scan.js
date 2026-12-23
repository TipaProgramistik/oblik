/* «Авто»-введення за фото. Фото обробляється лише на цьому телефоні: у мережу не йде, у базу не пишеться, на диск не зберігається. */
(function () {
  'use strict';
  var MAX_SIDE = 2400;

  // ===================== РОЗБІР ТЕКСТУ НАЛІПКИ =====================
  function up(s) { return String(s || '').toUpperCase(); }
  function squash(s) { return up(s).replace(/\s+/g, ''); }
  function digitish(s) { return s.replace(/O/g, '0').replace(/I/g, '1'); }
  // Стандартний серійний номер БпЛА (ANSI/CTA-2063-A): 4 знаки виробника + знак довжини + сам номер; літер O та I там не буває
  var UAS = /(1581|1748)([1-9A-F])([A-Z0-9]{1,15})/;
  function uas(s) {
    var m = digitish(squash(s)).match(UAS); if (!m) return null;
    var need = parseInt(m[2], 16), body = m[3].slice(0, need);
    if (body.length < 6 && body.length < need) return null;
    return { value: m[1] + m[2] + body, full: body.length === need };
  }
  function kit(s) {
    var m = squash(s).match(/K[I1]T(?!N[O0]|NUM)([A-Z0-9]{6,14})/); if (!m) return '';
    var t = m[1], p = /^P/.test(t) ? 'P' : '', rest = t.slice(p.length), d = digitish(rest);
    if (/^\d+$/.test(d)) rest = d;
    return (rest.match(/\d/g) || []).length >= 5 ? 'KIT' + p + rest : '';
  }
  // «Гурзуф Дефенс» (Heavy Shot): зав.№ HSG.K25/09-636-01; серія HSG.K25/09-S1T3A6G1L0V0; напис на рамі HS.17312
  function hsg(s) {
    var m = squash(s).match(/H[S5][G6C][.,:]?([A-Z8])([0-9OI]{2})[\/\\|]([0-9OI]{2})[-–—.]?([A-Z0-9\-]{2,20})/); if (!m) return null;
    var head = 'HSG.' + (m[1] === '8' ? 'B' : m[1]) + digitish(m[2]) + '/' + digitish(m[3]) + '-', tail = m[4].replace(/-+$/, '');
    if (/^[S5]\dT/.test(tail)) return { series: head + tail };
    var n = digitish(tail).match(/^\d{2,6}(-\d{1,2})?/); if (!n) return null;
    return { value: head + n[0] };
  }
  function hs(s) { var m = squash(s).match(/^H[S5][.,:]?([0-9OI]{4,6})$/); return m ? 'HS.' + digitish(m[1]) : ''; }
  // «зав.№ …» — кирилицю модель читає латиницею: «3AB.N», «3as.N»
  var FACTORY = /(?:^|\s)[3Z]A[BS8]\s*[.,]?\s*N[Oº°]?\s*[.:]?\s*([A-Z0-9][A-Z0-9.\/\-]{2,29})/;
  var LABEL = /(?:SERVICE\s*TAG|SER[IL1]A[LI1\/]\s*(?:N[O0]\b|N[O0](?=[.:])|NUMBER|NUM\b|#)?|\bS\s*\/\s*N|\bSN(?=[\s:.#]|\d|[A-Z0-9]{6}))(?:\s*\(?\s*S\s*\/\s*N\s*\)?)?\s*[.:#)]*\s*/;
  var NOT_SERIAL = /FCC|\bP\s*\/\s*N|PART\s*N|\bMAC\b|IMEI|EXPRESS|PROD\s*[I1]D|\bMODEL|\bIC\s*:/;
  var TOK = /^[A-Z0-9][A-Z0-9\-]*$/;
  function serialish(t) { return TOK.test(t) && t.length >= 4 && t.length <= 30 && /\d/.test(t) && !/^\d{1,3}V$|^\d+MAH$|^IP\d\d$/.test(t); }
  // значення після «S/N:»: перший шматок; шматки, розбиті пробілом, склеюємо, якщо всі схожі на номер
  function firstValue(rest) {
    var out = '', ts = up(rest).trim().split(/\s+/);
    for (var i = 0; i < ts.length && TOK.test(ts[i]) && (/\d/.test(ts[i]) || ts[i].length === 1) && out.length < 30; i++) out += ts[i];
    return serialish(out) ? out : (serialish(ts[0] || '') ? ts[0] : '');
  }
  function isMac(t) { return /^([0-9A-F]{2}[:\-]){5}[0-9A-F]{2}$/.test(t) || /^[0-9A-F]{12}$/.test(t) && /[A-F]/.test(t); }
  function dist(a, b) { if (a.length !== b.length) return 99; var n = 0; for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; }

  var FAMILIES = [
    ['Dell', ['Latitude', 'Precision', 'Inspiron', 'Vostro', 'XPS']], ['Lenovo', ['ThinkPad', 'ThinkBook', 'IdeaPad', 'Legion', 'Yoga']],
    ['HP', ['ProBook', 'EliteBook', 'ZBook', 'Pavilion', 'Victus', 'Omen']], ['ASUS', ['TUF', 'VivoBook', 'ZenBook', 'ROG', 'ExpertBook']],
    ['Acer', ['Aspire', 'Nitro', 'TravelMate', 'Predator', 'Swift', 'Extensa']], ['Apple', ['MacBook Pro', 'MacBook Air', 'MacBook']], ['Panasonic', ['Toughbook']]
  ];
  function laptop(lines) {
    var i, m, t, all = lines.map(function (l) { return up(l.text); }).join(' \n ');
    if (/TOUGHBOOK|PANASONIC/.test(all) && (m = all.match(/\b(CF|FZ)\s*-?\s*([A-Z]?\d{1,3}[A-Z]{0,3})\b/))) {
      var src = lines.filter(function (l) { return up(l.text).indexOf(m[1]) >= 0 && up(l.text).indexOf(m[2]) >= 0; })[0];
      return { value: 'Panasonic Toughbook ' + m[1] + '-' + m[2], line: src };
    }
    for (var f = 0; f < FAMILIES.length; f++) for (var k = 0; k < FAMILIES[f][1].length; k++) for (i = 0; i < lines.length; i++) {
      var fam = FAMILIES[f][1][k]; t = lines[i].text;
      m = t.match(new RegExp('(^|[^A-Za-z]|' + FAMILIES[f][0] + ')\\s*' + fam.replace(' ', '\\s*') + '(.*)$', 'i')); if (!m || /^[a-z]/.test(m[2])) continue;
      var rest = m[2].split(/\b(?:S\s*\/\s*N|SN|TYPE|MODEL|P\s*\/\s*N)\b/i)[0].replace(/[^A-Za-z0-9 .\-()"]/g, ' ').replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([A-Z][a-z])/g, '$1 $2').replace(/(\d{3})([A-Z]\d)/g, '$1 $2').replace(/\s+/g, ' ').trim().slice(0, 40);
      return { value: (FAMILIES[f][0] + ' ' + fam + ' ' + rest).trim(), line: lines[i] };
    }
    for (i = 0; i < lines.length; i++) if ((m = up(lines[i].text).match(/\bGETAC\s*([A-Z]{1,2}\d{3}[A-Z0-9]*)?/))) return { value: ('Getac ' + (m[1] || '')).trim(), line: lines[i] };
    return null;
  }
  function drone(lines) {
    for (var i = 0; i < lines.length; i++) {
      var t = squash(lines[i].text), m, v = '';
      if ((m = t.match(/MAV[I1L]C([234])(PRO|CLASSIC|[TEM])?(?![A-Z])/))) v = 'DJI Mavic ' + m[1] + ({ PRO: ' Pro', CLASSIC: ' Classic' }[m[2]] || m[2] || '');
      else if ((m = t.match(/MAV[I1L]C([234])/))) v = 'DJI Mavic ' + m[1];
      else if (/(^|[^A-Z0-9])M3T($|[^A-Z0-9])/.test(up(lines[i].text))) v = 'DJI Mavic 3T';
      else if ((m = t.match(/MATR[I1L]CE(4|30|300|350)(TD|RTK|[TED])?(?![0-9])/))) v = m[1] === '4' ? 'DJI Matrice 4' : 'DJI Matrice ' + m[1] + (m[2] === 'T' ? 'T' : '');
      else if (/(^|[^A-Z0-9])M4[TE]D?($|[^A-Z0-9])/.test(up(lines[i].text))) v = 'DJI Matrice 4';
      else if ((m = t.match(/MAX4([TN])/))) v = 'Autel EVO Max 4' + m[1];
      else if (/HEAVYSH[O0]T|XEB[I1L]?[WU][LI1]?[O0]T/.test(t)) v = 'Хевішот (Heavy Shot)';
      else if (/NEMES[I1]S|HEME[3E]{1,2}[I1]C/.test(t)) v = 'Немезіс (Nemesis)';
      if (v) return { value: v, line: lines[i] };
    }
    return null;
  }

  // cat: 'drones' | 'stations'. Повертає {fields:{key:{value, sure, line, note}}, more:[інші номери]}
  function parse(cat, codes, lines) {
    var F = {}, more = [], hits = [], i, m;
    lines = lines.slice().sort(function (a, b) { return a.pos.y - b.pos.y; });
    function add(v, w, line, sure, note) { if (v && !hits.some(function (h) { return h.value === v; })) hits.push({ value: v, w: w, line: line, sure: !!sure, note: note || '' }); }
    codes = codes.filter(function (c) { return !/EAN|UPC/i.test(c.format); }).map(function (c) { return up(c.text).trim(); });

    // панель чи табличка «Гурзуф»: номер борта й кіт написані текстом, QR-код на ній не враховуємо
    if (cat === 'drones' && lines.some(function (l) { return hsg(l.text); })) codes = [];

    // модель
    var mod = cat === 'drones' ? drone(lines) : laptop(lines);
    if (mod) F.name = { value: mod.value, sure: false, line: mod.line };

    if (!mod && cat === 'drones') lines.forEach(function (l) {
      if (!mod && (hsg(l.text) || hs(l.text))) { mod = { value: 'Хевішот (Heavy Shot)', line: l }; F.name = { value: mod.value, sure: false, line: l, note: 'Визначено за номером HS — звірте' }; }
    });

    // кіт Старлінка
    var K = '', Kl = null, Kc = '';
    codes.forEach(function (c) { Kc = Kc || kit(c); });
    lines.forEach(function (l) { if (!K && (K = kit(l.text))) Kl = l; });
    if ((K || Kc) && cat === 'drones') F.starlink = { value: Kc || K, sure: !!Kc, line: Kl };
    var starlinkLabel = !!(K || Kc) || lines.some(function (l) { return /STARL[I1]NK|SPACEX/.test(squash(l.text)); });

    // серійний номер: стандартний номер БпЛА → підпис «S/N» → код → «№ 724»
    var uasHit = false;
    codes.forEach(function (c) { var u = uas(c); if (u && u.full) { uasHit = true; add(u.value, 100, null, true); } });
    lines.forEach(function (l) { var u = uas(l.text); if (u) { uasHit = true; add(u.value, u.full ? 90 : 60, l, false, u.full ? '' : 'Номер прочитано не повністю — допишіть'); } });
    if (cat === 'drones') {
      lines.forEach(function (l) {
        var h = hsg(l.text), g;
        if (h && h.series || hs(l.text)) return; // серію та напис HS.… на рамі не беремо
        if (h) add(h.value, 92, l, false);
        else if ((g = up(l.text).match(FACTORY)) && /\d/.test(g[1])) add(g[1].replace(/[.\-\/]+$/, ''), 85, l, false);
      });
    }
    lines.forEach(function (l, n) {
      var t = up(l.text), g = t.match(LABEL); if (!g) return;
      var before = t.slice(0, g.index); if (NOT_SERIAL.test(before + ' ' + g[0])) return;
      var rest = t.slice(g.index + g[0].length), v = firstValue(rest), from = l;
      if (!v && !rest.replace(/[^A-Z0-9]/g, '')) {
        // підпис окремо, номер праворуч або рядком нижче
        var near = lines.filter(function (o) { return o !== l && serialish(squash(o.text)) && !NOT_SERIAL.test(up(o.text)) && Math.abs(o.pos.y - l.pos.y) < l.pos.h * 2.6 && o.pos.y > l.pos.y - l.pos.h; })
          .sort(function (a, b) { return Math.hypot(a.pos.x - l.pos.x, (a.pos.y - l.pos.y) * 2) - Math.hypot(b.pos.x - l.pos.x, (b.pos.y - l.pos.y) * 2); })[0];
        if (near) { v = squash(near.text); from = near; }
      }
      if (v && !kit(v) && !uas(v)) add(v, 80, from, false);
      var alone = up(rest).trim().split(/\s+/)[0]; if (v && alone !== v && serialish(alone) && !uas(v)) add(alone, 20, from, false);
    });
    codes.forEach(function (c) {
      if (kit(c) || uas(c) || isMac(c) || /^HTTPS?:/.test(c)) return;
      if ((m = c.match(LABEL)) && firstValue(c.slice(m.index + m[0].length))) return add(firstValue(c.slice(m.index + m[0].length)), 95, null, true);
      if (!serialish(c) || c.length < 5 || /^\d{15}$/.test(c)) return;
      var ok = false;
      hits.forEach(function (h) {
        if (h.w !== 80) return;
        if (c === h.value || (h.value.length >= 6 && c.slice(-h.value.length) === h.value)) { h.sure = true; h.w = 97; ok = true; }
        else if (dist(c, h.value) <= 2 && c.length >= 6) { h.value = c; h.sure = true; h.w = 97; ok = true; }   // код точніший за літери
      });
      if (!ok) add(c, 40, null, false);
    });
    if (cat === 'drones') lines.forEach(function (l) {
      var t = up(l.text).trim();
      if ((m = t.match(/^(?:N[O0]?|#)\s*[.:°]*\s*([A-Z0-9][A-Z0-9\-]{0,11})$/)) && /\d/.test(m[1])) add(m[1], 50, l, false);
      else if (mod && /^\d{2,6}$/.test(t)) add(t, 30, l, false);
    });
    // наліпка Старлінка має власний серійний — це не номер борта
    if (cat === 'drones' && starlinkLabel && !uasHit && !mod) hits.forEach(function (h) { h.w = 0; });
    // біла панель: рядок над китом — номер борта (будь-який формат), якщо надійнішого немає
    if (cat === 'drones' && Kl && !hits.some(function (h) { return h.w > 0; })) {
      var above = lines.filter(function (l) { return l.pos.y < Kl.pos.y && Kl.pos.y - l.pos.y < Kl.pos.h * 5 && !NOT_SERIAL.test(up(l.text)) && !/IP\d\d|HZ/.test(up(l.text)); }).pop(), t2 = above && squash(above.text);
      if (t2 && /^[A-Z0-9][A-Z0-9.\/\-]{3,29}$/.test(t2) && (t2.match(/\d/g) || []).length >= 3) { hits = hits.filter(function (h) { return h.value !== t2; }); add(t2, 55, above, false, 'Рядок над китом Старлінка — звірте'); }
    }
    hits.sort(function (a, b) { return b.w - a.w; });
    // самотнє число беремо, лише коли іншого номера немає
    if (hits.length && hits[0].w > 30) hits = hits.filter(function (h) { return h.w !== 30; });
    if (hits.length && hits[0].w > 0) { F.serial = hits[0]; F.serial.weak = hits[0].w < 60; more = hits.slice(1); } else more = hits;
    return { fields: F, more: more.map(function (h) { return h.value; }).slice(0, 4) };
  }

  // ===================== ФОТО =====================
  function toCanvas(url) {
    return new Promise(function (res, rej) {
      var im = new Image();
      im.onload = function () {
        var W = im.naturalWidth, H = im.naturalHeight, k = Math.min(1, MAX_SIDE / Math.max(W, H));
        if (!W) return rej(new Error('Не вдалося відкрити фото'));
        var c = document.createElement('canvas'); c.width = Math.round(W * k); c.height = Math.round(H * k);
        var x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, c.width, c.height);
        im.src = ''; res(c);
      };
      im.onerror = function () { rej(new Error('Цей формат фото не підтримується')); };
      im.src = url;
    });
  }
  function fileUrl(f) {
    return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(r.result); }; r.onerror = function () { rej(new Error('Не вдалося прочитати фото')); }; r.readAsDataURL(f); });
  }
  // вирізка рядка з фото — показуємо поруч із полем, щоб людина звірила
  function snippet(cv, b) {
    var h = 44, k = h / (b.h * 1.25), w = Math.min(900, Math.round(b.w * k)), c = document.createElement('canvas'); c.width = w; c.height = h;
    var x = c.getContext('2d'); x.translate(w / 2, h / 2); x.scale(k, k); x.rotate(-b.a); x.drawImage(cv, -b.cx, -b.cy);
    return c.toDataURL('image/jpeg', 0.85);
  }

  // ===================== РОЗПІЗНАВАННЯ =====================
  var worker = null, seq = 0, waits = {}, gen = 0;
  function getWorker() {
    if (worker) return worker;
    worker = new Worker('scan/worker.js');
    worker.onmessage = function (e) {
      var d = e.data;
      if (d.progress !== undefined) { if (waits.cb) waits.cb(d.progress); return; }
      var w = waits[d.id]; if (!w) return; delete waits[d.id];
      if (d.ok) w.res(d); else w.rej(new Error(d.error || 'Помилка розпізнавання'));
    };
    worker.onerror = function () { stop(new Error('Модуль розпізнавання не запустився. Перевірте інтернет (iPhone) або оновіть «Android System WebView».')); };
    return worker;
  }
  function post(msg, tr) { return new Promise(function (res, rej) { msg.id = ++seq; waits[msg.id] = { res: res, rej: rej }; getWorker().postMessage(msg, tr || []); }); }
  function cancelled() { return Object.assign(new Error('Скасовано'), { code: 'cancel' }); }
  function stop(err) {
    gen++;
    if (worker) { worker.terminate(); worker = null; }
    var w = waits; waits = {};
    Object.keys(w).forEach(function (k) { if (w[k] && w[k].rej) w[k].rej(err || cancelled()); });
  }
  // url — data:-адреса фото в пам'яті
  function run(cat, url, onStep) {
    var cv, my = gen;
    function live() { if (my !== gen) throw cancelled(); }
    return toCanvas(url).then(function (c) {
      cv = c; live(); onStep('load'); waits.cb = null;
      return post({ cmd: 'init' });
    }).then(function () {
      live(); onStep('read', 0); waits.cb = function (p) { onStep('read', p); };
      var d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height);
      return post({ cmd: 'scan', image: d }, [d.data.buffer]);
    }).then(function (r) {
      var out = parse(cat, r.codes, r.lines);
      Object.keys(out.fields).forEach(function (k) { var f = out.fields[k]; if (f.line) f.img = snippet(cv, f.line.box); delete f.line; });
      out.text = r.lines.length; cv.width = cv.height = 0; waits.cb = null;
      return out;
    }).catch(function (e) { if (cv) cv.width = cv.height = 0; throw e; });
  }

  window.OblikScan = { parse: parse, run: run, stop: stop, fileUrl: fileUrl, warm: function () { return post({ cmd: 'init' }); } };
})();

/* Розпізнавання фото просто на телефоні: штрихкоди/QR (ZXing) + текст (PaddleOCR через ONNX Runtime).
   Фото приходить у пам'яті, нікуди не надсилається й ніде не зберігається. */
'use strict';
importScripts('ort.js', 'zxing.js');

// символи, які знає модель (en_PP-OCRv4): 0 — «порожньо», далі словник; два останні — пробіли
var CHARS = '0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~!"#$%&\'()*+,-./  ';
var DET_SIDE = 1280, REC_H = 48, MAX_LINES = 60;
var det = null, rec = null, ready = null;

function bin(name) {
  return fetch(name).then(function (r) { if (!r.ok) throw new Error('Не завантажився модуль розпізнавання'); return r.arrayBuffer(); });
}
// великі файли лежать частинами: name.0.bin, name.1.bin… (size — повний розмір, щоб помітити недовантажене)
function parts(name, n, size) {
  var a = []; for (var i = 0; i < n; i++) a.push(bin(name + '.' + i + '.bin'));
  return Promise.all(a).then(function (bs) {
    var out = new Uint8Array(size), p = 0;
    bs.forEach(function (b) { if (p + b.byteLength > size) throw new Error('Модуль розпізнавання пошкоджено'); out.set(new Uint8Array(b), p); p += b.byteLength; });
    if (p !== size) throw new Error('Модуль розпізнавання завантажився не повністю');
    return out.buffer;
  });
}
function init() {
  if (ready) return ready;
  ready = Promise.all([parts('ort-wasm-simd.wasm', 4, 10551547), bin('zxing_reader.wasm'), bin('det.onnx'), parts('rec.onnx', 3, 7666529)]).then(function (b) {
    ort.env.wasm.numThreads = 1; ort.env.wasm.proxy = false; 
    ort.env.wasm.wasmPaths = { 'ort-wasm-simd.wasm': URL.createObjectURL(new Blob([b[0]], { type: 'application/wasm' })) };
    ZXingWASM.prepareZXingModule({ overrides: { wasmBinary: b[1] } });
    var o = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    return ort.InferenceSession.create(new Uint8Array(b[2]), o).then(function (s) {
      det = s; return ort.InferenceSession.create(new Uint8Array(b[3]), o);
    }).then(function (s) { rec = s; return ZXingWASM.prepareZXingModule({ fireImmediately: true, overrides: { wasmBinary: b[1] } }); });
  }).then(function () {
    // усе завантажено — далі мережа цьому потоку не потрібна, тому вимикаємо її зовсім
    ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebTransport', 'EventSource', 'importScripts', 'indexedDB', 'caches'].forEach(function (k) {
      try { Object.defineProperty(self, k, { value: undefined, configurable: false, writable: false }); } catch (e) { try { self[k] = undefined; } catch (e2) {} }
    });
  });
  ready.catch(function () { ready = null; });
  return ready;
}

// ---------- пошук рядків тексту ----------
function detect(img) {
  var k = Math.min(1, DET_SIDE / Math.max(img.width, img.height));
  var w = Math.max(32, Math.round(img.width * k / 32) * 32), h = Math.max(32, Math.round(img.height * k / 32) * 32);
  var t = new Float32Array(3 * w * h), n = w * h, sx = img.width / w, sy = img.height / h;
  var M = [0.406, 0.456, 0.485], D = [0.225, 0.224, 0.229];
  // усереднення по площі (щоб дрібний текст не «сипався» при зменшенні)
  for (var y = 0; y < h; y++) {
    var y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.min(img.height, Math.floor((y + 1) * sy)));
    for (var x = 0; x < w; x++) {
      var x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.min(img.width, Math.floor((x + 1) * sx)));
      var r = 0, g = 0, b = 0, c = 0;
      for (var yy = y0; yy < y1; yy++) for (var xx = x0; xx < x1; xx++) { var p = (yy * img.width + xx) * 4; r += img.data[p]; g += img.data[p + 1]; b += img.data[p + 2]; c++; }
      var i = y * w + x; c *= 255;
      t[i] = (b / c - M[0]) / D[0]; t[n + i] = (g / c - M[1]) / D[1]; t[2 * n + i] = (r / c - M[2]) / D[2];
    }
  }
  var feeds = {}; feeds[det.inputNames[0]] = new ort.Tensor('float32', t, [1, 3, h, w]);
  return det.run(feeds).then(function (o) { return boxes(o[det.outputNames[0]].data, w, h, sx, sy); });
}
function boxes(prob, w, h, sx, sy) {
  var seen = new Uint8Array(w * h), out = [], stack = [];
  for (var s = 0; s < w * h; s++) {
    if (seen[s] || prob[s] < 0.3) continue;
    var sum = 0, cnt = 0, edge = []; stack.push(s); seen[s] = 1;
    while (stack.length) {
      var p = stack.pop(), x = p % w, y = (p / w) | 0; sum += prob[p]; cnt++;
      var border = false;
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
        var nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) { border = true; continue; }
        var q = ny * w + nx;
        if (prob[q] < 0.3) { border = true; continue; }
        if (!seen[q]) { seen[q] = 1; stack.push(q); }
      }
      if (border) edge.push([x * sx, y * sy]);
    }
    if (cnt < 12 || sum / cnt < 0.5) continue;
    var r = minRect(hull(edge)); if (!r) continue;
    var d = r.w * r.h * 1.7 / (2 * (r.w + r.h)); // «розтиснути» рамку до країв літер
    r.w += 2 * d; r.h += 2 * d;
    if (Math.min(r.w, r.h) >= 6) out.push(r);
  }
  return out;
}
function hull(pts) {
  pts.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
  function cr(o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }
  function half(ps) { var H = []; ps.forEach(function (p) { while (H.length > 1 && cr(H[H.length - 2], H[H.length - 1], p) <= 0) H.pop(); H.push(p); }); H.pop(); return H; }
  return half(pts).concat(half(pts.slice().reverse()));
}
function minRect(H) {
  if (H.length < 3) return null;
  var best = null;
  for (var i = 0; i < H.length; i++) {
    var a = H[i], b = H[(i + 1) % H.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (!L) continue;
    var ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L, u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    H.forEach(function (p) { var u = p[0] * ux + p[1] * uy, v = -p[0] * uy + p[1] * ux; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; });
    var A = (u1 - u0) * (v1 - v0);
    if (!best || A < best.A) best = { A: A, ux: ux, uy: uy, u: (u0 + u1) / 2, v: (v0 + v1) / 2, w: u1 - u0, h: v1 - v0 };
  }
  if (!best) return null;
  var r = { cx: best.u * best.ux - best.v * best.uy, cy: best.u * best.uy + best.v * best.ux, w: best.w, h: best.h, a: Math.atan2(best.uy, best.ux) };
  if (r.h > r.w) { var t = r.w; r.w = r.h; r.h = t; r.a += Math.PI / 2; } // рядок — уздовж довшого боку
  while (r.a > Math.PI / 2) r.a -= Math.PI; while (r.a <= -Math.PI / 2) r.a += Math.PI;
  return r;
}

// ---------- читання рядка ----------
function crop(img, r, flip) {
  var h = REC_H, w = Math.max(24, Math.min(1600, Math.round(r.w / r.h * h))), t = new Float32Array(3 * w * h), n = w * h;
  var a = r.a + (flip ? Math.PI : 0), c = Math.cos(a), s = Math.sin(a), k = r.h / h, kx = r.w / w;
  var ss = Math.max(1, Math.min(4, Math.round(k))), W = img.width, H = img.height, D = img.data;
  for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
    var R = 0, G = 0, B = 0;
    for (var j = 0; j < ss; j++) for (var i = 0; i < ss; i++) {
      var u = (x + (i + 0.5) / ss - w / 2) * kx, v = (y + (j + 0.5) / ss - h / 2) * k;
      var px = Math.max(0, Math.min(W - 1.001, r.cx + u * c - v * s)), py = Math.max(0, Math.min(H - 1.001, r.cy + u * s + v * c));
      var x0 = px | 0, y0 = py | 0, fx = px - x0, fy = py - y0, x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1);
      var p = (y0 * W + x0) * 4, q = (y0 * W + x1) * 4, m = (y1 * W + x0) * 4, o = (y1 * W + x1) * 4;
      var a0 = (1 - fx) * (1 - fy), a1 = fx * (1 - fy), a2 = (1 - fx) * fy, a3 = fx * fy;
      R += D[p] * a0 + D[q] * a1 + D[m] * a2 + D[o] * a3; G += D[p + 1] * a0 + D[q + 1] * a1 + D[m + 1] * a2 + D[o + 1] * a3; B += D[p + 2] * a0 + D[q + 2] * a1 + D[m + 2] * a2 + D[o + 2] * a3;
    }
    var z = y * w + x, f = 127.5 * ss * ss; t[z] = B / f - 1; t[n + z] = G / f - 1; t[2 * n + z] = R / f - 1;
  }
  return new ort.Tensor('float32', t, [1, 3, h, w]);
}
function read(img, r, flip) {
  var feeds = {}; feeds[rec.inputNames[0]] = crop(img, r, flip);
  return rec.run(feeds).then(function (o) {
    var T = o[rec.outputNames[0]], N = T.dims[2], L = T.dims[1], d = T.data, last = 0, text = '', sum = 0, low = 1, c = 0, sp = 0;
    for (var i = 0; i < L; i++) {
      var b = 0, v = -1; for (var j = 0; j < N; j++) if (d[i * N + j] > v) { v = d[i * N + j]; b = j; }
      if (d[i * N + N - 1] > sp) sp = d[i * N + N - 1];
      if (b && b !== last) {
        var ch = CHARS[b - 1] || '';
        if (ch !== ' ') { if (sp > 0.3) text += ' '; sum += v; if (v < low) low = v; c++; } // «майже пробіл» теж вважаємо пробілом
        text += ch; sp = 0;
      }
      last = b;
    }
    return { text: text.replace(/ +/g, ' ').trim(), conf: c ? sum / c : 0, low: c ? low : 0, box: r, flip: !!flip };
  });
}
function lines(img, bs) {
  bs.sort(function (a, b) { return b.w * b.h - a.w * a.h; }); bs = bs.slice(0, MAX_LINES);
  var out = [], p = Promise.resolve();
  bs.forEach(function (b, i) {
    p = p.then(function () { return read(img, b, false); }).then(function (r) {
      if (r.conf > 0.85) return r;
      return read(img, b, true).then(function (f) { return f.conf > r.conf + 0.05 ? f : r; }); // догори дриґом
    }).then(function (r) { if (r.text && r.conf > 0.5) out.push(r); postMessage({ progress: (i + 1) / bs.length }); });
  });
  return p.then(function () { return out; });
}
function codes(img) {
  return ZXingWASM.readBarcodes(img, { tryHarder: true, tryRotate: true, tryInvert: true, tryDownscale: true, maxNumberOfSymbols: 12 }).then(function (rs) {
    return rs.filter(function (r) { return r.isValid && r.text; }).map(function (r) {
      return { text: String(r.text).slice(0, 300), format: String(r.format) };
    });
  }, function () { return []; });
}

// нахил тексту: середній за довгими рядками
function angle(bs) {
  var l = bs.filter(function (b) { return b.w > b.h * 2.5; }).sort(function (x, y) { return x.a - y.a; }), T = 0, c = 0;
  l.forEach(function (b) { T += b.w; });
  for (var i = 0; i < l.length; i++) { c += l[i].w; if (c >= T / 2) return l[i].a; }
  return 0;
}
// межі тексту в осях, повернутих на кут a
function frame(img, bs, a) {
  var c = Math.cos(a), s = Math.sin(a), u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  bs.forEach(function (b) { var u = b.cx * c + b.cy * s, v = -b.cx * s + b.cy * c; u0 = Math.min(u0, u - b.w / 2); u1 = Math.max(u1, u + b.w / 2); v0 = Math.min(v0, v - b.h / 2); v1 = Math.max(v1, v + b.h / 2); });
  var pu = (u1 - u0) * 0.35 + 60, pv = (v1 - v0) * 0.5 + 60; u0 -= pu; u1 += pu; v0 -= pv; v1 += pv;
  return { c: c, s: s, a: a, u0: u0, v0: v0, W: u1 - u0, H: v1 - v0, k: Math.min(2, 2000 / Math.max(u1 - u0, v1 - v0)) };
}
// вирівняна й збільшена ділянка з наліпкою
function straighten(img, f) {
  var w = Math.round(f.W * f.k), h = Math.round(f.H * f.k), o = new ImageData(w, h), D = img.data, W = img.width, H = img.height;
  for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
    var u = f.u0 + x / f.k, v = f.v0 + y / f.k, px = u * f.c - v * f.s, py = u * f.s + v * f.c, i = (y * w + x) * 4;
    if (px >= 0 && py >= 0 && px < W - 1 && py < H - 1) {
      var xi = px | 0, yi = py | 0, fx = px - xi, fy = py - yi, p = (yi * W + xi) * 4, q = p + W * 4;
      for (var z = 0; z < 3; z++) o.data[i + z] = (D[p + z] * (1 - fx) + D[p + 4 + z] * fx) * (1 - fy) + (D[q + z] * (1 - fx) + D[q + 4 + z] * fx) * fy;
    } else o.data[i] = o.data[i + 1] = o.data[i + 2] = 128;
    o.data[i + 3] = 255;
  }
  return o;
}
function scan(img) {
  var found;
  return codes(img).then(function (c) { found = c; return detect(img); }).then(function (bs) {
    if (!bs.length) return { codes: found, lines: [] };
    var a = angle(bs), f = frame(img, bs, a), small = Math.max(f.W, f.H) < Math.max(img.width, img.height) * 0.75;
    if (Math.abs(a) < 0.12 && !small) return (found.length || Math.abs(a) < 0.03 ? Promise.resolve(found) : codes(straighten(img, f))).then(function (c) { return lines(img, bs).then(function (l) { return done(c, l, null); }); });
    var up = straighten(img, f);
    return (found.length ? Promise.resolve(found) : codes(up)).then(function (c) {
      return detect(up).then(function (b2) { return b2.length ? lines(up, b2).then(function (l) { return done(c, l, f); }) : lines(img, bs).then(function (l) { return done(c, l, null); }); });
    });
  });
}
// pos — місце рядка на «правильно» поверненій наліпці; box — місце на вихідному фото (для вирізки)
function done(c, l, f) {
  var turned = l.filter(function (x) { return x.flip; }).length > l.length / 2 ? -1 : 1;
  l.forEach(function (x) {
    var b = x.box; x.pos = { x: b.cx * turned, y: b.cy * turned, h: b.h };
    if (f) { var u = f.u0 + b.cx / f.k, v = f.v0 + b.cy / f.k; x.box = b = { cx: u * f.c - v * f.s, cy: u * f.s + v * f.c, w: b.w / f.k, h: b.h / f.k, a: b.a + f.a }; }
    if (x.flip) x.box = { cx: b.cx, cy: b.cy, w: b.w, h: b.h, a: b.a + Math.PI };
  });
  return { codes: c, lines: l };
}

onmessage = function (e) {
  var m = e.data;
  init().then(function () {
    if (m.cmd === 'init') return postMessage({ id: m.id, ok: true });
    return scan(m.image).then(function (r) { m.image = null; postMessage({ id: m.id, ok: true, codes: r.codes, lines: r.lines }); });
  }).catch(function (x) { postMessage({ id: m.id, ok: false, error: String(x && x.message || x) }); });
};

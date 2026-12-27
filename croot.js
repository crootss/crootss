/*!
 * croot.js — state machine & camera controller untuk crootss
 * https://github.com/crootss/crootss
 * ES module tanpa dependency. Butuh crootss.css.
 *
 *   <script type="module" src=".../croot.min.js"></script>         (auto-init)
 *   import { croot } from '.../croot.min.js';                        (manual)
 */

var NODE = '.croot-node';
var PROPS = ['x', 'y', 'z', 'rx', 'ry', 'rz', 'scale'];
var REPLACED = /^(IMG|VIDEO|CANVAS|IFRAME|EMBED|OBJECT|INPUT|SELECT|TEXTAREA|BUTTON)$/;
var INTERACTIVE = 'a, button, input, select, textarea, label, summary, [contenteditable], [tabindex]:not(.croot-node)';

/* ---------- util ---------- */

// "2.10" → [2, 10]; dibandingkan per segmen sehingga 2 < 2.1 < 2.2 < 2.10 < 3
export function parseStep(value) {
  return String(value).trim().split('.').map(Number);
}
export function compareStep(a, b) {
  var n = Math.max(a.length, b.length);
  for (var i = 0; i < n; i++) {
    var x = i < a.length ? a[i] : -Infinity;
    var y = i < b.length ? b[i] : -Infinity;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

function num(value, fallback) {
  var v = parseFloat(value);
  return isFinite(v) ? v : fallback;
}

function cssDuration(value) {
  var v = parseFloat(value) || 0;
  return /ms\s*$/.test(value) ? v : v * 1000;
}

// Fragmen (data-croot-fragment) → kelompok yang muncul bersama, terurut.
// Tanpa nomor: satu klik per elemen, melanjutkan nomor sebelumnya. Nomor sama
// = muncul bersamaan.
export function groupFragments(values) {
  var n = 0, groups = {};
  values.forEach(function (raw, i) {
    var v = parseFloat(raw);
    n = isFinite(v) ? v : Math.floor(n) + 1;
    (groups[n] = groups[n] || []).push(i);
  });
  return Object.keys(groups).map(Number).sort(function (a, b) { return a - b; }).map(function (k) { return groups[k]; });
}

/* ---------- tata letak 3D otomatis (data-croot-layout) ---------- */

// (i, n, w, h, aspect) → posisi node ke-i dari n; w, h = ukuran node terbesar.
export var LAYOUTS = {
  // Cincin: slide menghadap ke luar, dunia berputar saat berpindah.
  ring: function (i, n, w) {
    var sides = Math.max(n, 3), a = i * 360 / sides, t = a * Math.PI / 180;
    var radius = w * 0.56 / Math.tan(Math.PI / sides);
    return { x: Math.sin(t) * radius, z: Math.cos(t) * radius, ry: a };
  },
  // Heliks: cincin yang turun seperti tangga putar.
  helix: function (i, n, w, h) {
    var a = i * 60, t = a * Math.PI / 180;
    return { x: Math.sin(t) * w, y: i * h * 0.45, z: Math.cos(t) * w, ry: a };
  },
  // Terowongan: kamera terbang maju menembus slide.
  tunnel: function (i, n, w, h) {
    return { x: Math.sin(i * 1.3) * w * 0.5, y: Math.cos(i * 1.3) * h * 0.3, z: -i * w * 2.2 };
  },
  // Tangga: naik ke kanan sambil menjauh.
  stairs: function (i, n, w, h) {
    return { x: i * w * 0.95, y: -i * h * 0.55, z: -i * w * 0.7 };
  },
  // Dinding datar; juga bentuk overview untuk semua tata letak di atas.
  grid: function (i, n, w, h, aspect) {
    var cols = Math.min(n, Math.max(1, Math.round(Math.sqrt(n * aspect * h / w))));
    var rows = Math.ceil(n / cols);
    return { x: (i % cols - (cols - 1) / 2) * w * 1.12, y: (Math.floor(i / cols) - (rows - 1) / 2) * h * 1.16 };
  }
};

/* ---------- controller ---------- */

export function croot(root, options) {
  if (typeof root === 'string') root = document.querySelector(root);
  root = root || document.querySelector('[data-croot]');
  if (!root) throw new Error('croot: root element tidak ditemukan');
  if (root.croot) return root.croot;

  options = Object.assign({ fit: 0.9, pullback: 1, hash: true, keyboard: true, touch: true, overview: null, debug: false, presenter: true, layout: null, tilt: 0, explore: false, tools: true }, options);
  if (root.dataset.crootFit) options.fit = num(root.dataset.crootFit, options.fit);
  if (root.dataset.crootPullback) options.pullback = num(root.dataset.crootPullback, options.pullback);
  if (root.dataset.crootOverview) options.overview = root.dataset.crootOverview;
  if (root.hasAttribute('data-croot-debug')) options.debug = true;

  if (root.dataset.crootLayout) options.layout = root.dataset.crootLayout;
  if (root.hasAttribute('data-croot-tilt')) options.tilt = num(root.dataset.crootTilt, 5);
  if (root.hasAttribute('data-croot-explore')) options.explore = true;

  var stage = root.querySelector('.croot-stage');
  if (!stage) throw new Error('croot: .croot-stage tidak ditemukan');

  var all = Array.prototype.slice.call(stage.querySelectorAll(NODE));
  // Node "big picture" (opsional): overview membingkai node ini, bukan sekadar
  // semua node, sehingga Esc selalu kembali ke gambaran besar presentasi.
  var big = typeof options.overview === 'string' ? stage.querySelector(options.overview) : options.overview;
  if (big && !(stage.contains(big) && big.matches(NODE))) big = null;
  var steps = [];        // node dalam urutan linier
  var current = null;    // node aktif
  var index = -1;        // index linier terakhir (tetap saat node bebas diklik)
  var inOverview = false;
  var pullAnim = null;
  var moveTimer = null;
  var camera = null;              // kamera langkah aktif
  var frame = null;               // kerangka dunia saat kamera diam (lihat settle)
  var free = new DOMMatrix();     // geseran penonton di atasnya (explore)

  // Baca atribut data-croot-* (fallback: custom property --croot-*) → simpan
  // sebagai custom property, supaya CSS jadi satu-satunya sumber transform.
  all.forEach(function (el, i) {
    var cs = getComputedStyle(el);
    PROPS.forEach(function (p) {
      var key = 'croot' + p.charAt(0).toUpperCase() + p.slice(1);
      var raw = el.dataset[key];
      if (raw == null || raw === '') raw = cs.getPropertyValue('--croot-' + p);
      var v = num(raw, p === 'scale' ? 1 : 0);
      el.style.setProperty('--croot-' + p, v);
      el['_croot_' + p] = v;
    });
    if (!el.id) el.id = 'croot-' + (i + 1);
    if (el.dataset.crootStep != null) {
      el._crootStep = parseStep(el.dataset.crootStep);
      el._crootOrder = i;
      steps.push(el);
    }
  });
  steps.sort(function (a, b) {
    return compareStep(a._crootStep, b._crootStep) || a._crootOrder - b._crootOrder;
  });
  if (!steps.length) steps = all.slice();

  /* ---------- tata letak otomatis ---------- */

  // Yang diatur: node teratas (bukan anak) yang tidak punya posisi sendiri.
  var arranged = steps.concat(all).filter(function (el, i, list) {
    return list.indexOf(el) === i && !el.parentElement.closest(NODE) &&
      !['x', 'y', 'z', 'rx', 'ry', 'rz'].some(function (p) {
        return el['_croot_' + p] || el.dataset['croot' + p.charAt(0).toUpperCase() + p.slice(1)];
      });
  });
  function arrange(name) {
    var fn = LAYOUTS[name];
    if (!fn || !arranged.length) return false;
    var w = 0, h = 0;
    arranged.forEach(function (el) {
      w = Math.max(w, el.offsetWidth * el._croot_scale);
      h = Math.max(h, el.offsetHeight * el._croot_scale);
      el.classList.add('croot-arranged');
    });
    arranged.forEach(function (el, i) {
      var pos = fn(i, arranged.length, w, h, root.clientWidth / root.clientHeight);
      ['x', 'y', 'z', 'rx', 'ry', 'rz'].forEach(function (p) {
        el['_croot_' + p] = pos[p] || 0;
        el.style.setProperty('--croot-' + p, el['_croot_' + p]);
      });
    });
    return true;
  }
  // Overview tanpa big picture: tata letak 3D membuka jadi dinding datar,
  // karena dari luar sebagian slide membelakangi kamera.
  function place() {
    if (options.layout) arrange(inOverview && !big ? 'grid' : options.layout);
  }
  function layout(name) {
    if (!LAYOUTS[name] || !arranged.length) return false;
    options.layout = name;
    unsettle();
    place();
    setCamera(inOverview ? overviewCamera() : nodeCamera(current));
    markFront(all, current);
    return true;
  }
  // Node yang sudah dilewati kamera (berada di antara kamera dan node aktif)
  // disembunyikan supaya tidak menutupi slide. Hanya untuk tata letak otomatis.
  function markFront(nodes, active) {
    var cam = options.layout && !inOverview && active ? worldMatrix(active).inverse() : null;
    nodes.forEach(function (node, i) {
      var el = all[i];
      var front = cam && arranged.indexOf(el) >= 0 && !el.contains(active) &&
        cam.transformPoint(worldMatrix(el).transformPoint(new DOMPoint(0, 0, 0))).z > 10;
      node.classList.toggle('croot-front', !!front);
    });
  }

  // Matriks dunia node = matriks dunia induk × transform lokal node.
  // Sama persis dengan transform di crootss.css (tanpa translate(-50%,-50%),
  // sehingga yang dihitung adalah frame di pusat node).
  // flat: versi 2D untuk cetak (tanpa z, rx, ry), setara transform cetak di CSS.
  function localMatrix(el, flat) {
    if (flat) {
      return new DOMMatrix().translateSelf(el._croot_x, el._croot_y)
        .rotateSelf(0, 0, el._croot_rz).scaleSelf(el._croot_scale, el._croot_scale);
    }
    return new DOMMatrix()
      .translateSelf(el._croot_x, el._croot_y, el._croot_z)
      .rotateSelf(el._croot_rx, 0, 0)
      .rotateSelf(0, el._croot_ry, 0)
      .rotateSelf(0, 0, el._croot_rz)
      .scaleSelf(el._croot_scale, el._croot_scale, el._croot_scale);
  }
  function worldMatrix(el, flat) {
    var m = localMatrix(el, flat);
    for (var p = el.parentElement.closest(NODE); p && stage.contains(p); p = p.parentElement.closest(NODE)) {
      m = localMatrix(p, flat).multiply(m);
    }
    return m;
  }

  // Chromium tidak mengenai apa pun (klik, hover) di dalam stage bila bidang
  // stage sendiri tidak terlihat dari mata: node aktif jauh di sumbu z, atau
  // menghadap ke samping/belakang. Karena itu, setelah kamera diam kerangka
  // dunia dipindah ke node aktif (--croot-world, dibaca transform node) dan
  // dikembalikan sebelum kamera bergerak lagi, supaya lintasannya tidak berubah.
  function setFrame(m) {
    frame = m;
    root.classList.add('croot-instant');
    if (m) stage.style.setProperty('--croot-world', m.inverse().toString());
    else stage.style.removeProperty('--croot-world');
    applyCamera();
    void stage.offsetWidth;
    root.classList.remove('croot-instant');
  }
  function settle() {
    if (!camera || !current || inOverview) return;
    var turned = Math.abs(camera.m13) + Math.abs(camera.m23) > 1e-6 || camera.m33 < 0;
    if (turned || camera.m43 > parseFloat(getComputedStyle(root).perspective) * 0.8) setFrame(worldMatrix(current));
  }
  function unsettle() {
    if (frame) setFrame(null);
  }
  function applyCamera() {
    var m = free.multiply(camera);
    stage.style.transform = (frame ? m.multiply(frame) : m).toString();
  }

  function setCamera(matrix, instant) {
    unsettle();
    camera = matrix;
    free = new DOMMatrix();
    root.classList.remove('croot-free');
    root.classList.toggle('croot-instant', !!instant);
    if (!instant) {
      root.classList.add('croot-moving');
      clearTimeout(moveTimer);
      moveTimer = setTimeout(function () {
        root.classList.remove('croot-moving');
        settle();
      }, cssDuration(getComputedStyle(stage).transitionDuration) + 50);
    }
    applyCamera();
    if (instant) {
      clearTimeout(moveTimer);
      root.classList.remove('croot-moving');
      void stage.offsetWidth; // flush supaya transisi berikutnya normal
      root.classList.remove('croot-instant');
      settle();
    }
  }

  // Kamera "mundur" sejenak di tengah perjalanan, seperti Prezi: makin jauh
  // jarak di layar, makin jauh mundurnya. Dipasang di properti `scale` (bukan
  // `transform`) supaya tidak mengganggu interpolasi matriks kamera; `scale`
  // stage berporos di pusat layar, jadi efeknya sama dengan kamera menjauh.
  function pullback(el) {
    if (pullAnim) pullAnim.cancel();
    pullAnim = null;
    var duration = cssDuration(getComputedStyle(stage).transitionDuration);
    if (!(options.pullback > 0) || !stage.animate || duration < 50) return;
    var t = getComputedStyle(stage).transform;
    var from = !t || t === 'none' ? new DOMMatrix() : new DOMMatrix(t);
    var p = from.transformPoint(worldMatrix(el).transformPoint(new DOMPoint(0, 0, 0)));
    var r = Math.hypot(p.x, p.y) / Math.hypot(root.clientWidth, root.clientHeight);
    var k = Math.max(0.35, 1 / (1 + r * options.pullback));
    if (k > 0.97) return; // zoom ke anak / node yang sudah di layar: tidak perlu mundur
    var mid = k + ' ' + k + ' ' + k;
    pullAnim = stage.animate([
      { scale: '1 1 1', easing: 'ease-out' },
      { scale: mid, offset: 0.45, easing: 'ease-in-out' },
      { scale: '1 1 1' }
    ], { duration: duration });
  }

  // w, h: ukuran layar kamera; default viewport (halaman cetak memakai ukurannya sendiri).
  function nodeCamera(el, w, h, flat) {
    w = w || root.clientWidth; h = h || root.clientHeight;
    var fit = Math.min(w / el.offsetWidth, h / el.offsetHeight) * options.fit;
    return new DOMMatrix().scaleSelf(fit, fit, fit).multiply(worldMatrix(el, flat).inverse());
  }

  function overviewCamera() {
    if (big) return nodeCamera(big);
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    all.forEach(function (el) {
      var m = worldMatrix(el), w = el.offsetWidth / 2, h = el.offsetHeight / 2;
      [[-w, -h], [w, -h], [w, h], [-w, h]].forEach(function (c) {
        var pt = m.transformPoint(new DOMPoint(c[0], c[1], 0));
        minX = Math.min(minX, pt.x); maxX = Math.max(maxX, pt.x);
        minY = Math.min(minY, pt.y); maxY = Math.max(maxY, pt.y);
      });
    });
    var fit = Math.min(root.clientWidth / (maxX - minX), root.clientHeight / (maxY - minY)) * options.fit;
    return new DOMMatrix()
      .scaleSelf(fit, fit, fit)
      .translateSelf(-(minX + maxX) / 2, -(minY + maxY) / 2, 0);
  }

  /* ---------- debug: isi meluap ---------- */

  // Tandai node yang isinya melewati batas node. Node yang sejajar dengan
  // layar diukur dari kotak yang benar-benar tergambar:
  // getClientRects() per elemen dan per potongan teks, relatif terhadap kotak
  // node. Proyeksi bidang yang sejajar layar hanyalah skala seragam, jadi
  // posisi kamera tidak berpengaruh. Isi yang dipotong elemen ber-overflow
  // (mis. <pre> bergulir) tidak dihitung; dekorasi ::before/::after juga tidak.
  function visualOverflow(node, bad) {
    var nr = node.getBoundingClientRect(), k = nr.width / node.offsetWidth;
    if (!(k > 0)) return;
    var tol = 4 * k; // 4px node: abaikan selisih subpiksel antar-browser
    function out(r) {
      return r.width > 0 && r.height > 0 &&
        (r.left < nr.left - tol || r.top < nr.top - tol || r.right > nr.right + tol || r.bottom > nr.bottom + tol);
    }
    function anyOut(list) {
      for (var i = 0; i < list.length; i++) if (out(list[i])) return true;
      return false;
    }
    var range = document.createRange();
    (function walk(el) {
      for (var c = el.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) {
          if (!/\S/.test(c.data)) continue;
          range.selectNodeContents(c);
          if (anyOut(range.getClientRects()) && bad.indexOf(el) < 0 && el !== node) bad.push(el);
        } else if (c.nodeType === 1 && !c.matches(NODE)) {
          if (anyOut(c.getClientRects())) bad.push(c);
          var cs = getComputedStyle(c);
          if (cs.display === 'none' || c instanceof SVGElement) continue;
          if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') continue; // isinya terpotong
          walk(c);
        }
      }
    })(node);
  }

  // Node yang diputar: kotak layar miring, jadi ukur dari tata letak
  // (offsetLeft/Top, scrollWidth) tanpa transform.
  function layoutOverflow(node, bad) {
    var W = node.clientWidth, H = node.clientHeight;
    node.querySelectorAll('*').forEach(function (el) {
      if (!(el instanceof HTMLElement) || el.closest(NODE) !== node) return; // anak node diukur sendiri
      var cs = getComputedStyle(el);
      // Elemen inline yang terpotong ke baris berikutnya tidak bisa diukur
      // begini; luapannya terlihat lewat scrollWidth blok induknya.
      if (cs.display === 'inline' && !REPLACED.test(el.tagName)) return;
      var x = 0, y = 0, p = el;
      while (p && p !== node) { x += p.offsetLeft; y += p.offsetTop; p = p.offsetParent; }
      if (p !== node) return; // tersembunyi atau position: fixed
      var w = Math.max(el.offsetWidth, cs.overflowX === 'visible' ? el.scrollWidth : 0);
      var h = Math.max(el.offsetHeight, cs.overflowY === 'visible' ? el.scrollHeight : 0);
      if (x < -1 || y < -1 || x + w > W + 1 || y + h > H + 1) bad.push(el);
    });
  }

  function checkOverflow() {
    var found = [];
    root.querySelectorAll('.croot-overflow-el').forEach(function (el) { el.classList.remove('croot-overflow-el'); });
    all.forEach(function (node) {
      // Sejajar dengan layar menurut kamera saat ini, bukan menurut dunia: saat
      // node aktif miring, node lain yang datar tampil dalam perspektif.
      var bad = [], m = free.multiply(camera).multiply(worldMatrix(node));
      var skew = Math.abs(m.b) + Math.abs(m.c) + Math.abs(m.m13) + Math.abs(m.m23) + Math.abs(m.m31) + Math.abs(m.m32);
      var flat = !stage.style.rotate && skew < 1e-6 * Math.abs(m.a);
      (flat ? visualOverflow : layoutOverflow)(node, bad);
      // Hanya elemen terluar yang ditandai; anaknya ikut meluap bersamanya.
      bad = bad.filter(function (el) { return !bad.some(function (o) { return o !== el && o.contains(el); }); });
      node.classList.toggle('croot-overflow', bad.length > 0);
      if (bad.length) {
        bad.forEach(function (el) { el.classList.add('croot-overflow-el'); });
        found.push({ node: node, elements: bad });
      }
    });
    if (found.length && options.debug) {
      console.warn('croot: isi meluap di ' + found.length + ' node: ' + found.map(function (f) { return '#' + f.node.id; }).join(', '), found);
    }
    return found;
  }

  /* ---------- cetak / PDF: satu langkah per halaman ---------- */

  // Salinan viewport untuk halaman cetak dan preview presenter. Isi yang
  // digambar skrip (canvas, model 3D) tidak ikut tersalin oleh cloneNode, jadi
  // diganti gambar dari keadaan terakhirnya.
  function snapshot(el, preview) {
    var page = root.cloneNode(false);
    ['id', 'data-croot', 'tabindex', 'aria-label'].forEach(function (a) { page.removeAttribute(a); });
    page.classList.remove('croot-moving', 'croot-instant', 'croot-overview', 'croot-free', 'croot-blackout', 'croot-laser');
    var st = stage.cloneNode(true);
    st.style.rotate = 'none';
    st.style.removeProperty('--croot-world');
    var live = 'canvas, model-viewer' + (preview ? ', iframe, video, audio' : '');
    var copies = st.querySelectorAll(live);
    stage.querySelectorAll(live).forEach(function (src, i) {
      var url = !preview && src._crootShot || null;
      if (!url && src.toDataURL && (src.loaded || src.matches('canvas'))) {
        try { url = src.toDataURL(); } catch (e) { url = null; } // canvas berisi gambar lintas-origin
      }
      if (src.matches('canvas') && !url) return;
      var pic = document.createElement(url || src.poster ? 'img' : 'div');
      if (url || src.poster) { pic.src = url || src.poster; pic.alt = src.getAttribute('alt') || ''; }
      pic.className = src.className;
      if (src.id) pic.id = src.id;
      pic.style.cssText = src.style.cssText;
      pic.style.width = src.offsetWidth + 'px';
      pic.style.height = src.offsetHeight + 'px';
      pic.style.objectFit = 'contain';
      copies[i].replaceWith(pic);
    });
    st.querySelectorAll('.croot-active').forEach(function (n) { n.classList.remove('croot-active'); n.removeAttribute('aria-current'); });
    var twin = el && st.querySelector('#' + CSS.escape(el.id));
    if (twin) twin.classList.add('croot-active');
    page.appendChild(st);
    return { page: page, stage: st, node: twin };
  }

  // Saat dicetak, setiap langkah disalin menjadi satu halaman 1280×720 dengan
  // kamera di langkah itu, jadi PDF sama dengan yang tampil di layar.
  var PAGE_W = 1280, PAGE_H = 720;
  var printBox = null;
  function buildPrint() {
    if (printBox) return;
    printBox = document.createElement('div');
    printBox.className = 'croot-print';
    var pages = steps.slice();
    if (big && pages.indexOf(big) < 0) pages.unshift(big);
    // Tata letak 3D dicetak dari susunan dindingnya, lalu dikembalikan.
    if (options.layout) {
      root.classList.add('croot-instant');
      arrange('grid');
    }
    pages.forEach(function (el) {
      var snap = snapshot(el), st = snap.stage;
      snap.page.classList.add('croot-page');
      if (el === big) snap.page.classList.add('croot-overview');
      // Kamera cetak 2D: skala lewat `zoom` (ukuran tata letak ikut mengecil),
      // sisanya lewat transform. Mesin cetak Chromium salah me-raster elemen
      // raksasa yang hanya dikecilkan dengan transform (mis. peta 11000px).
      var m = nodeCamera(el, PAGE_W, PAGE_H, true), k = Math.hypot(m.a, m.b);
      st.style.zoom = k;
      st.style.transform = 'matrix(' + [m.a / k, m.b / k, m.c / k, m.d / k, m.e / k, m.f / k].join(',') + ')';
      st.querySelectorAll('[data-croot-fragment]').forEach(function (f) { f.classList.add('croot-shown'); f.classList.remove('croot-now'); });
      // Di kertas tidak ada kedalaman: node dari bidang lain akan menimpa
      // langkah ini, jadi hanya yang sebidang yang ikut tergambar.
      var inv = worldMatrix(el).inverse(), copies = st.querySelectorAll(NODE);
      all.forEach(function (node, i) {
        copies[i].classList.remove('croot-front');
        if (node === el || node === big || node.contains(el) || el.contains(node)) return;
        var rel = inv.multiply(worldMatrix(node));
        if (Math.abs(rel.m43) > 60 || Math.abs(rel.m13) + Math.abs(rel.m23) > 0.02) copies[i].classList.add('croot-front');
      });
      printBox.appendChild(snap.page);
    });
    if (options.layout) {
      place();
      void stage.offsetWidth;
      root.classList.remove('croot-instant');
    }
    document.body.appendChild(printBox);
  }
  // Model 3D baru dimuat dan digambar saat slide-nya terlihat. Untuk ?print,
  // buka setiap slide bermodel sebentar dan simpan gambarnya.
  function shootModels() {
    var home = current;
    function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
    return Array.prototype.reduce.call(stage.querySelectorAll('model-viewer'), function (before, model) {
      return before.then(function () {
        var tries = 0;
        goto(model.closest(NODE), true, 0);
        return (function poll() {
          if (model.loaded) {
            if (model.jumpCameraToGoal) model.jumpCameraToGoal();
            return wait(500).then(function () { model._crootShot = model.toDataURL(); });
          }
          // Tanpa croot-model.js elemennya tidak pernah aktif: menyerah lebih cepat.
          if (++tries > (model.toDataURL ? 150 : 50)) return;
          return wait(100).then(poll);
        })();
      }).catch(function () {}); // satu model gagal tidak membatalkan cetak
    }, Promise.resolve()).then(function () { if (home && home !== current) goto(home, true); });
  }
  function clearPrint() {
    if (printBox) printBox.remove();
    printBox = null;
  }
  // dialog === false: hanya siapkan halaman cetak (untuk Chromium headless /
  // otomatisasi); <html data-croot-print="siap"> menandai halaman sudah siap.
  function print(dialog) {
    buildPrint();
    document.documentElement.setAttribute('data-croot-print', 'siap');
    if (dialog !== false) window.print();
  }

  /* ---------- gambar layar penuh (data-croot-zoom) ---------- */

  function zoomIn(el) {
    var fs = el.requestFullscreen || el.webkitRequestFullscreen;
    if (fs) {
      var r = fs.call(el);
      if (r && r.catch) r.catch(function () {});
    } else if (el.currentSrc || el.src) {
      window.open(el.currentSrc || el.src, '_blank'); // iPhone: tanpa fullscreen elemen
    }
  }

  /* ---------- presenter: catatan, waktu, langkah berikutnya ---------- */

  // Jendela kedua untuk penyaji (tombol P): langkah sekarang, langkah
  // berikutnya, catatan, dan waktu. Jendela utama tetap untuk
  // proyektor/penonton; keduanya dikendalikan dari mana saja.
  var presenterWin = null;
  function titleOf(el) {
    if (!el) return '';
    var heading = el.querySelector('h1, h2, h3, h4, h5, h6');
    return (el.getAttribute('aria-label') || (heading ? heading.textContent : el.id)).trim().replace(/\s+/g, ' ');
  }
  function notesOf(el) {
    return el ? Array.prototype.filter.call(el.querySelectorAll('.croot-notes'), function (n) { return n.closest(NODE) === el; }) : [];
  }
  // Jatah waktu per langkah (detik): data-croot-time (menit) di node, sisanya
  // dibagi rata dari data-croot-duration (menit) di root.
  function pacing() {
    var given = steps.map(function (el) { return num(el.dataset.crootTime, NaN) * 60; });
    var sum = 0, open = 0;
    given.forEach(function (t) { if (isFinite(t)) sum += t; else open++; });
    var total = num(root.dataset.crootDuration, 0) * 60;
    if (!total && !sum) return null;
    var share = total && open ? Math.max(0, total - sum) / open : 0;
    var at = 0;
    return {
      total: total || sum,
      steps: given.map(function (t) { var from = at; at += isFinite(t) ? t : share; return { from: from, to: at }; })
    };
  }
  function presenter() {
    if (presenterWin && !presenterWin.closed) { presenterWin.focus(); return presenterWin; }
    var win = window.open('', 'croot-presenter', 'width=1180,height=760');
    if (!win) return null; // popup diblokir browser
    presenterWin = win;
    var d = win.document;
    d.title = 'Presenter: ' + document.title;
    d.documentElement.lang = document.documentElement.lang || 'id';
    // Gaya presenter ada di crootss.css; pakai stylesheet yang sama.
    Array.prototype.forEach.call(document.styleSheets, function (sheet) {
      if (sheet.href && /crootss(\.min)?\.css(\?|$)/.test(sheet.href)) {
        var link = d.createElement('link');
        link.rel = 'stylesheet';
        link.href = sheet.href;
        link.addEventListener('load', refit); // lebar kolom baru benar setelah gaya terpasang
        d.head.appendChild(link);
      }
    });
    d.body.className = 'croot-presenter';
    d.body.innerHTML = '';
    function part(tag, cls, parent) {
      var e = d.createElement(tag);
      e.className = cls;
      (parent || d.body).appendChild(e);
      return e;
    }
    var bar = part('header', 'cp-bar');
    var pos = part('span', 'cp-pos', bar);
    var timer = part('span', 'cp-timer', bar);
    var pace = part('span', 'cp-pace', bar);
    var clock = part('span', 'cp-clock', bar);
    var pause = part('button', 'cp-btn', bar);
    pause.type = 'button';
    pause.textContent = 'Jeda';
    var reset = part('button', 'cp-btn', bar);
    reset.type = 'button';
    reset.textContent = 'Ulang waktu';
    var views = part('div', 'cp-views');
    var nowBox = part('section', 'cp-view cp-view-now', views);
    var now = part('h1', 'cp-now', nowBox);
    var nowFrame = previewFrame(nowBox, 'Preview langkah sekarang');
    var nextBox = part('section', 'cp-view cp-view-next', views);
    var nextEl = part('p', 'cp-next', nextBox);
    var nextFrame = previewFrame(nextBox, 'Preview langkah berikutnya');
    var notes = part('div', 'cp-notes');
    var nav = part('nav', 'cp-nav');
    [['prev', '← Sebelumnya'], ['overview', 'Big picture'], ['next', 'Berikutnya →'], ['blackout', 'Layar hitam']].forEach(function (b) {
      var btn = part('button', 'cp-btn', nav);
      btn.type = 'button';
      btn.dataset.act = b[0];
      btn.textContent = b[1];
    });

    // Preview = iframe seukuran jendela utama yang dikecilkan, supaya media
    // query dan ukuran node persis sama dengan yang dilihat penonton.
    function previewFrame(parent, title) {
      var box = part('div', 'cp-frame', parent);
      var frame = part('iframe', '', box);
      frame.title = title;
      frame.tabIndex = -1;
      var fd = frame.contentDocument;
      fd.open();
      fd.write('<!DOCTYPE html><html><head></head><body></body></html>');
      fd.close();
      return { box: box, frame: frame, doc: fd, css: '' };
    }
    function fitFrame(f) {
      var w = root.clientWidth, h = root.clientHeight;
      f.box.style.width = '';
      f.frame.style.width = '0';
      var k = Math.min(f.box.parentElement.clientWidth / w, win.innerHeight * 0.55 / h);
      f.frame.style.width = w + 'px';
      f.frame.style.height = h + 'px';
      f.frame.style.transform = 'scale(' + k + ')';
      f.box.style.width = w * k + 'px';
      f.box.style.height = h * k + 'px';
    }
    // el = null: keadaan jendela utama sekarang (termasuk overview).
    function draw(f, el, shown) {
      var sheets = Array.prototype.slice.call(document.querySelectorAll('link[rel~="stylesheet"], style'));
      var css = sheets.map(function (s) { return s.href || s.textContent; }).join('\n');
      if (css !== f.css) { // pertama kali, atau tema diganti
        f.css = css;
        f.doc.head.innerHTML = '';
        var base = f.doc.createElement('base');
        base.href = document.baseURI;
        f.doc.head.appendChild(base);
        sheets.forEach(function (s) { f.doc.head.appendChild(f.doc.importNode(s, true)); });
      }
      f.doc.documentElement.className = document.documentElement.className;
      f.doc.body.className = document.body.className;
      f.doc.body.innerHTML = '';
      f.box.hidden = el === undefined;
      if (el === undefined) return;
      var over = el === null ? inOverview : el === big && el !== steps[index + 1];
      var snap = snapshot(el || (inOverview ? null : current), true);
      snap.page.classList.add('croot-preview');
      snap.page.classList.toggle('croot-overview', over);
      snap.stage.style.transform = (el === null ? camera : nodeCamera(el)).toString();
      if (el) {
        markFront(Array.prototype.slice.call(snap.stage.querySelectorAll(NODE)), el);
        if (snap.node) paintFragments(snap.node, shown);
      }
      f.doc.body.appendChild(f.doc.adoptNode(snap.page));
      fitFrame(f);
    }

    var plan = pacing();
    var start = Date.now(), pausedAt = 0;
    function mmss(s) { return pad(Math.floor(s / 60)) + ':' + pad(Math.floor(s % 60)); }
    function pad(n) { return (n < 10 ? '0' : '') + n; }
    function tick() {
      var s = Math.floor(((pausedAt || Date.now()) - start) / 1000);
      timer.textContent = mmss(s) + (plan ? ' / ' + mmss(plan.total) : '');
      if (plan && plan.steps[index]) {
        var slot = plan.steps[index];
        var late = s - slot.to, early = slot.from - s;
        pace.className = 'cp-pace' + (late > 0 ? ' cp-late' : early > 0 ? ' cp-early' : '');
        pace.textContent = late > 0 ? 'Terlambat ' + mmss(late) : early > 0 ? 'Lebih cepat ' + mmss(early) : 'Sesuai waktu';
      }
      var t = new Date();
      clock.textContent = pad(t.getHours()) + ':' + pad(t.getMinutes());
    }
    function render() {
      if (win.closed) return;
      var fr = fragments(current);
      pos.textContent = inOverview ? 'Big picture' : (index + 1) + ' / ' + steps.length + (fr.total ? ' · klik ' + fr.shown + '/' + fr.total : '');
      now.textContent = inOverview ? 'Big picture' : titleOf(current);
      notes.innerHTML = '';
      var list = inOverview ? [] : notesOf(current);
      if (!list.length) part('p', 'cp-empty', notes).textContent = 'Tidak ada catatan untuk langkah ini.';
      list.forEach(function (n) {
        var copy = d.importNode(n, true);
        copy.className = 'cp-note';
        notes.appendChild(copy);
      });
      var more = !inOverview && fr.shown < fr.total;
      var nx = inOverview || more ? current : steps[index + 1] || big || undefined;
      nextEl.textContent = more ? 'Berikutnya: klik ' + (fr.shown + 1) + '/' + fr.total
        : nx ? 'Berikutnya: ' + (nx === big && !steps[index + 1] ? 'big picture' : titleOf(nx)) : 'Langkah terakhir';
      draw(nowFrame, null);
      draw(nextFrame, nx, more ? fr.shown + 1 : inOverview ? fr.shown : 0);
      tick();
    }
    reset.addEventListener('click', function () { start = Date.now(); if (pausedAt) pausedAt = start; tick(); });
    pause.addEventListener('click', function () {
      if (pausedAt) { start += Date.now() - pausedAt; pausedAt = 0; } else pausedAt = Date.now();
      pause.textContent = pausedAt ? 'Lanjut' : 'Jeda';
      tick();
    });
    // Arahkan mouse di preview → titik laser muncul di layar penonton.
    nowFrame.doc.addEventListener('pointermove', function (e) { laserAt(e.clientX, e.clientY); });
    nowFrame.doc.documentElement.addEventListener('pointerleave', function () { laserAt(null); });
    function refit() {
      if (nowFrame && nextFrame) [nowFrame, nextFrame].forEach(fitFrame);
    }
    win.addEventListener('resize', refit);
    nav.addEventListener('click', function (e) {
      var act = e.target.closest('[data-act]');
      if (!act) return;
      if (act.dataset.act === 'overview') overview(true);
      else api[act.dataset.act]();
    });
    function onWinKey(e) {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      var k = e.key;
      if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'PageDown' || k === ' ') next();
      else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp') prev();
      else if (k === 'Escape') overview();
      else if (k === 'b' || k === 'B') blackout();
      else return;
      e.preventDefault();
    }
    win.addEventListener('keydown', onWinKey);
    [nowFrame, nextFrame].forEach(function (f) { f.doc.addEventListener('keydown', onWinKey); });
    var EVENTS = ['croot:enter', 'croot:overview', 'croot:fragment'];
    EVENTS.forEach(function (name) { root.addEventListener(name, render); });
    window.addEventListener('resize', render);
    win.addEventListener('pagehide', function () {
      EVENTS.forEach(function (name) { root.removeEventListener(name, render); });
      window.removeEventListener('resize', render);
      laserAt(null);
      presenterWin = null;
    });
    win.setInterval(tick, 1000);
    tick();
    render();
    return win;
  }

  /* ---------- fragmen: isi muncul bertahap per klik ---------- */

  function fragmentGroups(node) {
    if (!node) return [];
    var list = Array.prototype.filter.call(node.querySelectorAll('[data-croot-fragment]'), function (f) {
      return (f.matches(NODE) ? f.parentElement : f).closest(NODE) === node;
    });
    return groupFragments(list.map(function (f) { return f.dataset.crootFragment; }))
      .map(function (g) { return g.map(function (i) { return list[i]; }); });
  }
  // Tampilkan `shown` kelompok pertama; .croot-now = kelompok terakhir yang muncul.
  function paintFragments(node, shown) {
    var groups = fragmentGroups(node);
    groups.forEach(function (g, i) {
      g.forEach(function (f) {
        f.classList.toggle('croot-shown', i < shown);
        f.classList.toggle('croot-now', i === shown - 1);
      });
    });
    return groups;
  }
  function fragments(node) {
    return { shown: node && node._crootShown || 0, total: fragmentGroups(node).length };
  }
  function reveal(step) {
    if (!current) return false;
    var f = fragments(current), to = f.shown + step;
    if (to < 0 || to > f.total) return false;
    if (root.classList.contains('croot-free')) setCamera(nodeCamera(current));
    current._crootShown = to;
    var groups = paintFragments(current, to);
    var changed = groups[step > 0 ? to - 1 : to];
    if (step > 0) live.textContent = changed.map(function (el) { return el.textContent.trim(); }).join(' ');
    emit(current, 'croot:fragment', { shown: to, total: f.total, elements: changed });
    return true;
  }

  /* ---------- alat panggung: laser, layar hitam, layar penuh ---------- */

  var dot = null;
  function laserAt(x, y) {
    if (x == null) { if (dot) dot.remove(); dot = null; return; }
    if (!dot) {
      dot = document.createElement('div');
      dot.className = 'croot-dot';
      root.appendChild(dot);
    }
    dot.style.translate = x + 'px ' + y + 'px';
  }
  function laser(force) {
    var on = root.classList.toggle('croot-laser', force == null ? undefined : !!force);
    if (!on) laserAt(null);
    return on;
  }
  function blackout(force) {
    return root.classList.toggle('croot-blackout', force == null ? undefined : !!force);
  }
  function fullscreen() {
    var html = document.documentElement;
    if (document.fullscreenElement) document.exitFullscreen();
    else if (html.requestFullscreen) html.requestFullscreen().catch(function () {});
  }

  /* ---------- kamera bebas: tilt dan explore ---------- */

  var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Tilt: ruang miring sedikit mengikuti mouse sehingga kedalaman terasa.
  // Lewat properti `rotate`, yang berporos di pusat layar di depan kamera.
  function tiltTo(x, y) {
    var dx = x / root.clientWidth * 2 - 1, dy = y / root.clientHeight * 2 - 1;
    var amount = Math.min(1, Math.hypot(dx, dy));
    stage.style.rotate = amount < 0.02 || inOverview ? '' : (-dy).toFixed(3) + ' ' + dx.toFixed(3) + ' 0 ' + (amount * options.tilt).toFixed(2) + 'deg';
  }
  function moveFree(m) {
    var next = m.multiply(free), k = Math.hypot(next.m11, next.m12, next.m13);
    if (k < 0.05 || k > 40) return;
    free = next;
    if (pullAnim) pullAnim.cancel();
    root.classList.add('croot-free');
    applyCamera();
  }
  // Koordinat layar → koordinat kamera (pusat layar = 0,0)
  function zoomAt(x, y, k) {
    x -= root.clientWidth / 2; y -= root.clientHeight / 2;
    moveFree(new DOMMatrix().translateSelf(x, y).scaleSelf(k, k, k).translateSelf(-x, -y));
  }
  function onWheel(e) {
    var box = e.target.closest('pre, textarea, .croot-scroll, model-viewer');
    if (box && (box.scrollHeight > box.clientHeight || box.matches('model-viewer'))) return;
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)));
  }
  var drag = null, dragged = false;
  function onPointerDown(e) {
    dragged = false;
    if (!options.explore || e.pointerType !== 'mouse' || e.button !== 0) return;
    if (e.target.closest(INTERACTIVE + ', model-viewer') && e.target.closest(INTERACTIVE + ', model-viewer') !== root) return;
    drag = { x: e.clientX, y: e.clientY };
  }
  function onPointerMove(e) {
    if (root.classList.contains('croot-laser')) laserAt(e.clientX, e.clientY);
    if (drag && e.buttons & 1) {
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!dragged && Math.hypot(dx, dy) < 5) return;
      dragged = true;
      drag = { x: e.clientX, y: e.clientY };
      // Shift + seret memutar ruang, seret biasa menggeser.
      if (e.shiftKey) moveFree(new DOMMatrix().rotateAxisAngleSelf(-dy, dx, 0, Math.hypot(dx, dy) * 0.25));
      else moveFree(new DOMMatrix().translateSelf(dx, dy));
      return;
    }
    drag = null;
    if (options.tilt && !calm && !options.debug && e.pointerType === 'mouse') tiltTo(e.clientX, e.clientY);
  }
  function onPointerLeave() {
    if (options.tilt) stage.style.rotate = '';
    if (root.classList.contains('croot-laser')) laserAt(null);
  }

  function emit(target, name, detail) {
    target.dispatchEvent(new CustomEvent(name, { bubbles: true, detail: detail }));
  }

  function announce(el) {
    var heading = el.querySelector('h1, h2, h3, h4, h5, h6');
    var label = el.getAttribute('aria-label') || (heading ? heading.textContent : el.id);
    var pos = steps.indexOf(el);
    live.textContent = (pos >= 0 ? (pos + 1) + ' / ' + steps.length + ': ' : '') + label.trim();
  }

  function updateHash(id) {
    if (!options.hash) return;
    var hash = '#/' + id;
    if (location.hash !== hash) history.replaceState(null, '', hash);
  }

  function resolve(target) {
    if (typeof target === 'number') return steps[target];
    if (typeof target === 'string') return document.getElementById(target.replace(/^#\/?/, ''));
    return target;
  }

  /* ---------- API publik ---------- */

  // shown: jumlah fragmen yang sudah tampil saat tiba (default: seperti terakhir dilihat).
  function goto(target, instant, shown) {
    var el = resolve(target);
    if (!el || !stage.contains(el) || !el.matches(NODE)) return false;
    var prev = current;
    var wasOverview = inOverview;
    if (prev === el && !inOverview) return true;

    inOverview = false;
    root.classList.remove('croot-overview', 'croot-blackout');
    if (prev && prev !== el) {
      prev.classList.remove('croot-active');
      prev.removeAttribute('aria-current');
      emit(prev, 'croot:leave', { next: el });
    }
    current = el;
    var pos = steps.indexOf(el);
    if (pos >= 0) index = pos;
    el.classList.add('croot-active');
    el.setAttribute('aria-current', 'step');
    if (shown != null) el._crootShown = Math.min(shown, fragments(el).total);
    paintFragments(el, el._crootShown || 0);
    if (el.hasAttribute('data-croot-fragment')) el.classList.add('croot-shown');
    if (wasOverview) place();
    markFront(all, el);
    unsettle();
    if (!instant && prev && !wasOverview) pullback(el);
    setCamera(nodeCamera(el), instant);
    updateHash(el.id);
    announce(el);
    if (prev !== el || wasOverview) emit(el, 'croot:enter', { previous: prev, index: index });
    return true;
  }

  function next() {
    if (inOverview && current) return goto(current);
    if (blackoutOff() || reveal(1)) return true;
    // Dengan big picture, langkah setelah yang terakhir kembali ke gambaran besar.
    if (big && index === steps.length - 1 && current === steps[index]) return overview(true);
    return goto(Math.min(index + 1, steps.length - 1), false, 0);
  }
  function prev() {
    if (inOverview && current) return goto(current);
    if (blackoutOff() || reveal(-1)) return true;
    return goto(Math.max(index - 1, 0), false, Infinity);
  }
  // Tombol maju/mundur saat layar hitam hanya menyalakan layar kembali.
  function blackoutOff() {
    if (!root.classList.contains('croot-blackout')) return false;
    blackout(false);
    return true;
  }

  function overview(force, instant) {
    var on = force == null ? !inOverview : !!force;
    if (!on) return current ? goto(current, instant) : goto(0, instant);
    inOverview = true;
    root.classList.add('croot-overview');
    root.classList.remove('croot-blackout');
    stage.style.rotate = '';
    place();
    markFront(all, null);
    setCamera(overviewCamera(), instant);
    updateHash('overview');
    live.textContent = 'Overview';
    emit(root, 'croot:overview', { current: current });
    return true;
  }

  /* ---------- input ---------- */

  function onKey(e) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    var t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    var full = document.fullscreenElement || document.webkitFullscreenElement;
    if (full && root.contains(full)) return; // gambar layar penuh: biarkan browser (Esc menutupnya)
    var k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'PageDown' || (k === ' ' && !e.shiftKey)) next();
    else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp' || (k === ' ' && e.shiftKey)) prev();
    else if (k === 'Home') goto(0);
    else if (k === 'End') goto(steps.length - 1);
    else if (k === 'Escape') overview();
    else if ((k === 'p' || k === 'P') && options.presenter) presenter();
    else if ((k === 'b' || k === 'B') && options.tools) blackout();
    else if ((k === 'l' || k === 'L') && options.tools) laser();
    else if ((k === 'f' || k === 'F') && options.tools) fullscreen();
    else return;
    e.preventDefault();
  }

  // Event delegation: satu listener untuk seluruh kanvas.
  function onClick(e) {
    if (dragged) { dragged = false; return; } // akhir seretan, bukan klik
    // Gambar/diagram ber-data-croot-zoom di node aktif: tampilkan layar penuh.
    var zoom = e.target.closest('[data-croot-zoom]');
    if (zoom && root.contains(zoom) && !inOverview && zoom.closest(NODE) === current) {
      e.preventDefault();
      zoomIn(zoom);
      return;
    }
    var trigger = e.target.closest('[data-croot-target]');
    if (trigger && root.contains(trigger)) {
      e.preventDefault();
      goto(document.querySelector(trigger.dataset.crootTarget));
      return;
    }
    var control = e.target.closest(INTERACTIVE);
    if (control && control !== root && root.contains(control)) return; // jangan bajak link/tombol/form
    var el = e.target.closest(NODE);
    if (el && stage.contains(el) && (el !== current || inOverview)) goto(el);
  }

  var touch = null, pinch = null;
  function pinchOf(e) {
    var a = e.touches[0], b = e.touches[1];
    return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) };
  }
  function onTouchMove(e) {
    if (!pinch || e.touches.length !== 2) return;
    var p = pinchOf(e);
    moveFree(new DOMMatrix().translateSelf(p.x - pinch.x, p.y - pinch.y));
    zoomAt(p.x, p.y, p.d / pinch.d);
    pinch = p;
  }
  function onTouchStart(e) {
    // Usapan di model 3D yang bisa diputar atau area bergulir bukan navigasi.
    touch = pinch = null;
    if (e.target.closest('model-viewer[camera-controls], .croot-scroll')) return;
    if (options.explore && e.touches.length === 2) pinch = pinchOf(e);
    if (e.touches.length === 1) touch = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }
  function onTouchEnd(e) {
    if (!touch) return;
    var dx = e.changedTouches[0].clientX - touch.x;
    var dy = e.changedTouches[0].clientY - touch.y;
    touch = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 50) return;
    if (Math.abs(dx) > Math.abs(dy)) (dx < 0 ? next : prev)();
    else (dy < 0 ? next : prev)();
  }

  var resizeFrame = null;
  function onResize() {
    if (root.croot !== api) return; // sudah di-destroy
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(function () {
      root.classList.add('croot-instant');
      place();
      setCamera(inOverview ? overviewCamera() : nodeCamera(current), true);
      markFront(all, inOverview ? null : current);
      if (options.debug) checkOverflow();
    });
  }

  function onHash() {
    var id = location.hash.replace(/^#\/?/, '');
    if (id === 'overview') overview(true);
    else if (id) goto(id);
  }

  /* ---------- init ---------- */

  var live = document.createElement('div');
  live.className = 'croot-sr-only';
  live.setAttribute('aria-live', 'polite');
  root.appendChild(live);

  root.classList.add('croot-ready');
  if (!root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1');

  if (options.keyboard) document.addEventListener('keydown', onKey);
  root.addEventListener('click', onClick);
  if (options.touch) {
    root.addEventListener('touchstart', onTouchStart, { passive: true });
    root.addEventListener('touchend', onTouchEnd);
    if (options.explore) root.addEventListener('touchmove', onTouchMove, { passive: true });
  }
  root.addEventListener('pointerdown', onPointerDown);
  root.addEventListener('pointermove', onPointerMove);
  root.addEventListener('pointerleave', onPointerLeave);
  if (options.explore) {
    root.classList.add('croot-explore');
    root.addEventListener('wheel', onWheel, { passive: false });
  }
  window.addEventListener('resize', onResize);
  // Ukuran node/viewport bisa berubah setelah init (font web, gambar, viewport
  // ponsel yang baru stabil), jadi kamera dipasang ulang setelah semuanya siap.
  window.addEventListener('load', onResize);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(onResize);
  if (options.hash) window.addEventListener('hashchange', onHash);
  window.addEventListener('beforeprint', buildPrint);
  window.addEventListener('afterprint', clearPrint);
  if (options.debug) root.classList.add('croot-debug');

  place();
  var start = options.hash && location.hash.replace(/^#\/?/, '');
  if (start === 'overview') {
    goto(0, true);
    overview(true, true);
  } else if (!(start && goto(start, true))) {
    goto(0, true);
  }

  var api = {
    root: root,
    steps: steps,
    bigPicture: big,
    goto: goto,
    next: next,
    prev: prev,
    overview: overview,
    checkOverflow: checkOverflow,
    print: print,
    presenter: presenter,
    layout: layout,
    laser: laser,
    blackout: blackout,
    get fragments() { return fragments(current); },
    get current() { return current; },
    get index() { return index; },
    get isOverview() { return inOverview; },
    destroy: function () {
      document.removeEventListener('keydown', onKey);
      root.removeEventListener('click', onClick);
      root.removeEventListener('touchstart', onTouchStart);
      root.removeEventListener('touchend', onTouchEnd);
      root.removeEventListener('touchmove', onTouchMove);
      root.removeEventListener('pointerdown', onPointerDown);
      root.removeEventListener('pointermove', onPointerMove);
      root.removeEventListener('pointerleave', onPointerLeave);
      root.removeEventListener('wheel', onWheel);
      laserAt(null);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('load', onResize);
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('beforeprint', buildPrint);
      window.removeEventListener('afterprint', clearPrint);
      clearPrint();
      if (presenterWin && !presenterWin.closed) presenterWin.close();
      root.classList.remove('croot-ready', 'croot-overview', 'croot-moving', 'croot-instant', 'croot-debug', 'croot-free', 'croot-explore', 'croot-laser', 'croot-blackout');
      all.forEach(function (el) { el.classList.remove('croot-overflow', 'croot-front', 'croot-arranged'); });
      root.querySelectorAll('.croot-shown').forEach(function (el) { el.classList.remove('croot-shown', 'croot-now'); });
      if (pullAnim) pullAnim.cancel();
      stage.style.transform = '';
      stage.style.removeProperty('--croot-world');
      stage.style.rotate = '';
      all.forEach(function (el) { el.classList.remove('croot-active'); el.removeAttribute('aria-current'); });
      live.remove();
      delete root.croot;
    }
  };
  root.croot = api;

  // ?print di URL: buka dialog cetak setelah font dan gambar siap.
  // ?print=pdf: siapkan halaman cetak saja, tanpa dialog (Chromium headless,
  // tools/pdf.py).
  var printParam = /[?&]print(?:=([^&]*))?(?:&|$)/.exec(location.search);
  if (printParam) {
    var ready = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
    var loaded = document.readyState === 'complete' ? Promise.resolve() : new Promise(function (r) { window.addEventListener('load', r, { once: true }); });
    Promise.all([ready, loaded]).then(function () {
      setTimeout(function () {
        shootModels().then(function () { print(printParam[1] !== 'pdf'); });
      }, 300);
    });
  }
  return api;
}

// Auto-init: <div class="croot-viewport" data-croot> (lewati dengan data-croot="manual")
if (typeof document !== 'undefined') {
  var auto = function () {
    document.querySelectorAll('[data-croot]:not([data-croot="manual"])').forEach(function (el) { croot(el); });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', auto);
  else auto();
}

export default croot;

// KopiSNI.AI — pemotong biji & perhitungan nilai cacat SNI 01-2907-2008
// Dipakai di browser (window.KopiSeg) dan bisa diuji di Node (module.exports).
(function (root) {
  'use strict';

  // ---------- Tabel SNI 01-2907-2008 (Tabel 6 & 7) ----------
  const INFO_KELAS = {
    normal:               ['Biji normal', 0.0],
    biji_hitam:           ['Biji hitam', 1.0],
    biji_hitam_sebagian:  ['Biji hitam sebagian', 0.5],
    biji_hitam_pecah:     ['Biji hitam pecah', 0.5],
    kopi_gelondong:       ['Kopi gelondong', 1.0],
    biji_coklat:          ['Biji coklat', 0.25],
    kulit_kopi_besar:     ['Kulit kopi ukuran besar', 1.0],
    kulit_kopi:           ['Kulit kopi ukuran sedang', 0.5],
    kulit_kopi_kecil:     ['Kulit kopi ukuran kecil', 0.2],
    biji_berkulit_tanduk: ['Biji berkulit tanduk', 0.5],
    kulit_tanduk_besar:   ['Kulit tanduk ukuran besar', 0.5],
    kulit_tanduk:         ['Kulit tanduk ukuran sedang', 0.2],
    kulit_tanduk_kecil:   ['Kulit tanduk ukuran kecil', 0.1],
    biji_pecah:           ['Biji pecah', 0.2],
    biji_muda:            ['Biji muda', 0.2],
    berlubang_satu:       ['Biji berlubang satu', 0.1],
    berlubang_banyak:     ['Biji berlubang lebih dari satu', 0.2],
    biji_bertutul:        ['Biji bertutul-tutul', 0.1],
    benda_asing_besar:    ['Ranting/tanah/batu ukuran besar', 5.0],
    benda_asing_sedang:   ['Ranting/tanah/batu ukuran sedang', 2.0],
    benda_asing_kecil:    ['Ranting/tanah/batu ukuran kecil', 1.0],
    berjamur:             ['Berjamur (peringatan, tidak dihitung)', 0.0],
    lainnya:              ['Lainnya (tidak dihitung)', 0.0],
  };

  const BATAS_MUTU = {
    Robusta: [[11, 'Mutu 1'], [25, 'Mutu 2'], [44, 'Mutu 3'], [60, 'Mutu 4a'],
              [80, 'Mutu 4b'], [150, 'Mutu 5'], [225, 'Mutu 6']],
    Arabika: [[11, 'Mutu 1'], [25, 'Mutu 2'], [44, 'Mutu 3'], [80, 'Mutu 4'],
              [150, 'Mutu 5'], [225, 'Mutu 6']],
  };

  function tentukanMutu(nilai300, jenis) {
    for (const [batas, mutu] of BATAS_MUTU[jenis]) if (nilai300 <= batas) return mutu;
    return 'Di bawah Mutu 6';
  }

  // ---------- Otsu ----------
  function otsu(gray) {
    const hist = new Float64Array(256);
    for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
    const total = gray.length;
    let sum = 0;
    for (let t = 0; t < 256; t++) sum += t * hist[t];
    let sumB = 0, wB = 0, best = 0, thr = 127;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (wB === 0) continue;
      const wF = total - wB;
      if (wF === 0) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sum - sumB) / wF;
      const v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; thr = t; }
    }
    return thr;
  }

  // ---------- Blur & morfologi (kotak 5x5, terpisah horizontal/vertikal) ----------
  function boxBlur5(src, w, h) {
    const tmp = new Float32Array(w * h), out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0, n = 0;
        for (let k = -2; k <= 2; k++) { const xx = x + k; if (xx >= 0 && xx < w) { s += src[y * w + xx]; n++; } }
        tmp[y * w + x] = s / n;
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0, n = 0;
        for (let k = -2; k <= 2; k++) { const yy = y + k; if (yy >= 0 && yy < h) { s += tmp[yy * w + x]; n++; } }
        out[y * w + x] = Math.round(s / n);
      }
    }
    return out;
  }

  function morph(mask, w, h, dilate) {
    const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let v = dilate ? 0 : 1;
        for (let k = -2; k <= 2; k++) {
          const xx = x + k;
          const m = (xx >= 0 && xx < w) ? mask[y * w + xx] : (dilate ? 0 : 1);
          if (dilate ? m : !m) { v = dilate ? 1 : 0; break; }
        }
        tmp[y * w + x] = v;
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let v = dilate ? 0 : 1;
        for (let k = -2; k <= 2; k++) {
          const yy = y + k;
          const m = (yy >= 0 && yy < h) ? tmp[yy * w + x] : (dilate ? 0 : 1);
          if (dilate ? m : !m) { v = dilate ? 1 : 0; break; }
        }
        out[y * w + x] = v;
      }
    }
    return out;
  }

  // ---------- Komponen terhubung (8 arah) ----------
  function komponen(mask, w, h) {
    const n = w * h, label = new Int32Array(n), stack = new Int32Array(n), komp = [];
    let id = 0;
    for (let s = 0; s < n; s++) {
      if (!mask[s] || label[s]) continue;
      id++;
      let top = 0, area = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
      stack[top++] = s; label[s] = id;
      while (top) {
        const p = stack[--top], px = p % w, py = (p - px) / w;
        area++;
        if (px < x0) x0 = px; if (px > x1) x1 = px;
        if (py < y0) y0 = py; if (py > y1) y1 = py;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = py + dy; if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = px + dx; if (xx < 0 || xx >= w) continue;
            const q = yy * w + xx;
            if (mask[q] && !label[q]) { label[q] = id; stack[top++] = q; }
          }
        }
      }
      komp.push({ id, area, x0, y0, x1: x1 + 1, y1: y1 + 1 });
    }
    return { label, komp };
  }

  function erode3(m, w, h) {
    const out = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (m[i] && m[i - 1] && m[i + 1] && m[i - w] && m[i + w] &&
          m[i - w - 1] && m[i - w + 1] && m[i + w - 1] && m[i + w + 1]) out[i] = 1;
    }
    return out;
  }

  // ---------- 1) Cari area kertas putih (supaya latar di luar kertas diabaikan) ----------
  function areaKertas(blur, sat, w, h) {
    const n = w * h, t = otsu(blur);
    let terang = new Uint8Array(n);
    for (let i = 0; i < n; i++) terang[i] = (blur[i] > t && sat[i] < 70) ? 1 : 0;
    // open kuat: putuskan pantulan cahaya di latar yang menyambung ke kertas
    for (let k = 0; k < 3; k++) terang = morph(terang, w, h, false);
    for (let k = 0; k < 3; k++) terang = morph(terang, w, h, true);
    const { label, komp } = komponen(terang, w, h);
    if (!komp.length) return null;
    const besar = komp.reduce((a, b) => (b.area > a.area ? b : a));
    // area kertas = cembung (convex hull) komponen terang terbesar: biji di tepi kertas ikut masuk,
    // latar di luar kertas tidak
    const titik = [];
    for (let y = besar.y0; y < besar.y1; y++) {
      let kiri = -1, kanan = -1;
      for (let x = besar.x0; x < besar.x1; x++) if (label[y * w + x] === besar.id) { if (kiri < 0) kiri = x; kanan = x; }
      if (kiri >= 0) { titik.push([kiri, y]); if (kanan !== kiri) titik.push([kanan, y]); }
    }
    titik.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const silang = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const bawah = [], atas = [];
    for (const p of titik) { while (bawah.length >= 2 && silang(bawah[bawah.length - 2], bawah[bawah.length - 1], p) <= 0) bawah.pop(); bawah.push(p); }
    for (let i = titik.length - 1; i >= 0; i--) { const p = titik[i]; while (atas.length >= 2 && silang(atas[atas.length - 2], atas[atas.length - 1], p) <= 0) atas.pop(); atas.push(p); }
    const hull = bawah.slice(0, -1).concat(atas.slice(0, -1));
    let region = new Uint8Array(n), luas = 0;
    for (let y = 0; y < h; y++) {
      const xs = [];
      for (let i = 0; i < hull.length; i++) {
        const [x1, y1] = hull[i], [x2, y2] = hull[(i + 1) % hull.length];
        if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) xs.push(x1 + (y - y1) * (x2 - x1) / (y2 - y1));
      }
      if (xs.length < 2) continue;
      const lo = Math.max(0, Math.ceil(Math.min(...xs))), hi = Math.min(w - 1, Math.floor(Math.max(...xs)));
      for (let x = lo; x <= hi; x++) { region[y * w + x] = 1; luas++; }
    }
    if (luas < 0.2 * n) return null;
    // kikis sedikit dari tepi kertas (bayangan & tepi kertas)
    const kikis = Math.max(1, Math.round(0.004 * Math.max(w, h)));
    for (let k = 0; k < kikis; k++) region = morph(region, w, h, false);
    return region;
  }

  // ---------- 2) Pecah gumpalan berisi beberapa biji yang menempel ----------
  // Kikis gumpalan sampai terpisah jadi beberapa "inti", lalu tumbuhkan lagi tiap inti.
  function pecahGumpalan(c, label, w, medianLuas) {
    const bw = c.x1 - c.x0, bh = c.y1 - c.y0;
    const asli = new Uint8Array(bw * bh);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++)
      if (label[(y + c.y0) * w + x + c.x0] === c.id) asli[y * bw + x] = 1;
    // peta jarak (chamfer 3-4): tiap piksel = jarak ke tepi gumpalan
    const N = bw * bh, d = new Int32Array(N), BIG = 1 << 28;
    for (let i = 0; i < N; i++) d[i] = asli[i] ? BIG : 0;
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const i = y * bw + x; if (!d[i]) continue;
      let v = d[i];
      v = Math.min(v, x > 0 ? d[i - 1] + 3 : 3, y > 0 ? d[i - bw] + 3 : 3,
        (x > 0 && y > 0) ? d[i - bw - 1] + 4 : 4, (x < bw - 1 && y > 0) ? d[i - bw + 1] + 4 : 4);
      d[i] = v;
    }
    for (let y = bh - 1; y >= 0; y--) for (let x = bw - 1; x >= 0; x--) {
      const i = y * bw + x; if (!d[i]) continue;
      let v = d[i];
      v = Math.min(v, x < bw - 1 ? d[i + 1] + 3 : 3, y < bh - 1 ? d[i + bw] + 3 : 3,
        (x < bw - 1 && y < bh - 1) ? d[i + bw + 1] + 4 : 4, (x > 0 && y < bh - 1) ? d[i + bw - 1] + 4 : 4);
      d[i] = v;
    }
    // inti = puncak lokal peta jarak (pusat tiap biji)
    const R = Math.sqrt(medianLuas / Math.PI) * 3;      // jari-jari biji (satuan chamfer)
    const rr = Math.max(2, Math.round(Math.sqrt(medianLuas / Math.PI) * 0.7));
    const puncak = new Uint8Array(N);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const i = y * bw + x, v = d[i];
      if (v < 0.45 * R) continue;
      let maks = true;
      for (let yy = Math.max(0, y - rr); yy <= Math.min(bh - 1, y + rr) && maks; yy++)
        for (let xx = Math.max(0, x - rr); xx <= Math.min(bw - 1, x + rr); xx++)
          if (d[yy * bw + xx] > v) { maks = false; break; }
      if (maks) puncak[i] = 1;
    }
    let pm = puncak;
    for (let k = 0; k < Math.max(1, Math.round(rr / 3)); k++) {   // satukan piksel puncak yang berdekatan
      const o = new Uint8Array(N);
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
        const i = y * bw + x;
        if (pm[i] || (x > 0 && pm[i - 1]) || (x < bw - 1 && pm[i + 1]) || (y > 0 && pm[i - bw]) || (y < bh - 1 && pm[i + bw])) o[i] = asli[i];
      }
      pm = o;
    }
    const { label: lb, komp: inti } = komponen(pm, bw, bh);
    if (inti.length < 2) return null;
    const terbaik = { lb, inti };
    // tumbuhkan inti di dalam gumpalan asli (BFS bersamaan)
    const milik = new Int32Array(bw * bh), antri = new Int32Array(bw * bh);
    let kepala = 0, ekor = 0;
    const idInti = new Map(terbaik.inti.map((k, i) => [k.id, i + 1]));
    for (let i = 0; i < bw * bh; i++) {
      const v = idInti.get(terbaik.lb[i]);
      if (v) { milik[i] = v; antri[ekor++] = i; }
    }
    while (kepala < ekor) {
      const p = antri[kepala++], px = p % bw, py = (p - px) / bw;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = px + dx, yy = py + dy;
        if (xx < 0 || yy < 0 || xx >= bw || yy >= bh) continue;
        const q = yy * bw + xx;
        if (asli[q] && !milik[q]) { milik[q] = milik[p]; antri[ekor++] = q; }
      }
    }
    const bagian = terbaik.inti.map(() => ({ area: 0, x0: 1e9, y0: 1e9, x1: -1, y1: -1 }));
    for (let i = 0; i < bw * bh; i++) {
      const v = milik[i]; if (!v) continue;
      const b = bagian[v - 1], x = i % bw, y = (i - x) / bw;
      b.area++;
      if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x;
      if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y;
    }
    return bagian.map(b => ({ area: b.area, x0: b.x0 + c.x0, y0: b.y0 + c.y0, x1: b.x1 + 1 + c.x0, y1: b.y1 + 1 + c.y0 }));
  }

  // ---------- Pemotong biji ----------
  // rgba: Uint8ClampedArray (w*h*4) dari gambar yang sudah diperkecil (sisi terpanjang <= 1000 px)
  // return: daftar kotak {x0,y0,x1,y1,menempel} dalam koordinat gambar kecil
  function cariBiji(rgba, w, h, opsi) {
    const minRel = (opsi && opsi.minRel !== undefined) ? opsi.minRel : 0.25;
    const n = w * h;
    const gray = new Uint8Array(n), sat = new Uint8Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const r = rgba[j], g = rgba[j + 1], b = rgba[j + 2];
      gray[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      sat[i] = mx === 0 ? 0 : Math.round(255 * (mx - mn) / mx);
    }
    const blur = boxBlur5(gray, w, h);

    // 1) batasi ke area kertas; ambang biji dihitung dari piksel di dalam kertas saja
    let region = areaKertas(blur, sat, w, h);
    if (!region) { region = new Uint8Array(n); region.fill(1); }
    let jml = 0;
    for (let i = 0; i < n; i++) if (region[i]) jml++;
    const sub = new Uint8Array(jml);
    for (let i = 0, k = 0; i < n; i++) if (region[i]) sub[k++] = blur[i];
    const t = otsu(sub);
    const terangKertas = [];
    for (let i = 0; i < n; i += 7) if (region[i] && blur[i] > t) terangKertas.push(blur[i]);
    const kertasMed = terangKertas.length ? median(terangKertas) : 230;

    let mask = new Uint8Array(n);
    for (let i = 0; i < n; i++)
      mask[i] = region[i] && (blur[i] <= t || (sat[i] > 40 && blur[i] < kertasMed - 20)) ? 1 : 0;
    for (let k = 0; k < 2; k++) mask = morph(mask, w, h, false);  // open (buang bintik)
    for (let k = 0; k < 2; k++) mask = morph(mask, w, h, true);
    mask = morph(mask, w, h, true); mask = morph(mask, w, h, false); // close ringan (tidak menyatukan biji)

    // 2) komponen; buang yang menyentuh tepi foto atau terlalu kecil/besar
    const { label, komp } = komponen(mask, w, h);
    const kandidat = komp.filter(c => c.area > 0.0003 * n && c.area < 0.3 * n &&
      c.x0 > 0 && c.y0 > 0 && c.x1 < w && c.y1 < h);
    if (!kandidat.length) return [];
    const medianLuas = median(kandidat.map(c => c.area));
    // objek asli di atas kertas: sekelilingnya sebagian besar kertas putih
    const cincinPutih = (b) => {
      const mx = Math.max(3, Math.round(0.25 * (b.x1 - b.x0))), my = Math.max(3, Math.round(0.25 * (b.y1 - b.y0)));
      const X0 = Math.max(0, b.x0 - mx), Y0 = Math.max(0, b.y0 - my), X1 = Math.min(w, b.x1 + mx), Y1 = Math.min(h, b.y1 + my);
      let tot = 0, putih = 0;
      for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) {
        if (x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1) continue;
        const i = y * w + x;
        if (!region[i]) continue;          // di luar kertas tidak dihitung (biji di tepi kertas tetap aman)
        tot++;
        if (blur[i] > t && sat[i] < 70) putih++;
      }
      return tot ? putih / tot : 0;
    };

    // 3) pecah gumpalan yang jauh lebih besar dari biji biasa
    const hasil = [];
    for (const c of kandidat) {
      if (c.area < minRel * medianLuas) continue;
      if (cincinPutih(c) < 0.3) continue;
      if (c.area > 1.5 * medianLuas && kandidat.length > 3) {
        const bagian = pecahGumpalan(c, label, w, medianLuas);
        if (bagian) {
          for (const b of bagian) if (b.area >= minRel * medianLuas)
            hasil.push({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, menempel: b.area > 2.5 * medianLuas });
          continue;
        }
        // satu puncak saja = kemungkinan satu biji besar; tandai menempel hanya jika sangat besar
        hasil.push({ x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, menempel: c.area > 2.5 * medianLuas });
        continue;
      }
      hasil.push({ x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, menempel: false });
    }
    return hasil;
  }

  // ---------- Putihkan latar potongan (kembaran putihkan_latar() di notebook) ----------
  function median(arr) {
    const a = Array.from(arr).sort((x, y) => x - y), m = a.length;
    return m % 2 ? a[(m - 1) / 2] : (a[m / 2 - 1] + a[m / 2]) / 2;
  }
  function putihkanLatar(rgba, w, h) {
    if (w < 8 || h < 8) return;
    const R = [], G = [], B = [];
    const ambil = (x, y) => { const j = (y * w + x) * 4; R.push(rgba[j]); G.push(rgba[j + 1]); B.push(rgba[j + 2]); };
    for (let x = 0; x < w; x++) { ambil(x, 0); ambil(x, 1); ambil(x, h - 2); ambil(x, h - 1); }
    for (let y = 0; y < h; y++) { ambil(0, y); ambil(1, y); ambil(w - 2, y); ambil(w - 1, y); }
    const lr = median(R), lg = median(G), lb = median(B);
    const n = w * h, jarak = new Uint8Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const d = Math.sqrt((rgba[j] - lr) ** 2 + (rgba[j + 1] - lg) ** 2 + (rgba[j + 2] - lb) ** 2);
      jarak[i] = d > 255 ? 255 : Math.round(d);
    }
    const blur = boxBlur5(jarak, w, h);
    const t = Math.max(otsu(blur), 25);
    let mask = new Uint8Array(n);
    for (let i = 0; i < n; i++) mask[i] = blur[i] > t ? 1 : 0;
    mask = morph(mask, w, h, false); mask = morph(mask, w, h, true);                 // open
    mask = morph(mask, w, h, true); mask = morph(mask, w, h, true);                  // close x2
    mask = morph(mask, w, h, false); mask = morph(mask, w, h, false);
    // komponen terbesar
    const label = new Int32Array(n), stack = new Int32Array(n);
    let id = 0, terbaik = 0, luasTerbaik = 0;
    for (let s0 = 0; s0 < n; s0++) {
      if (!mask[s0] || label[s0]) continue;
      id++; let top = 0, luas = 0;
      stack[top++] = s0; label[s0] = id;
      while (top) {
        const p = stack[--top], px = p % w, py = (p - px) / w; luas++;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = py + dy; if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = px + dx; if (xx < 0 || xx >= w) continue;
            const q = yy * w + xx;
            if (mask[q] && !label[q]) { label[q] = id; stack[top++] = q; }
          }
        }
      }
      if (luas > luasTerbaik) { luasTerbaik = luas; terbaik = id; }
    }
    if (!terbaik) return;
    let keep = new Uint8Array(n);
    for (let i = 0; i < n; i++) keep[i] = label[i] === terbaik ? 1 : 0;
    keep = morph(keep, w, h, true);
    for (let i = 0, j = 0; i < n; i++, j += 4) if (!keep[i]) { rgba[j] = 255; rgba[j + 1] = 255; rgba[j + 2] = 255; }
  }

  // ---------- Rekap nilai cacat ----------
  // hitung: {kelas: jumlah}
  function rekap(hitung, beratSampel, jenis) {
    const baris = [];
    let total = 0;
    Object.entries(hitung).sort((a, b) => b[1] - a[1]).forEach(([k, jumlah]) => {
      const [nama, bobot] = INFO_KELAS[k] || [k, 0];
      const nilai = jumlah * bobot;
      total += nilai;
      baris.push({ kelas: k, nama, jumlah, bobot, nilai: Math.round(nilai * 100) / 100 });
    });
    const nilai300 = Math.round((beratSampel > 0 ? total * 300 / beratSampel : total) * 100) / 100;
    const jumlahBiji = Object.values(hitung).reduce((a, b) => a + b, 0);
    return { baris, nilai300, mutu: tentukanMutu(nilai300, jenis), jumlahBiji };
  }

  const VERSI = 'seg v3';
  const api = { VERSI, INFO_KELAS, BATAS_MUTU, tentukanMutu, otsu, cariBiji, putihkanLatar, rekap };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KopiSeg = api;
})(typeof window !== 'undefined' ? window : globalThis);

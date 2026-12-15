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

  // ---------- Pemotong biji: sama logikanya dengan potong_biji() di notebook ----------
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
    const t = otsu(blur);
    let mask = new Uint8Array(n);
    for (let i = 0; i < n; i++) mask[i] = (blur[i] <= t || sat[i] > 40) ? 1 : 0;
    for (let k = 0; k < 2; k++) mask = morph(mask, w, h, false);  // open
    for (let k = 0; k < 2; k++) mask = morph(mask, w, h, true);
    for (let k = 0; k < 2; k++) mask = morph(mask, w, h, true);   // close
    for (let k = 0; k < 2; k++) mask = morph(mask, w, h, false);

    // komponen terhubung (8 arah)
    const label = new Int32Array(n);
    const komp = [];
    const stack = new Int32Array(n);
    let id = 0;
    for (let s = 0; s < n; s++) {
      if (!mask[s] || label[s]) continue;
      id++;
      let top = 0, area = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
      stack[top++] = s; label[s] = id;
      while (top) {
        const p = stack[--top];
        const px = p % w, py = (p - px) / w;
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
      komp.push({ area, x0, y0, x1: x1 + 1, y1: y1 + 1 });
    }

    const kandidat = komp.filter(c => c.area > 0.0005 * n && c.area < 0.6 * n);
    if (!kandidat.length) return [];
    const luas = kandidat.map(c => c.area).sort((a, b) => a - b);
    const m = luas.length;
    const median = m % 2 ? luas[(m - 1) / 2] : (luas[m / 2 - 1] + luas[m / 2]) / 2;
    return kandidat
      .filter(c => c.area >= minRel * median)
      .map(c => ({ x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, menempel: c.area > 1.8 * median && kandidat.length > 3 }));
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

  const api = { INFO_KELAS, BATAS_MUTU, tentukanMutu, otsu, cariBiji, putihkanLatar, rekap };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KopiSeg = api;
})(typeof window !== 'undefined' ? window : globalThis);

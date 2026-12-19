/* KopiSNI.AI — web app (model ONNX dijalankan di browser) */
(() => {
  'use strict';
  const S = window.KopiSeg;
  const IMGSZ = 224;
  const MAKS_SISI = 1000;           // sisi terpanjang untuk pemotongan biji
  const PAD = 0.15;                 // ruang di sekitar biji (sama dengan notebook)
  const DAFTAR_MUTU = ['Mutu 1', 'Mutu 2', 'Mutu 3', 'Mutu 4', 'Mutu 4a', 'Mutu 4b', 'Mutu 5', 'Mutu 6'];
  const WARNA = { normal: '#2e9d4f', lainnya: '#8a8a8a', berjamur: '#b03ab0', ragu: '#8a8a8a' };
  const WARNA_CACAT = '#d93025';

  const $ = (id) => document.getElementById(id);
  let session = null, labels = null, files = [], hasilTerakhir = null;
  const ambang = () => Number(($('ambang') || {}).value || 0);
  const pakaiCoklat = () => !!($('pakai-coklat') || {}).checked;

  // ---------- simpan harga di browser (opsional) ----------
  const simpan = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* abaikan */ } },
  };

  // ---------- tabel harga ----------
  function buatTabelHarga() {
    const harga = simpan.get('kopisni_harga', {});
    const tbody = $('tabel-harga');
    tbody.innerHTML = '';
    DAFTAR_MUTU.forEach((m) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${m}</td><td><input type="number" min="0" step="500" inputmode="numeric" data-mutu="${m}" placeholder="0" value="${harga[m] || ''}"></td>`;
      tbody.appendChild(tr);
    });
    tbody.addEventListener('input', () => {
      const h = {};
      tbody.querySelectorAll('input').forEach((i) => { if (i.value) h[i.dataset.mutu] = Number(i.value); });
      simpan.set('kopisni_harga', h);
    });
  }
  function hargaUntuk(mutu) {
    const i = document.querySelector(`#tabel-harga input[data-mutu="${mutu}"]`);
    const v = i ? Number(i.value) : 0;
    return v > 0 ? v : null;
  }

  // ---------- model ----------
  async function muatModel() {
    const status = $('status-model');
    try {
      ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';
      labels = await (await fetch('model/labels.json')).json();
      const provider = ('gpu' in navigator) ? ['webgpu', 'wasm'] : ['wasm'];
      try {
        session = await ort.InferenceSession.create('model/model.onnx', { executionProviders: provider });
      } catch (e) {
        session = await ort.InferenceSession.create('model/model.onnx', { executionProviders: ['wasm'] });
      }
      status.textContent = `Model AI siap · ${labels.length} kelas · ${S.VERSI || 'seg v1'}`;
      status.className = 'status ok';
      perbaruiTombol();
      gridCacat(document.querySelector('#filter-cacat .aktif')?.dataset.f || 'semua');
    } catch (e) {
      console.error(e);
      status.textContent = 'Model gagal dimuat. Pastikan folder model/ berisi model.onnx dan labels.json.';
      status.className = 'status err';
    }
  }

  // ---------- gambar ----------
  function bacaGambar(file) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); res(img); };
      img.onerror = rej;
      img.src = url;
    });
  }

  function potongan(img, b, skala, gain) {
    const W = img.naturalWidth, H = img.naturalHeight;
    let x0 = b.x0 / skala, y0 = b.y0 / skala, x1 = b.x1 / skala, y1 = b.y1 / skala;
    const p = PAD * Math.max(x1 - x0, y1 - y0);
    x0 = Math.max(0, Math.floor(x0 - p)); y0 = Math.max(0, Math.floor(y0 - p));
    x1 = Math.min(W, Math.ceil(x1 + p)); y1 = Math.min(H, Math.ceil(y1 + p));
    const bw = x1 - x0, bh = y1 - y0, s = Math.max(bw, bh);
    const k = IMGSZ / s;
    const tw = Math.max(1, Math.round(bw * k)), th = Math.max(1, Math.round(bh * k));
    const t = document.createElement('canvas');
    t.width = tw; t.height = th;
    const tc = t.getContext('2d', { willReadFrequently: true });
    tc.imageSmoothingEnabled = true; tc.imageSmoothingQuality = 'high';
    tc.drawImage(img, x0, y0, bw, bh, 0, 0, tw, th);
    const potong = tc.getImageData(0, 0, tw, th);
    // koreksi warna: kertas dijadikan putih netral supaya warna biji tidak terpengaruh warna cahaya
    if (gain) {
      const d = potong.data;
      for (let j = 0; j < d.length; j += 4) {
        d[j] = Math.min(255, d[j] * gain[0]); d[j + 1] = Math.min(255, d[j + 1] * gain[1]); d[j + 2] = Math.min(255, d[j + 2] * gain[2]);
      }
    }
    // putihkan semua yang bukan biji ini (biji tetangga ikut terpotong kalau tidak dihapus)
    if (b.mask) {
      const mw = b.x1 - b.x0, mh = b.y1 - b.y0, r = 1, d = potong.data;
      const ada = (mx, my) => {
        for (let yy = Math.max(0, my - r); yy <= Math.min(mh - 1, my + r); yy++)
          for (let xx = Math.max(0, mx - r); xx <= Math.min(mw - 1, mx + r); xx++) if (b.mask[yy * mw + xx]) return true;
        return false;
      };
      for (let py = 0; py < th; py++) for (let px = 0; px < tw; px++) {
        const sx = Math.floor((x0 + (px + 0.5) / k) * skala) - b.x0, sy = Math.floor((y0 + (py + 0.5) / k) * skala) - b.y0;
        if (sx < -r || sy < -r || sx >= mw + r || sy >= mh + r || !ada(Math.min(mw - 1, Math.max(0, sx)), Math.min(mh - 1, Math.max(0, sy)))) {
          const j = (py * tw + px) * 4; d[j] = d[j + 1] = d[j + 2] = 255;
        }
      }
    }
    S.putihkanLatar(potong.data, tw, th);       // samakan dengan data latih: latar putih
    tc.putImageData(potong, 0, 0);
    const c = document.createElement('canvas');
    c.width = c.height = IMGSZ;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, IMGSZ, IMGSZ);
    ctx.drawImage(t, Math.floor((IMGSZ - tw) / 2), Math.floor((IMGSZ - th) / 2));
    return { data: ctx.getImageData(0, 0, IMGSZ, IMGSZ).data, kotak: [x0, y0, x1, y1] };
  }

  // warna rata-rata kertas putih (piksel terang & hampir tanpa warna) -> pengali tiap kanal
  const koreksiWarnaAktif = () => { const el = $('koreksi-warna'); return !el || el.checked; };
  function hitungGain(rgba) {
    const terang = [];
    for (let j = 0; j < rgba.length; j += 4 * 3) terang.push(rgba[j] + rgba[j + 1] + rgba[j + 2]);
    terang.sort((x, y) => x - y);
    const batas = terang[Math.floor(terang.length * 0.6)];
    const R = [], G = [], B = [];
    for (let j = 0; j < rgba.length; j += 4 * 3) {
      const r = rgba[j], g = rgba[j + 1], bl = rgba[j + 2], mx = Math.max(r, g, bl), mn = Math.min(r, g, bl);
      if (r + g + bl >= batas && mx > 90 && (mx - mn) < 0.3 * mx) { R.push(r); G.push(g); B.push(bl); }
    }
    if (R.length < 200) return null;
    const med = (v) => { v.sort((x, y) => x - y); return v[Math.floor(v.length / 2)]; };
    const target = 242, batasi = (x) => Math.max(0.6, Math.min(1.9, x));
    return [batasi(target / med(R)), batasi(target / med(G)), batasi(target / med(B))];
  }

  async function klasifikasi(rgba) {
    const n = IMGSZ * IMGSZ, t = new Float32Array(3 * n);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      t[i] = rgba[j] / 255; t[n + i] = rgba[j + 1] / 255; t[2 * n + i] = rgba[j + 2] / 255;
    }
    const feeds = {}; feeds[session.inputNames[0]] = new ort.Tensor('float32', t, [1, 3, IMGSZ, IMGSZ]);
    const out = await session.run(feeds);
    let p = Array.from(out[session.outputNames[0]].data);
    const jml = p.reduce((a, b) => a + b, 0);
    if (Math.abs(jml - 1) > 0.01) {      // jaga-jaga kalau keluaran belum softmax
      const mx = Math.max(...p); const e = p.map((v) => Math.exp(v - mx)); const s = e.reduce((a, b) => a + b, 0);
      p = e.map((v) => v / s);
    }
    // Opsi: biji coklat tidak dideteksi. Peluang kelas coklat dinolkan, lalu dipilih kelas terkuat berikutnya
    // (biji hitam yang tertebak coklat tetap bisa jatuh ke hitam, bukan otomatis normal).
    if (!pakaiCoklat()) {
      const ic = labels.indexOf('biji_coklat');
      if (ic >= 0) { p[ic] = 0; const s = p.reduce((a, b) => a + b, 0) || 1; p = p.map((v) => v / s); }
    }
    let top = 0; for (let i = 1; i < p.length; i++) if (p[i] > p[top]) top = i;
    return { kelas: labels[top], yakin: p[top] };
  }

  async function prosesFoto(file, onBiji) {
    const img = await bacaGambar(file);
    const W = img.naturalWidth, H = img.naturalHeight;
    const skala = Math.min(1, MAKS_SISI / Math.max(W, H));
    const c = document.createElement('canvas');
    c.width = Math.round(W * skala); c.height = Math.round(H * skala);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const dataKecil = ctx.getImageData(0, 0, c.width, c.height).data;
    const kotak = S.cariBiji(dataKecil, c.width, c.height);
    const gain = koreksiWarnaAktif() ? hitungGain(dataKecil) : null;

    const hasil = [];
    for (const b of kotak) {
      const pot = potongan(img, b, skala, gain);
      const k = await klasifikasi(pot.data);
      // biji cacat dengan keyakinan rendah tidak langsung dihitung: ditandai "ragu" untuk dicek manual
      const kelas = (k.kelas !== 'normal' && k.yakin < ambang()) ? 'ragu' : k.kelas;
      hasil.push({ kelas, tebakan: k.kelas, yakin: k.yakin, kotak: pot.kotak, menempel: b.menempel });
      onBiji();
    }

    // gambar hasil dengan kotak berwarna
    const vis = document.createElement('canvas');
    const vs = Math.min(1, 1400 / Math.max(W, H));
    vis.width = Math.round(W * vs); vis.height = Math.round(H * vs);
    const v = vis.getContext('2d');
    v.drawImage(img, 0, 0, vis.width, vis.height);
    const tebal = Math.max(2, Math.round(vis.width / 450));
    const huruf = Math.max(12, Math.round(vis.width / 55));
    v.lineWidth = tebal; v.font = `600 ${huruf}px system-ui, sans-serif`;
    hasil.forEach((h) => {
      const [x0, y0, x1, y1] = h.kotak.map((z) => z * vs);
      const w = WARNA[h.kelas] || WARNA_CACAT;
      v.strokeStyle = w; v.strokeRect(x0, y0, x1 - x0, y1 - y0);
      const teks = h.kelas === 'ragu' ? `${h.tebakan.replace(/_/g, ' ')}?` : h.kelas.replace(/_/g, ' ');
      const tw = v.measureText(teks).width + 8, th = huruf + 6;
      const ty = y0 - th < 0 ? y0 : y0 - th;
      v.fillStyle = w; v.fillRect(x0, ty, tw, th);
      v.fillStyle = '#fff'; v.fillText(teks, x0 + 4, ty + th - 5);
    });
    return { nama: file.name, hasil, kanvas: vis };
  }

  // ---------- alur analisis ----------
  async function analisis() {
    if (!session || !files.length) return;
    const tombol = $('tombol-analisis');
    tombol.disabled = true;
    $('hasil').hidden = true;
    const prog = $('progres'); prog.hidden = false;
    const bar = $('progres-bar'), teks = $('progres-teks');
    const mulai = performance.now();
    const hitung = {}, galeri = [];
    let ragu = 0, menempel = 0, biji = 0, tambahRagu = 0;
    try {
      for (let i = 0; i < files.length; i++) {
        teks.textContent = `Foto ${i + 1} dari ${files.length} · ${biji} biji dinilai`;
        const r = await prosesFoto(files[i], () => {
          biji++;
          if (biji % 5 === 0) teks.textContent = `Foto ${i + 1} dari ${files.length} · ${biji} biji dinilai`;
        });
        r.hasil.forEach((h) => {
          hitung[h.kelas] = (hitung[h.kelas] || 0) + 1;
          if (h.kelas === 'ragu') { ragu++; tambahRagu += (S.INFO_KELAS[h.tebakan] || [0, 0])[1]; }
          if (h.menempel) menempel++;
        });
        galeri.push(r);
        bar.style.width = `${((i + 1) / files.length) * 100}%`;
      }
      tampilkan(hitung, galeri, { ragu, tambahRagu, menempel, detik: (performance.now() - mulai) / 1000 });
    } catch (e) {
      console.error(e);
      alertKotak('Terjadi kesalahan saat memproses foto. Coba foto lain atau muat ulang halaman.');
    } finally {
      prog.hidden = true; bar.style.width = '0%';
      tombol.disabled = false;
    }
  }

  function alertKotak(pesan) {
    const el = $('pesan'); el.textContent = pesan; el.hidden = false;
  }

  // ---------- animasi angka ----------
  const kurangGerak = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function hitungNaik(el, akhir, opsi = {}) {
    const des = opsi.desimal ?? 0, akhiran = opsi.akhiran || '', durasi = kurangGerak ? 0 : (opsi.durasi || 1100);
    const tulis = (v) => { el.textContent = v.toLocaleString('id-ID', { minimumFractionDigits: des, maximumFractionDigits: des }) + akhiran; };
    if (!durasi) { tulis(akhir); return; }
    const mulai = performance.now();
    const langkah = (t) => {
      const p = Math.min(1, (t - mulai) / durasi), e = 1 - Math.pow(1 - p, 3);
      tulis(akhir * e);
      if (p < 1) requestAnimationFrame(langkah);
    };
    requestAnimationFrame(langkah);
  }

  // ---------- meteran mutu ----------
  const WARNA_MUTU = ['#4f8a3a', '#7ea343', '#b7b347', '#d9a13f', '#d98336', '#c95b2f', '#a8352a'];
  function meteran(el, jenis, nilai) {
    const batas = S.BATAS_MUTU[jenis], n = batas.length;
    const warna = n === 7 ? WARNA_MUTU : [WARNA_MUTU[0], WARNA_MUTU[1], WARNA_MUTU[2], WARNA_MUTU[4], WARNA_MUTU[5], WARNA_MUTU[6]];
    let idx = -1, posisi = 100;
    if (nilai !== null && nilai !== undefined) {
      for (let i = 0; i < n; i++) {
        const lo = i ? batas[i - 1][0] : 0, hi = batas[i][0];
        if (nilai <= hi) { idx = i; posisi = ((i + Math.max(0, Math.min(1, (nilai - lo) / (hi - lo)))) / n) * 100; break; }
      }
    }
    const label = batas.map(([b, m], i) => {
      const lo = i ? batas[i - 1][0] + 1 : 0;
      return `<div><b>${m.replace('Mutu ', '')}</b>${i ? `${lo}–${b}` : `≤${b}`}</div>`;
    }).join('');
    el.innerHTML = `<div class="meter-jalur">${batas.map((_, i) => `<span style="background:${warna[i]}" class="${i === idx ? 'kena' : ''}"></span>`).join('')}
      ${nilai !== null && nilai !== undefined ? '<i class="meter-penanda"></i>' : ''}</div><div class="meter-label">${label}</div>`;
    const pen = el.querySelector('.meter-penanda');
    if (pen) requestAnimationFrame(() => requestAnimationFrame(() => { pen.style.left = `${posisi}%`; }));
  }
  function jarakMutu(nilai, jenis) {
    const batas = S.BATAS_MUTU[jenis];
    for (let i = 0; i < batas.length; i++) {
      if (nilai <= batas[i][0]) {
        const sisa = Math.round((batas[i][0] - nilai) * 100) / 100;
        return i < batas.length - 1
          ? `Masih ada ruang ${sisa.toLocaleString('id-ID')} poin sebelum turun ke ${batas[i + 1][1]}.`
          : `Sudah di kelas mutu terendah; ${sisa.toLocaleString('id-ID')} poin lagi melewati batas Mutu 6.`;
      }
    }
    return 'Nilai cacat melewati batas Mutu 6 (di luar penggolongan SNI).';
  }

  // ---------- warna per jenis cacat (diagram) ----------
  const WARNA_JENIS = {
    biji_hitam: '#2f2119', biji_hitam_sebagian: '#5b3f2e', biji_hitam_pecah: '#7c5236', kopi_gelondong: '#b5523b',
    biji_coklat: '#c08a4a', kulit_kopi: '#d9a86a', biji_pecah: '#8e9a4a', biji_muda: '#b6c26b',
    berlubang_satu: '#6f8fa6', berlubang_banyak: '#3f6680', berjamur: '#8e4a9e',
  };
  const warnaJenis = (k) => WARNA_JENIS[k] || '#9a948b';

  function tampilkan(hitung, galeri, info) {
    const berat = Number($('berat').value) || 300;
    const jenis = document.querySelector('input[name="jenis"]:checked').value;
    const r = S.rekap(hitung, berat, jenis);
    hasilTerakhir = { r, galeri, info, berat, jenis, waktu: new Date() };

    $('mutu').textContent = r.mutu;
    hitungNaik($('nilai'), r.nilai300, { desimal: r.nilai300 % 1 ? 1 : 0 });
    $('jarak-mutu').textContent = r.jumlahBiji ? jarakMutu(r.nilai300, jenis) : '';
    meteran($('meter-hasil'), jenis, r.nilai300);
    $('ringkas').textContent = `${r.jumlahBiji} biji · ${galeri.length} foto · ${berat} g · ${jenis} · ${info.detik.toFixed(0)} detik`;
    const harga = hargaUntuk(r.mutu);
    $('harga').textContent = harga ? `💰 Estimasi harga: Rp ${harga.toLocaleString('id-ID')} / kg` : 'Isi harga per mutu (langkah 2) untuk melihat estimasi harga.';

    const catatan = [];
    if (!r.jumlahBiji) catatan.push('Tidak ada biji terdeteksi. Pastikan latar putih polos dan cahaya cukup.');
    if (hitung.berjamur) catatan.push(`⚠️ ${hitung.berjamur} biji berjamur terdeteksi: periksa bau kapang (syarat mutu umum SNI).`);
    if (info.menempel) catatan.push(`⚠️ ${info.menempel} potongan kemungkinan berisi biji menempel: sebar biji lebih renggang lalu foto ulang.`);
    if (info.ragu) {
      const atas = Math.round(((r.nilai300 * berat / 300) + info.tambahRagu) * 300 / berat * 100) / 100;
      const mutuAtas = S.tentukanMutu(atas, jenis);
      catatan.push(`🔍 ${info.ragu} biji ditandai abu-abu karena AI ragu (keyakinan < ${Math.round(ambang() * 100)}%) dan belum dihitung. ` +
        (mutuAtas !== r.mutu ? `Jika semuanya ternyata cacat, nilai bisa naik sampai ${atas.toLocaleString('id-ID')} (${mutuAtas}); cek biji abu-abu secara manual.`
                             : `Jika semuanya ternyata cacat, nilai menjadi ${atas.toLocaleString('id-ID')} dan mutu tetap ${r.mutu}.`));
    }
    // cek kewajaran jumlah biji terhadap berat (Robusta/Arabika ± 0,14–0,22 g per biji)
    const minBiji = Math.round(berat / 0.22), maksBiji = Math.round(berat / 0.14);
    if (r.jumlahBiji && r.jumlahBiji < 0.7 * minBiji)
      catatan.push(`📏 Terdeteksi ${r.jumlahBiji} biji, padahal ${berat} g biasanya berisi sekitar ${minBiji.toLocaleString('id-ID')}–${maksBiji.toLocaleString('id-ID')} biji. Pastikan semua biji sampel sudah difoto dan berat yang diisi sesuai timbangan.`);
    const ul = $('catatan'); ul.innerHTML = '';
    catatan.forEach((c) => { const li = document.createElement('li'); li.textContent = c; ul.appendChild(li); });

    // statistik
    const normal = hitung.normal || 0, cacat = r.jumlahBiji - normal;
    hitungNaik($('stat-biji'), r.jumlahBiji);
    hitungNaik($('stat-cacat'), cacat);
    hitungNaik($('stat-persen'), r.jumlahBiji ? (normal / r.jumlahBiji) * 100 : 0, { akhiran: '%' });

    // donat komposisi (berdasarkan nilai cacat; berjamur ditampilkan per biji)
    const bagian = r.baris.filter((b) => b.kelas !== 'normal' && (b.nilai > 0 || b.kelas === 'berjamur'));
    const totalNilai = bagian.reduce((a, b) => a + b.nilai, 0);
    const svg = $('donat');
    svg.querySelectorAll('.irisan').forEach((c) => c.remove());
    const K = 2 * Math.PI * 15.9;
    let offset = 0;
    bagian.filter((b) => b.nilai > 0).forEach((b) => {
      const pj = (b.nilai / totalNilai) * K;
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('class', 'irisan'); c.setAttribute('cx', 21); c.setAttribute('cy', 21); c.setAttribute('r', 15.9);
      c.setAttribute('fill', 'none'); c.setAttribute('stroke', warnaJenis(b.kelas)); c.setAttribute('stroke-width', 5);
      c.setAttribute('stroke-dasharray', `0 ${K}`); c.setAttribute('stroke-dashoffset', -offset);
      svg.appendChild(c);
      const akhir = `${Math.max(0, pj - 0.4)} ${K}`;
      requestAnimationFrame(() => requestAnimationFrame(() => c.setAttribute('stroke-dasharray', akhir)));
      offset += pj;
    });
    hitungNaik($('donat-angka'), r.nilai300, { desimal: r.nilai300 % 1 ? 1 : 0 });
    const lg = $('legenda-komposisi'); lg.innerHTML = '';
    if (!bagian.length) lg.innerHTML = '<li>🎉 Tidak ada biji cacat yang terdeteksi.</li>';
    bagian.forEach((b) => {
      const li = document.createElement('li');
      const persen = totalNilai ? Math.round((b.nilai / totalNilai) * 100) : 0;
      li.innerHTML = `<span><span class="titik" style="background:${warnaJenis(b.kelas)}"></span>${b.nama}</span>
        <em>${b.kelas === 'berjamur' ? `${b.jumlah} biji` : `${persen}%`}</em>`;
      lg.appendChild(li);
    });

    // tabel rincian dengan bilah mini
    const maksNilai = Math.max(0.0001, ...r.baris.map((b) => b.nilai));
    const tb = $('tabel-rincian'); tb.innerHTML = '';
    r.baris.forEach((b) => {
      const tr = document.createElement('tr');
      if (!b.bobot) tr.className = 'redup';
      const w = b.kelas === 'normal' ? WARNA.normal : (WARNA[b.kelas] || warnaJenis(b.kelas));
      tr.innerHTML = `<td><span class="titik" style="background:${w}"></span>${b.nama}
        ${b.nilai > 0 ? `<div class="minibar"><i style="background:${warnaJenis(b.kelas)}" data-w="${(b.nilai / maksNilai) * 100}"></i></div>` : ''}</td>
        <td class="ang">${b.jumlah}</td><td class="ang">${b.bobot}</td><td class="ang">${b.nilai}</td>`;
      tb.appendChild(tr);
    });
    requestAnimationFrame(() => requestAnimationFrame(() => tb.querySelectorAll('.minibar i').forEach((i) => { i.style.width = `${i.dataset.w}%`; })));

    const g = $('galeri'); g.innerHTML = '';
    galeri.forEach((f) => {
      const fig = document.createElement('figure');
      f.kanvas.className = 'gambar-hasil';
      f.kanvas.title = 'Ketuk untuk memperbesar';
      f.kanvas.addEventListener('click', () => {
        f.kanvas.toBlob((blob) => { if (blob) window.open(URL.createObjectURL(blob), '_blank'); }, 'image/jpeg', 0.92);
      });
      fig.appendChild(f.kanvas);
      const cap = document.createElement('figcaption');
      cap.textContent = `${f.nama} · ${f.hasil.length} biji`;
      fig.appendChild(cap);
      g.appendChild(fig);
    });

    $('pesan').hidden = true;
    $('hasil').hidden = false;
    $('hasil').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ---------- ekspor hasil (untuk tabel perbandingan uji lapangan) ----------
  function unduhCSV() {
    if (!hasilTerakhir) return;
    const { r, galeri, berat, jenis, waktu } = hasilTerakhir;
    const nama = ($('nama-sampel').value || 'sampel').trim();
    const baris = [['sampel', nama], ['waktu', waktu.toLocaleString('id-ID')], ['jenis', jenis], ['berat_g', berat],
      ['jumlah_biji', r.jumlahBiji], ['nilai_cacat_300g', r.nilai300], ['mutu', r.mutu], [],
      ['jenis_cacat', 'jumlah_biji', 'bobot', 'nilai']];
    r.baris.forEach((b) => baris.push([b.nama, b.jumlah, b.bobot, b.nilai]));
    baris.push([], ['foto', 'x0', 'y0', 'x1', 'y1', 'kelas', 'tebakan_ai', 'keyakinan']);
    galeri.forEach((f) => f.hasil.forEach((h) => baris.push([f.nama, ...h.kotak, h.kelas, h.tebakan, h.yakin.toFixed(3)])));
    const csv = baris.map((x) => x.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' }));
    a.download = `KopiSNI_${nama.replace(/[^A-Za-z0-9_-]+/g, '_')}.csv`;
    a.click();
  }
  async function salinRingkasan() {
    if (!hasilTerakhir) return;
    const { r, galeri, berat, jenis, info } = hasilTerakhir;
    const nama = ($('nama-sampel').value || 'Sampel').trim();
    const teks = [`KopiSNI.AI · ${nama}`, `${jenis} · ${berat} g · ${galeri.length} foto · ${r.jumlahBiji} biji`,
      `Nilai cacat (per 300 g): ${r.nilai300.toLocaleString('id-ID')} → ${r.mutu}`,
      ...r.baris.filter((b) => b.kelas !== 'normal').map((b) => `- ${b.nama}: ${b.jumlah} biji × ${b.bobot} = ${b.nilai}`),
      `Waktu analisis: ${info.detik.toFixed(0)} detik`].join('\n');
    try { await navigator.clipboard.writeText(teks); $('salin').textContent = '✓ Tersalin'; }
    catch (e) { window.prompt('Salin teks ini:', teks); }
    setTimeout(() => { $('salin').textContent = '📋 Salin ringkasan'; }, 1800);
  }

  // ---------- tab ----------
  function bukaTab(nama) {
    document.querySelectorAll('.tab-isi button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === nama)));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('aktif', p.id === `tab-${nama}`));
    const nav = document.querySelector('nav.tab');
    if (nav.getBoundingClientRect().top <= 0) window.scrollTo({ top: nav.offsetTop - 0, behavior: 'smooth' });
  }

  // ---------- panduan foto ----------
  function ilustrasi(svg, baik) {
    const rnd = (() => { let x = baik ? 7 : 3; return () => (x = (x * 9301 + 49297) % 233280) / 233280; })();
    let isi = baik
      ? '<rect width="200" height="130" fill="#fdfcf9"/>'
      : '<rect width="200" height="130" fill="#7d6a58"/><rect x="26" y="14" width="150" height="104" fill="#fdfcf9" transform="rotate(-4 100 66)"/>';
    const biji = (x, y) => {
      const a = rnd() * 180, c = ['#8a6347', '#a87c58', '#6f4e37', '#9b7352'][Math.floor(rnd() * 4)];
      return `<g transform="translate(${x} ${y}) rotate(${a})"><ellipse rx="7" ry="5" fill="${c}"/><path d="M-5 0.5 q5 -1.5 10 -1" stroke="#2f2119" stroke-width="1.1" fill="none"/></g>`;
    };
    if (baik) { for (let y = 16; y < 122; y += 21) for (let x = 16; x < 192; x += 22) isi += biji(x + (rnd() - .5) * 6, y + (rnd() - .5) * 6); }
    else {
      for (let i = 0; i < 60; i++) isi += biji(70 + rnd() * 70 + (i % 3) * 6, 40 + rnd() * 50);
      isi += '<path d="M150 112 l40 -30 M0 120 l30 -16" stroke="#5c4c3e" stroke-width="5" opacity=".5"/>';
      isi += '<ellipse cx="160" cy="40" rx="30" ry="16" fill="#3b2f25" opacity=".25"/>';
    }
    svg.innerHTML = isi;
  }
  function perbaruiCek() {
    const cek = document.querySelectorAll('#daftar-cek input'), n = cek.length;
    const k = Array.from(cek).filter((c) => c.checked).length;
    $('cincin-teks').textContent = `${k}/${n}`;
    $('cincin-isi').setAttribute('stroke-dashoffset', 106.8 * (1 - k / n));
    $('siap-teks').textContent = k === n ? '✅ Semua siap. Silakan mulai memotret!' : 'Centang tiap langkah saat sudah disiapkan.';
    simpan.set('kopisni_cek', Array.from(cek).map((c) => c.checked));
  }

  // ---------- edukasi SNI ----------
  const KELAS_AI_AWAL = ['normal', 'biji_hitam', 'biji_hitam_sebagian', 'biji_hitam_pecah', 'kopi_gelondong', 'biji_coklat',
    'kulit_kopi', 'biji_pecah', 'biji_muda', 'berlubang_satu', 'berlubang_banyak', 'berjamur'];
  const kelasAI = () => new Set(labels || KELAS_AI_AWAL);
  function tabelMutu() {
    const jenis = document.querySelector('input[name="jenis-edu"]:checked').value;
    const batas = S.BATAS_MUTU[jenis];
    $('tabel-mutu').innerHTML = batas.map(([b, m], i) =>
      `<tr><td><span class="titik" style="background:${(batas.length === 7 ? WARNA_MUTU : [WARNA_MUTU[0], WARNA_MUTU[1], WARNA_MUTU[2], WARNA_MUTU[4], WARNA_MUTU[5], WARNA_MUTU[6]])[i]}"></span>${m}</td>
       <td class="ang">${i ? `${batas[i - 1][0] + 1} – ${b}` : `maks. ${b}`}</td></tr>`).join('');
    meteran($('meter-edu'), jenis, null);
    simulasi();
  }
  function gridCacat(f = 'semua') {
    const ai = kelasAI();
    const daftar = Object.entries(S.INFO_KELAS).filter(([k, [, bobot]]) => k !== 'normal' && k !== 'lainnya' && (bobot > 0 || k === 'berjamur'))
      .sort((a, b) => b[1][1] - a[1][1]);
    const maks = 5;
    $('grid-cacat').innerHTML = daftar.filter(([k]) => f === 'semua' || (f === 'ai') === ai.has(k)).map(([k, [nama, bobot]]) => `
      <div class="k-cacat"><div class="atas"><b>${nama.replace(' (peringatan, tidak dihitung)', '')}</b><span class="bobot">${k === 'berjamur' ? '!' : bobot.toLocaleString('id-ID')}</span></div>
      <div class="minibar" style="max-width:none"><i style="width:${k === 'berjamur' ? 0 : Math.max(4, Math.sqrt(bobot / maks) * 100)}%;background:${warnaJenis(k)}"></i></div>
      <span class="lencana ${ai.has(k) ? 'ai' : 'manual'}">${ai.has(k) ? '🤖 Dikenali AI' : '👁️ Dicek manual'}</span>
      ${k === 'berjamur' ? '<small style="display:block;color:var(--redup);font-size:.78rem;margin-top:6px">Syarat umum: sampel tidak boleh berbau kapang.</small>' : ''}</div>`).join('');
  }
  const SIM = ['biji_hitam', 'biji_hitam_sebagian', 'biji_hitam_pecah', 'kopi_gelondong', 'biji_coklat', 'kulit_kopi', 'biji_pecah', 'biji_muda', 'berlubang_satu', 'berlubang_banyak'];
  function buatSimulator() {
    $('sim-grid').innerHTML = SIM.map((k) => {
      const [nama, bobot] = S.INFO_KELAS[k];
      return `<div class="sim-item"><label for="sim-${k}"><span>${nama}</span><em><span id="simv-${k}">0</span> biji × ${bobot.toLocaleString('id-ID')}</em></label>
        <input type="range" id="sim-${k}" data-k="${k}" min="0" max="${bobot >= 1 ? 40 : 80}" value="0"></div>`;
    }).join('');
    $('sim-grid').addEventListener('input', simulasi);
  }
  function simulasi() {
    const jenis = document.querySelector('input[name="jenis-edu"]:checked').value;
    const hitung = {};
    SIM.forEach((k) => { const v = Number($(`sim-${k}`).value); $(`simv-${k}`).textContent = v; if (v) hitung[k] = v; });
    const r = S.rekap(hitung, 300, jenis);
    $('sim-mutu').textContent = r.mutu;
    $('sim-nilai').textContent = r.nilai300.toLocaleString('id-ID');
    meteran($('meter-sim'), jenis, r.nilai300);
  }

  // ---------- input foto ----------
  function tambahFoto(list) {
    files = files.concat(Array.from(list).filter((f) => f.type.startsWith('image/')));
    perbaruiDaftar();
  }
  function perbaruiDaftar() {
    const el = $('daftar-foto');
    el.innerHTML = '';
    files.forEach((f, i) => {
      const li = document.createElement('li');
      const url = URL.createObjectURL(f);
      li.innerHTML = `<img src="${url}" alt=""><button type="button" aria-label="Hapus foto" data-i="${i}">×</button>`;
      li.querySelector('img').onload = () => URL.revokeObjectURL(url);
      el.appendChild(li);
    });
    $('jumlah-foto').textContent = files.length ? `${files.length} foto dipilih` : 'Belum ada foto';
    perbaruiTombol();
  }
  function perbaruiTombol() { $('tombol-analisis').disabled = !(session && files.length); }

  function init() {
    buatTabelHarga();
    $('input-kamera').addEventListener('change', (e) => { tambahFoto(e.target.files); e.target.value = ''; });
    $('input-galeri').addEventListener('change', (e) => { tambahFoto(e.target.files); e.target.value = ''; });
    $('daftar-foto').addEventListener('click', (e) => {
      const i = e.target.dataset && e.target.dataset.i;
      if (i !== undefined) { files.splice(Number(i), 1); perbaruiDaftar(); }
    });
    $('hapus-semua').addEventListener('click', () => { files = []; perbaruiDaftar(); $('hasil').hidden = true; });
    $('tombol-analisis').addEventListener('click', analisis);
    const zona = $('zona-foto');
    zona.addEventListener('dragover', (e) => { e.preventDefault(); zona.classList.add('drag'); });
    zona.addEventListener('dragleave', () => zona.classList.remove('drag'));
    zona.addEventListener('drop', (e) => { e.preventDefault(); zona.classList.remove('drag'); tambahFoto(e.dataTransfer.files); });
    // tab & tautan antar-tab
    document.querySelectorAll('.tab-isi button').forEach((b) => b.addEventListener('click', () => bukaTab(b.dataset.tab)));
    document.querySelectorAll('[data-ke]').forEach((b) => b.addEventListener('click', () => bukaTab(b.dataset.ke)));
    document.querySelectorAll('.chip-berat button').forEach((b) => b.addEventListener('click', () => { $('berat').value = b.dataset.berat; }));
    $('analisis-lagi').addEventListener('click', () => {
      files = []; perbaruiDaftar(); $('hasil').hidden = true;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    $('unduh-csv').addEventListener('click', unduhCSV);
    $('salin').addEventListener('click', salinRingkasan);
    $('koreksi-warna').checked = simpan.get('kopisni_wb', true);
    $('koreksi-warna').addEventListener('change', () => simpan.set('kopisni_wb', $('koreksi-warna').checked));
    if ($('pakai-coklat')) {
      $('pakai-coklat').checked = simpan.get('kopisni_coklat', 0) === 1;
      $('pakai-coklat').addEventListener('change', () => simpan.set('kopisni_coklat', $('pakai-coklat').checked ? 1 : 0));
    }
    $('ambang').value = simpan.get('kopisni_ambang2', 0);
    const tulisAmbang = () => { const v = Number($('ambang').value); $('ambang-teks').textContent = v ? `${Math.round(v * 100)}%` : 'Mati'; simpan.set('kopisni_ambang2', v); };
    $('ambang').addEventListener('input', tulisAmbang); tulisAmbang();
    // panduan
    ilustrasi($('ilus-baik'), true); ilustrasi($('ilus-buruk'), false);
    const tersimpan = simpan.get('kopisni_cek', []);
    document.querySelectorAll('#daftar-cek input').forEach((c, i) => { c.checked = !!tersimpan[i]; c.addEventListener('change', perbaruiCek); });
    perbaruiCek();
    // edukasi
    buatSimulator(); gridCacat(); tabelMutu();
    document.querySelectorAll('input[name="jenis-edu"]').forEach((r) => r.addEventListener('change', tabelMutu));
    $('filter-cacat').addEventListener('click', (e) => {
      const f = e.target.dataset && e.target.dataset.f; if (!f) return;
      $('filter-cacat').querySelectorAll('button').forEach((b) => b.classList.toggle('aktif', b === e.target));
      gridCacat(f);
    });

    perbaruiDaftar();
    muatModel();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  document.addEventListener('DOMContentLoaded', init);
})();

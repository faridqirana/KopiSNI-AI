/* KopiSNI.AI — web app (model ONNX dijalankan di browser) */
(() => {
  'use strict';
  const S = window.KopiSeg;
  const IMGSZ = 224;
  const MAKS_SISI = 1000;           // sisi terpanjang untuk pemotongan biji
  const PAD = 0.15;                 // ruang di sekitar biji (sama dengan notebook)
  const DAFTAR_MUTU = ['Mutu 1', 'Mutu 2', 'Mutu 3', 'Mutu 4', 'Mutu 4a', 'Mutu 4b', 'Mutu 5', 'Mutu 6'];
  const WARNA = { normal: '#2e9d4f', lainnya: '#8a8a8a', berjamur: '#b03ab0' };
  const WARNA_CACAT = '#d93025';

  const $ = (id) => document.getElementById(id);
  let session = null, labels = null, files = [];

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
      status.textContent = `Model siap · ${labels.length} kelas · ${S.VERSI || 'seg v1'}`;
      status.className = 'status ok';
      perbaruiTombol();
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

  function potongan(img, b, skala) {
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
    S.putihkanLatar(potong.data, tw, th);       // samakan dengan data latih: latar putih
    tc.putImageData(potong, 0, 0);
    const c = document.createElement('canvas');
    c.width = c.height = IMGSZ;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, IMGSZ, IMGSZ);
    ctx.drawImage(t, Math.floor((IMGSZ - tw) / 2), Math.floor((IMGSZ - th) / 2));
    return { data: ctx.getImageData(0, 0, IMGSZ, IMGSZ).data, kotak: [x0, y0, x1, y1] };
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
    const kotak = S.cariBiji(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);

    const hasil = [];
    for (const b of kotak) {
      const pot = potongan(img, b, skala);
      const k = await klasifikasi(pot.data);
      hasil.push({ ...k, kotak: pot.kotak, menempel: b.menempel });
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
      const teks = h.kelas.replace(/_/g, ' ');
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
    let ragu = 0, menempel = 0, biji = 0;
    try {
      for (let i = 0; i < files.length; i++) {
        teks.textContent = `Foto ${i + 1} dari ${files.length} · ${biji} biji dinilai`;
        const r = await prosesFoto(files[i], () => {
          biji++;
          if (biji % 5 === 0) teks.textContent = `Foto ${i + 1} dari ${files.length} · ${biji} biji dinilai`;
        });
        r.hasil.forEach((h) => {
          hitung[h.kelas] = (hitung[h.kelas] || 0) + 1;
          if (h.yakin < 0.5) ragu++;
          if (h.menempel) menempel++;
        });
        galeri.push(r);
        bar.style.width = `${((i + 1) / files.length) * 100}%`;
      }
      tampilkan(hitung, galeri, { ragu, menempel, detik: (performance.now() - mulai) / 1000 });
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

  function tampilkan(hitung, galeri, info) {
    const berat = Number($('berat').value) || 300;
    const jenis = document.querySelector('input[name="jenis"]:checked').value;
    const r = S.rekap(hitung, berat, jenis);

    $('mutu').textContent = r.mutu;
    $('nilai').textContent = r.nilai300.toLocaleString('id-ID');
    $('ringkas').textContent = `${r.jumlahBiji} biji · ${galeri.length} foto · ${berat} g · ${jenis} · ${info.detik.toFixed(0)} detik`;
    const harga = hargaUntuk(r.mutu);
    $('harga').textContent = harga ? `Estimasi harga: Rp ${harga.toLocaleString('id-ID')} / kg` : 'Isi harga per mutu untuk melihat estimasi harga.';

    const catatan = [];
    if (!r.jumlahBiji) catatan.push('Tidak ada biji terdeteksi. Pastikan latar putih polos dan cahaya cukup.');
    if (hitung.berjamur) catatan.push(`⚠️ ${hitung.berjamur} biji berjamur terdeteksi: periksa bau kapang (syarat mutu umum SNI).`);
    if (info.menempel) catatan.push(`⚠️ ${info.menempel} potongan kemungkinan berisi biji menempel: sebar biji lebih renggang lalu foto ulang.`);
    if (r.jumlahBiji && info.ragu / r.jumlahBiji > 0.2) catatan.push(`ℹ️ ${info.ragu} biji dinilai dengan keyakinan rendah: cek cahaya dan fokus foto.`);
    const ul = $('catatan'); ul.innerHTML = '';
    catatan.forEach((c) => { const li = document.createElement('li'); li.textContent = c; ul.appendChild(li); });

    const tb = $('tabel-rincian'); tb.innerHTML = '';
    r.baris.forEach((b) => {
      const tr = document.createElement('tr');
      if (!b.bobot) tr.className = 'redup';
      tr.innerHTML = `<td><span class="titik" style="background:${WARNA[b.kelas] || WARNA_CACAT}"></span>${b.nama}</td><td>${b.jumlah}</td><td>${b.bobot}</td><td>${b.nilai}</td>`;
      tb.appendChild(tr);
    });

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
    perbaruiDaftar();
    muatModel();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  document.addEventListener('DOMContentLoaded', init);
})();

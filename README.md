# KopiSNI.AI

Grading mutu biji kopi hijau otomatis dari foto, berdasarkan sistem nilai cacat **SNI 01-2907-2008**.
Model AI (YOLOv8 klasifikasi, 13 kelas) berjalan langsung di browser — tidak perlu server.

## Isi folder

| File | Fungsi |
|---|---|
| `index.html` | Tampilan aplikasi |
| `app.js` | Alur foto → potong biji → klasifikasi → nilai cacat → mutu |
| `seg.js` | Pemotong biji otomatis + tabel bobot SNI (Tabel 6 & 7) |
| `sw.js`, `manifest.webmanifest`, `icons/` | Supaya bisa di-install di HP dan dibuka tanpa internet |
| `model/model.onnx` | Model AI (hasil ekspor dari Colab) — **ditambahkan sendiri** |
| `model/labels.json` | Nama 13 kelas (hasil ekspor dari Colab) — **ditambahkan sendiri** |

## Cara pakai

1. Sebar 50–100 biji di atas kertas putih polos, tidak menempel.
2. Foto tegak lurus dari atas, cahaya terang merata, tanpa flash. Ulangi sampai seluruh sampel terfoto.
3. Buka aplikasi → masukkan semua foto → isi berat sampel dan jenis kopi → **Analisis mutu**.

Catatan: alat ini untuk pra-pemeriksaan mutu, bukan pengganti uji resmi.

## Sumber data

- GCB Defect Detection (Roboflow Universe, CC BY 4.0)
- USK-COFFEE Dataset (Febriana dkk., IEEE CyberneticsCom 2022, BY-NC-SA 4.0)
- SNI 01-2907-2008 Biji Kopi (BSN)

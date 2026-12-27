---
name: crootss
description: Membuat atau mengubah presentasi 3D di browser dengan crootss (HTML + CSS 3D, tanpa build). Pakai saat diminta membuat slide, deck, atau presentasi 3D/zoom berbasis web, atau saat proyek memuat crootss, croot.js, atau atribut data-croot-*.
---

# Membuat deck crootss

Baca https://crootss.if.co.id/llms.txt lebih dulu: isinya daftar atribut, class tema, dan versi CDN terbaru. Salin nomor versi dari sana; jangan menebak dan jangan memakai `@latest`.

## Langkah

1. **Tentukan ceritanya.** Tulis satu kalimat pesan utama dan daftar slide; satu gagasan per slide. Data dan kutipan hanya dari pengguna atau sumber yang bisa ditunjuk.
2. **Pilih susunan.**
   - Materi yang bercabang (kuliah, sidang, proposal): big picture. Satu node berisi diagram seluruh isi, didaftarkan dengan `data-croot-overview="#id"`. Untuk concept map pakai `tools/peta.py`, jangan menghitung koordinat sendiri.
   - Cerita berurutan atau peluncuran produk: `data-croot-layout="ring"` (5–12 slide), `tunnel`, `stairs`, atau `helix`.
3. **Buat tiga file terpisah**: `index.html`, `deck.css`, `deck.js`. Tanpa `<style>`, `style=""`, `onclick`, npm, atau build.
4. **Pakai tema** (`poster`, `gelap`, `minimal`) dan class layoutnya (`cover`, `split`, `center`, `cols`, `flow`, `timeline`, `layers`, `matrix`). Warna slide lewat `t-1` … `t-8`.
5. **Isi bertahap** dengan `data-croot-fragment` hanya bila urutannya penting.
6. **Catatan pembicara** di setiap slide: `<aside class="croot-notes">`. Tulis `data-croot-duration` (menit) di root.

## Kerangka

```html
<main class="croot-viewport" data-croot data-croot-layout="ring" data-croot-duration="10">
  <div class="croot-stage">
    <section class="croot-node slide cover t-1" id="mulai" data-croot-step="1">
      <h1>Judul</h1>
      <p class="lead">Satu kalimat pesan utama.</p>
      <aside class="croot-notes"><p>Sapa penonton.</p></aside>
    </section>
    <section class="croot-node slide split t-2" id="masalah" data-croot-step="2">
      <div><h2>Masalahnya</h2><p class="sub">…</p></div>
      <ol class="layers"><li data-croot-fragment><b>…</b></li></ol>
    </section>
  </div>
</main>
```

## Model 3D

Muat `croot-model.min.js`, letakkan `<model-viewer src="x.glb" alt="…">`, lalu tulis sudut pandang di fragmen dengan `data-croot-view`. Tanyakan berkas `.glb` kepada pengguna atau pakai model yang lisensinya jelas. Jangan membuat grafik angka dalam 3D.

## Periksa sebelum selesai

- Sajikan lewat server lokal (`python3 -m http.server 8080`); `file://` tidak bisa memuat ES module.
- Pasang `data-croot-debug` sementara, atau jalankan `document.querySelector('[data-croot]').croot.checkOverflow()`: hasilnya harus kosong di lebar 1280 dan 390 px. Lalu hapus atribut debug.
- Lewati semua langkah dengan `→`, lalu `Esc`. Console harus bersih.
- PDF: `python3 pdf.py folder hasil.pdf`. Tanpa internet: `python3 luring.py folder`. Keduanya di https://github.com/crootss/crootss/tree/main/tools.

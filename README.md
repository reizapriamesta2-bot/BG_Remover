# BG Remover Studio

Aplikasi desktop *offline-first* untuk menghapus latar belakang gambar (*background removal*) berbasis AI lokal dan melakukan penyuntingan gambar esensial. Dibangun dengan **Tauri v2**, **Rust**, **ONNX Runtime (`ort`)**, dan **React + TypeScript**.

Seluruh pemrosesan gambar dijalankan 100% di komputer pengguna — tanpa unggah berkas ke server eksternal, tanpa biaya API, tanpa *watermark*, dan tanpa batasan resolusi ekspor.

---

## Download Installer (Siap Pakai)

Tidak perlu install Node.js, Rust, atau melakukan *build* sendiri. Unduh versi terbaru langsung dari halaman **GitHub Releases**:

- **Link Download Terbaru:** [`https://github.com/<username>/<repo-name>/releases/latest`](https://github.com/<username>/<repo-name>/releases/latest) *(ganti `<username>/<repo-name>` dengan URL repository GitHub Anda)*

| Sistem Operasi | Berkas Installer | Keterangan |
| :--- | :--- | :--- |
| **Windows 10 / 11** | `*-setup.exe` / `*.msi` | Disarankan pilih `*-setup.exe` (NSIS) |
| **macOS (Apple Silicon & Intel)** | `*.dmg` | Pilih `aarch64` (M1–M4) atau `x64` (Intel) |
| **Linux** | `*.AppImage` / `*.deb` | `AppImage` portabel atau paket `.deb` untuk Ubuntu/Debian |

> **Catatan Pemula:** Setelah terpasang, aplikasi **langsung siap dipakai** dengan **Mode Tanpa AI (0 MB)** tanpa *download* model atau API key. Pada Windows, jika muncul peringatan SmartScreen karena installer *open-source* belum bertanda tangan sertifikat berbayar, klik **More info → Run anyway**.

---

## Fitur Utama

- **4 Pilihan Engine Hapus Latar Belakang (Non-Destruktif):**
  - **Tanpa AI — Classic CV (0 MB, Instan, Offline)** — Murni Rust tanpa *download* model dan tanpa API key. Mendukung **Auto Border Flood Fill** (*Magic Wand* untuk foto produk latar putih/polos) dan **Chroma Key** (*green screen* / warna solid termasuk lubang dalam objek) lengkap dengan kontrol *Tolerance* & *Softness*.
  - **AI Lokal — Fast Mode (`U²-Netp`, ~4,4 MB)** — Cepat di CPU standar, cocok untuk foto produk, ikon, dan *batch processing* 100% offline.
  - **AI Lokal — High Quality (`RMBG-1.4`, ~168 MB)** — Presisi tinggi untuk potret manusia, helaian rambut, kaca transparan, dan latar kompleks 100% offline.
  - **Cloud AI — Google Gemini API (BYOK)** — Opsional bagi pengguna yang memiliki API Key **Google AI Studio** (`gemini-3.8-flash`, `gemini-3.7-flash`, `gemini-3.5-flash-lite`, dll.). Menggunakan *native segmentation mask* non-destruktif sehingga piksel asli subjek tidak berubah, mendukung **Prompt Target Objek** (mis. *"hanya botol kanan"*). Key dimasukkan langsung oleh pengguna (tidak ditanam di kode/Git).
- **Tab Interaktif "Panduan & AI" (Ramah Pemula)** — Berisi *Live Diagnostic Card*, bantuan interaktif pilih mode (*"Saya bingung pilih mode mana?"*), tutorial lengkap penggunaan **Tanpa AI**, kamus mini istilah awam, form & tes koneksi Gemini API Key, import model `.onnx` manual, serta tombol buka folder model.
- **Interactive Canvas & Touch-Up Manual** — Pratinjau perbandingan *before/after* (*split slider*), *zoom/pan* halus, serta kuas manual **Erase** & **Restore** non-destruktif pada *alpha mask* dengan riwayat *undo/redo*.
- **Proxy Preview untuk Gambar 4K+** — Kanvas interaktif menggunakan skala *proxy* agar sapuan kuas tetap responsif 60 FPS, lalu perubahan *mask* diterapkan ke resolusi penuh asli saat ekspor.
- **Penyuntingan Gambar Dasar** — Ganti latar belakang (transparan, warna solid, gradien kustom, atau gambar kustom), *crop* (bebas atau rasio preset), *resize* dengan kunci rasio aspek, *edge feathering* (0–10 px), serta ekspor ke **PNG**, **WebP**, atau **JPG** dengan kontrol kualitas.
- **Batch Processing** — Antrekan banyak berkas atau satu folder sekaligus dengan pelaporan progres *real-time*, pemrosesan paralel *multi-core* (`rayon`), *caching* sesi ONNX tunggal di memori, dan tombol pembatalan aman (`AtomicBool`).
- **Model Manager (Download Otomatis / Import Manual)** — Mengunduh bobot model AI ke direktori lokal (`app_data_dir/models/`) atau *import* berkas `.onnx` secara manual untuk PC offline, lengkap dengan verifikasi checksum **SHA-256**.
- **Tema Gelap & Terang** — Antarmuka studio responsif yang mendukung *dark mode* dan *light mode*.

---

## Arsitektur Sistem

Sistem menerapkan pola **Hybrid Processing**: interaksi antarmuka dan manipulasi *canvas* berjalan di *Frontend* React/TypeScript, sedangkan inferensi AI, pengolahan piksel resolusi tinggi, dan pemrosesan *batch* didelegasikan ke *Backend* Rust.

```text
+-----------------------------------------------------------------------+
|                    FRONTEND (Webview - React/TS)                      |
| +------------------+ +---------------------+ +----------------------+ |
| | Interactive      | | Touch-Up Brush &    | | Batch Queue &        | |
| | Before/After UI  | | BG Replacement UI   | | Model Manager UI     | |
| +--------+---------+ +----------+----------+ +----------+-----------+ |
|          +----------------------+-----------------------+             |
|                     [ Zustand Store & Undo/Redo ]                     |
+-----------------------------------+-----------------------------------+
                                    | Tauri IPC (invoke / events / asset://)
+-----------------------------------v-----------------------------------+
|                      BACKEND (Tauri Core - Rust)                      |
| +------------------+ +---------------------+ +----------------------+ |
| | ONNX Inference   | | Image & Mask Engine | | Batch Worker         | |
| | (ort + GPU/CPU)  | | (image + resize)    | | (rayon + AtomicBool) | |
| +--------+---------+ +----------+----------+ +----------+-----------+ |
+----------|----------------------|-----------------------|-------------+
           v                      v                       v
  [ app_data_dir/models ]  [ Local Input Images ]  [ Output Folder ]
```

### Tech Stack

| Layer | Teknologi |
| :--- | :--- |
| App Shell & Backend | Tauri v2 (Rust) |
| Frontend Framework | React 19 + TypeScript + Vite |
| Styling & State | Tailwind CSS v4 + Zustand |
| Canvas Editor | HTML5 Canvas (60 FPS, *proxy preview* 4K+) |
| AI Inference Engine | `ort` (ONNX Runtime Rust — DirectML / CoreML / CUDA / CPU) |
| Image Processing | `image`, `fast_image_resize`, `rayon` |

---

## Panduan Menjalankan dari 0 sampai Jalan

### 1. Prasyarat Sistem

Pastikan perangkat Anda sudah memasang **Node.js**, **Rust**, dan dependensi sistem sesuai sistem operasi:

#### Prasyarat Umum (Semua OS)
- **Git** — [git-scm.com](https://git-scm.com/)
- **Node.js (v20 LTS atau lebih baru)** & npm — [nodejs.org](https://nodejs.org/)
- **Rust Toolchain (`rustup` & Cargo)** — [rustup.rs](https://rustup.rs/)
  ```bash
  # Verifikasi instalasi
  node -v
  npm -v
  rustc --version
  cargo --version
  ```

#### Dependensi Khusus per OS

- **Windows 10 / 11**
  1. Pasang **Visual Studio Build Tools 2022** (atau Visual Studio Community) dan centang *workload* **"Desktop development with C++"**.
  2. Pastikan **Microsoft Edge WebView2 Runtime** terpasang (sudah bawaan di Windows 11; pengguna Windows 10 dapat mengunduhnya dari [situs resmi Microsoft](https://developer.microsoft.com/en-us/microsoft-edge/webview2/)).

- **macOS**
  ```bash
  xcode-select --install
  ```

- **Linux (Ubuntu / Debian)**
  ```bash
  sudo apt update
  sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
    libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
  ```

- **Linux (Fedora)**
  ```bash
  sudo dnf install -y webkit2gtk4.1-devel openssl-devel curl wget file \
    libappindicator-gtk3-devel librsvg2-devel libxdo-devel
  ```

---

### 2. Clone Repository

```bash
git clone https://github.com/<username>/<repo-name>.git
cd <repo-name>
```

> Ganti `<username>/<repo-name>` dengan URL repository GitHub Anda.

---

### 3. Install Dependencies Frontend & Tauri CLI

```bash
npm install
```

Perintah ini memasang React, Tailwind CSS, Zustand, `@tauri-apps/api`, plugin Tauri (`dialog`, `fs`), serta `@tauri-apps/cli`.

---

### 4. Jalankan Mode Development

```bash
npm run tauri dev
```

> **Catatan pertama kali menjalankan:** Kompilasi Rust pertama kali membutuhkan waktu beberapa menit karena Cargo akan mengunduh crate dependensi dan *binary* ONNX Runtime (`ort`) sesuai sistem operasi Anda. Proses *build* berikutnya akan jauh lebih cepat berkat *cache* lokal.

---

### 5. First Launch — Pakai Tanpa AI, Model Lokal ONNX, atau Gemini API Key

Aplikasi **langsung bisa dipakai tanpa download apa pun** menggunakan mode **Tanpa AI (Classic CV)** (*Flood Fill* / *Chroma Key*) untuk latar polos atau *green screen*.

Untuk foto kompleks, buka tab **Panduan & AI** di dalam aplikasi atau klik tombol **Models**:

1. **AI Lokal Offline (Gratis, Tanpa API Key):**
   - **Fast Mode (`u2netp.onnx`)** — ~4,4 MB (disarankan untuk mulai cepat & *batch* foto produk)
   - **High Quality (`rmbg-1.4.onnx`)** — ~168 MB (disarankan untuk potret rambut & objek kompleks)
   - Klik **Unduh** (atau **Import `.onnx`** jika membawa berkas dari PC lain). Aplikasi memvalidasi checksum **SHA-256** secara otomatis.
2. **Google Gemini API Key (BYOK — Opsional):**
   - Buat API Key di [Google AI Studio](https://aistudio.google.com/apikey).
   - Masukkan di tab **Panduan & AI → Konfigurasi Google Gemini API Key**, klik **Test Connection**, lalu **Simpan Pengaturan**.
   - Key **tidak pernah ditanam** di kode sumber / Git dan hanya disimpan lokal di `app_data_dir/config/ai_settings.json` (dikirim via header `x-goog-api-key`).

Lokasi penyimpanan model lokal per OS:
- **Windows:** `%APPDATA%\com.bgremover.studio\models\`
- **macOS:** `~/Library/Application Support/com.bgremover.studio/models/`
- **Linux:** `~/.local/share/com.bgremover.studio/models/`

> **Catatan Git:** Berkas `*.onnx` sudah dikecualikan di `.gitignore` sehingga bobot model tidak akan pernah ikut ter-*commit* ke repository.

---

## Build Installer Produksi

Untuk membuat *installer* aplikasi (*native bundle*) sesuai OS Anda:

```bash
npm run tauri build
```

Berkas hasil *build* akan tersedia di `src-tauri/target/release/bundle/`:
- **Windows:** `.msi` dan `.exe` (NSIS)
- **macOS:** `.dmg` dan `.app`
- **Linux:** `.AppImage` dan `.deb`

### Rilis Otomatis via GitHub Actions

Repository ini dilengkapi workflow [`.github/workflows/release.yml`](.github/workflows/release.yml) yang otomatis membangun installer untuk **Windows**, **macOS (Apple Silicon & Intel)**, dan **Linux** lalu langsung mempublikasikannya otomatis ke **GitHub Releases** (`releaseDraft: false`):

```bash
git tag v1.0.0
git push origin v1.0.0
```

Anda juga dapat menjalankannya secara manual dari tab **Actions → Release Installers → Run workflow** di GitHub.

### Opsi Akselerasi GPU CUDA (Linux)

Jika Anda menggunakan GPU NVIDIA di Linux dengan CUDA Toolkit terpasang:

```bash
npm run tauri build -- --features cuda
```

### Pengecekan TypeScript & Unit Test Rust

```bash
# Pengecekan tipe TypeScript & build frontend
npm run build

# Menjalankan unit test backend Rust (preprocessing, mask, compositing, serialization)
cd src-tauri && cargo test
```

---

## Struktur Direktori Proyek

```text
.
├── src/                          # Frontend (React + TypeScript)
│   ├── components/
│   │   ├── canvas/               # EditorCanvas, BeforeAfterSlider, BrushTool
│   │   ├── controls/             # BgPicker, ExportPanel, ModelSelector
│   │   └── batch/                # BatchQueueList, ProgressModal
│   ├── lib/
│   │   └── tauri-api.ts          # Typed wrapper invoke(), listen() & convertFileSrc()
│   ├── store/
│   │   └── useEditorStore.ts     # Zustand state + riwayat undo/redo alpha mask
│   ├── types/
│   │   └── editor.ts             # Interface TypeScript sinkron dengan struct Rust
│   ├── App.tsx                   # Layout utama, shortcut keyboard & event listener
│   ├── index.css                 # Konfigurasi Tailwind CSS v4 & utility checkerboard
│   └── main.tsx                  # Entry point React
├── src-tauri/                    # Backend (Rust + Tauri v2)
│   ├── Cargo.toml                # Dependensi Rust (tauri, ort, image, fast_image_resize, rayon)
│   ├── tauri.conf.json           # Konfigurasi window, CSP & scoped asset protocol
│   ├── capabilities/
│   │   └── default.json          # Scoped permission dialog & filesystem Tauri v2
│   ├── icons/                    # Ikon aplikasi multi-platform
│   └── src/
│       ├── main.rs               # Entry point binary
│       ├── lib.rs                # Registrasi plugin, state, handler & cleanup on exit
│       ├── models.rs             # Struct Rust (Serde) sinkron dengan TypeScript
│       ├── ai/
│       │   ├── session.rs        # Loader & cache sesi ONNX Runtime (DirectML/CoreML/CUDA/CPU)
│       │   └── preprocess.rs     # EXIF orient, NCHW tensor, post-processing, feather & composite
│       └── commands/
│           ├── single.rs         # open_images, remove_background, export_edited_image
│           ├── batch.rs          # run_batch_remove_bg & cancel_batch
│           └── models.rs         # check_model_status & download_model (SHA-256)
├── .gitignore
├── LICENSE
├── package.json
├── tsconfig.json
├── vite.config.ts
└── README.md
```

---

## Pintasan Keyboard (Editor)

| Pintasan | Aksi |
| :--- | :--- |
| `V` | Tool *Select* |
| `H` / `Space + Drag` | Tool *Pan* (geser kanvas) |
| `E` | Kuas **Erase** (hapus area *mask*) |
| `R` | Kuas **Restore** (pulihkan area gambar asli) |
| `C` | Tool **Crop** |
| `B` | Aktifkan / sembunyikan *Before/After Split Slider* |
| `[` / `]` | Perkecil / perbesar ukuran kuas |
| `Scroll Mouse` | *Zoom* masuk / keluar |
| `0` | *Fit* gambar ke layar |
| `Ctrl+Z` / `Cmd+Z` | *Undo* sapuan kuas |
| `Ctrl+Y` / `Ctrl+Shift+Z` | *Redo* sapuan kuas |

---

## Keamanan & Privasi

- **100% Pemrosesan Lokal:** Tidak ada gambar pengguna yang dikirim ke internet. Koneksi keluar hanya terjadi saat Anda mengunduh model di **Model Manager**.
- **Scoped File Access:** Menggunakan kapabilitas Tauri v2 (`tauri-plugin-dialog` dan `tauri-plugin-fs`) serta *asset protocol scope* dinamis sehingga aplikasi hanya membaca berkas yang dipilih pengguna, `app_data_dir/models/`, dan folder *mask* sementara aplikasi.
- **Pembersihan Temporary Cache Otomatis:** Berkas *alpha mask* sementara di direktori *temp* OS dihapus otomatis saat membuka gambar baru atau menutup aplikasi.

---

## Troubleshooting

- **Error `Cannot read properties of undefined (reading 'transformCallback')` di browser:**
  Terjadi jika Anda membuka `http://localhost:1420` langsung di browser biasa (di luar window Tauri). Kini aplikasi menampilkan banner **Browser Preview Mode** tanpa crash — jalankan `npm run tauri dev` untuk membuka aplikasi desktop penuh.
- **Bagian objek ikut terhapus di Mode Tanpa AI (Classic CV):**
  Turunkan slider **Tolerance**, pastikan metode berada pada **Flood Fill** (bukan *Chroma Key*), atau pulihkan area yang terhapus menggunakan **Kuas Restore (`R`)**.
- **Error `HTTP 429` pada mode Gemini AI:**
  Kuota/rate limit API Key Gemini sedang penuh sementara. Tunggu beberapa saat atau beralih ke **AI Lokal** / **Tanpa AI**.
- **Error `link.exe not found` atau MSVC error di Windows:**
  Pastikan *Visual Studio Build Tools 2022* telah dipasang dengan opsi **Desktop development with C++** dan Windows 10/11 SDK, lalu buka ulang terminal.
- **Layar putih / WebView2 gagal terbuka di Windows 10:**
  Pasang **Microsoft Edge WebView2 Evergreen Runtime** dari situs resmi Microsoft.
- **Error `SHA-256 verification failed` saat mengunduh model:**
  Berkas yang korup/tidak lengkap otomatis dihapus. Periksa koneksi internet atau *proxy*, lalu klik **Download** kembali.
- **Inferensi berjalan di CPU padahal memiliki GPU:**
  Aplikasi otomatis melakukan *fallback* aman ke CPU apabila driver GPU/DirectML/CoreML tidak tersedia atau tidak mendukung operasi tertentu. Pastikan driver GPU Anda sudah diperbarui.
- **Peringatan `403` saat menampilkan gambar lokal:**
  Pastikan berkas dibuka melalui tombol **Open Image** / **Add Files** / **Add Folder** di dalam aplikasi agar path terdaftar pada *asset protocol scope*.

---

## Kredit Model Open-Source

Model AI tidak dibundel di dalam repository ini dan diunduh langsung dari sumber resminya saat *first launch*:

- **U²-Netp (`u2netp.onnx`)** — Xuebin Qin et al. (via rilis [`danielgatis/rembg`](https://github.com/danielgatis/rembg))
- **RMBG-1.4 (`model.onnx`)** — [`briaai/RMBG-1.4`](https://huggingface.co/briaai/RMBG-1.4) (periksa ketentuan lisensi resmi BRIA AI untuk penggunaan komersial)

---

## Lisensi

Kode sumber proyek ini dirilis di bawah lisensi [MIT](LICENSE).

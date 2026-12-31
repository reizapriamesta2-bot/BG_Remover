# Changelog

## 1.1.0

### What's New
- **Mode Tanpa AI (Classic CV) ditingkatkan:** Menambahkan preset warna **Pink/Magenta (`#FF00FF`)** (otomatis mengaktifkan *Chroma Key* bersama preset Hijau & Biru) dan slider **Kikis Tepi (`0–3 px`)** untuk menghilangkan *halo* / sisa tepi pada *sprite sheet* maupun *green screen*.
- **Magic Wand Erase (`W`) di Kanvas:** Alat klik baru untuk menghapus sisa warna latar secara instan — mendukung mode **1 Area** (lubang tertutup seperti dalam busur/sela objek) dan **Semua Warna Sama** (1 klik bersihkan seluruh gambar), dilengkapi opsi **Tolerance**, **Kikis Tepi**, serta **Undo/Redo (`Ctrl+Z`)**. Bekerja setelah hasil AI Lokal, Gemini AI, maupun Tanpa AI.
- **Pembaruan Google Gemini API (BYOK):**
  - Memperbarui model default ke **`gemini-3.5-flash-lite`** dan menampilkan daftar model terbaru Google AI Studio (`gemini-3.8-flash`, `gemini-3.7-flash`, `gemini-3.6-flash`, `gemini-3.5-flash`, `gemini-3.5-flash-lite`, `gemini-3.5-pro`) langsung di tab **Panduan & AI** serta dropdown cepat di sidebar editor.
  - Tombol **Muat Model Aktif** & pemuatan otomatis daftar model yang tersedia pada API Key pengguna.
  - Perbaikan **Test Connection** agar menguji `POST :generateContent` secara nyata (mencegah *false positive* HTTP 404), menampilkan pesan error asli dari Google API, dan *auto-retry* tanpa `thinkingConfig` bila diperlukan.
- **Rilis Otomatis GitHub Releases:** Workflow `.github/workflows/release.yml` kini langsung mempublikasikan installer Windows, macOS, dan Linux secara otomatis (`releaseDraft: false`).

---

## 1.0.0

### What's New
- Aplikasi desktop *offline-first* untuk menghapus latar belakang gambar (*background removal*) berbasis AI lokal (ONNX `u2netp` & `RMBG-1.4`), Mode Tanpa AI (Classic CV), serta dukungan opsional Google Gemini API Key (BYOK).
- Kanvas interaktif *non-destructive* (Before/After slider, *zoom/pan*, kuas **Erase** & **Restore**, *undo/redo*, *proxy preview* 4K+), *background replacement*, *crop*, *resize*, *edge feathering*, ekspor PNG/WebP/JPG, *batch processing*, dan tab **Panduan & AI** ramah pemula.
- Dibangun dengan **Tauri v2**, **Rust**, **ONNX Runtime (`ort`)**, dan **React + TypeScript**.

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Cloud,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  HardDrive,
  HelpCircle,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  Zap,
} from 'lucide-react';
import {
  checkModelStatus,
  clearGeminiApiKey,
  getAiConfig,
  importLocalModel,
  isTauriRuntime,
  listGeminiModels,
  openModelsFolder,
  saveGeminiConfig,
  testGeminiConnection,
} from '../../lib/tauri-api';
import { useEditorStore } from '../../store/useEditorStore';
import type { ApiKeyTestResult, ModelProfile } from '../../types/editor';

type ScenarioId = 'solid' | 'batch' | 'hair' | 'gemini';

const SCENARIOS: {
  id: ScenarioId;
  title: string;
  subtitle: string;
  recommended: ModelProfile;
  recLabel: string;
  reason: string;
}[] = [
  {
    id: 'solid',
    title: 'Foto produk latar putih / green screen',
    subtitle: 'Termasuk logo, stiker, ikon, atau aset 2D',
    recommended: 'classic_cv',
    recLabel: 'Tanpa AI (Classic CV)',
    reason:
      'Paling cepat (<50 ms), 0 MB download, dan tidak butuh API Key. Pakai Flood Fill untuk latar putih polos, atau Chroma Key untuk green screen / objek yang punya lubang di tengah.',
  },
  {
    id: 'batch',
    title: 'Puluhan foto produk & tanpa internet',
    subtitle: 'Diproses cepat di laptop/PC standar',
    recommended: 'fast',
    recLabel: 'AI Lokal — Fast (u2netp.onnx)',
    reason:
      'Cukup unduh 1 kali (~4,4 MB) tanpa akun, lalu seluruh foto katalog diproses otomatis 100% offline dengan aman.',
  },
  {
    id: 'hair',
    title: 'Foto orang / rambut halus / latar ramai',
    subtitle: 'Butuh potongan rapi maksimal secara offline',
    recommended: 'high_quality',
    recLabel: 'AI Lokal — High Quality (RMBG-1.4)',
    reason:
      'Presisi tinggi untuk helai rambut, bulu, kaca transparan, dan latar kompleks — tanpa mengirim foto keluar komputer Anda.',
  },
  {
    id: 'gemini',
    title: 'PC ringan & punya API Key Google Gemini',
    subtitle: 'Ingin memilih objek spesifik pakai teks',
    recommended: 'gemini_api',
    recLabel: 'Cloud AI — Gemini (BYOK)',
    reason:
      'Tidak perlu GPU lokal atau download model 168 MB. Anda juga bisa mengetik target seperti "hanya botol kanan" atau "orang di depan".',
  },
];

const GLOSSARY = [
  {
    term: 'Alpha Mask (Topeng Transparansi)',
    desc: 'Lapisan hitam-putih terpisah dari foto asli. Putih = bagian yang ditampilkan, hitam = bagian yang disembunyikan. Karena foto asli tidak pernah dipotong permanen, Anda selalu bisa mengembalikan bagian yang salah terhapus memakai Kuas Restore (R).',
  },
  {
    term: 'Mode Tanpa AI (Classic CV)',
    desc: 'Metode klasik berbasis perhitungan warna piksel (bukan kecerdasan buatan). Langsung siap dipakai tanpa download apa pun, super cepat, dan ideal untuk latar polos atau green screen.',
  },
  {
    term: 'ONNX & Model Lokal',
    desc: 'Berkas "otak AI" berformat .onnx yang disimpan di komputer Anda. Setelah diunduh sekali (atau di-import manual), aplikasi bisa bekerja 100% offline tanpa kuota dan tanpa biaya per gambar.',
  },
  {
    term: 'SHA-256 (Cek Keaslian Berkas)',
    desc: 'Sidik jari digital otomatis untuk memastikan file model .onnx yang diunduh atau di-import tidak rusak, terpotong, atau korup.',
  },
  {
    term: 'API Key / BYOK (Bring Your Own Key)',
    desc: 'Kunci akses pribadi dari Google AI Studio agar aplikasi dapat memakai layanan Gemini atas akun Anda sendiri. Aplikasi ini tidak pernah menanam API Key di dalam kode sumber — key disimpan lokal di komputer Anda.',
  },
  {
    term: 'Edge Feathering',
    desc: 'Penghalusan tepi potongan (0–10 px) supaya transisi antara objek dan background baru terlihat natural dan tidak bergerigi.',
  },
  {
    term: 'Proxy Preview (Gambar 4K+)',
    desc: 'Untuk foto berukuran sangat besar, layar editor menampilkan pratinjau ringan agar sapuan kuas tetap mulus 60 FPS. Saat Anda menekan Export, hasil akhir tetap diproses pada resolusi penuh asli.',
  },
  {
    term: 'Bedanya PNG, WebP, dan JPG',
    desc: 'PNG: pilihan terbaik untuk background transparan tanpa turun kualitas. WebP: mendukung transparan dengan ukuran file lebih kecil. JPG: paling ringan untuk foto, tetapi tidak mendukung transparan (area kosong otomatis menjadi putih).',
  },
];

const MODEL_PRESETS: { id: string; tag: string }[] = [
  { id: 'gemini-3.8-flash', tag: 'Terbaru' },
  { id: 'gemini-3.7-flash', tag: 'Flash' },
  { id: 'gemini-3.6-flash', tag: 'Flash' },
  { id: 'gemini-3.5-flash', tag: 'Flash' },
  { id: 'gemini-3.5-flash-lite', tag: 'Rekomendasi' },
  { id: 'gemini-3.5-pro', tag: 'Pro' },
];

export const AiGuidePage: React.FC = () => {
  const models = useEditorStore((s) => s.models);
  const setModels = useEditorStore((s) => s.setModels);
  const aiConfig = useEditorStore((s) => s.aiConfig);
  const setAiConfig = useEditorStore((s) => s.setAiConfig);
  const setSelectedProfile = useEditorStore((s) => s.setSelectedProfile);
  const setActiveTab = useEditorStore((s) => s.setActiveTab);
  const setModelManagerOpen = useEditorStore((s) => s.setModelManagerOpen);
  const pushToast = useEditorStore((s) => s.pushToast);

  const isDesktop = isTauriRuntime();
  const readyOnnx = models.filter((m) => m.installed && m.verified).length;

  const [selectedScenario, setSelectedScenario] = useState<ScenarioId>('solid');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [geminiModel, setGeminiModel] = useState(aiConfig?.geminiModel || 'gemini-3.5-flash-lite');
  const [targetPrompt, setTargetPrompt] = useState(
    aiConfig?.geminiTargetPrompt || 'the main foreground subject'
  );
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [testResult, setTestResult] = useState<ApiKeyTestResult | null>(null);

  useEffect(() => {
    if (aiConfig) {
      setGeminiModel(aiConfig.geminiModel);
      setTargetPrompt(aiConfig.geminiTargetPrompt);
    }
  }, [aiConfig]);

  // Auto-load active models from the user's Google AI Studio account when a key is saved.
  useEffect(() => {
    if (!isDesktop || !aiConfig?.hasGeminiKey) return;
    let cancelled = false;
    listGeminiModels(null)
      .then((list) => {
        if (!cancelled && list.length > 0) {
          setAvailableModels(list);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isDesktop, aiConfig?.hasGeminiKey]);

  const activeScenario = SCENARIOS.find((s) => s.id === selectedScenario) ?? SCENARIOS[0];

  const handleApplyScenario = (profile: ModelProfile) => {
    setSelectedProfile(profile);
    setActiveTab('editor');
    pushToast('info', 'Mode berhasil dipilih! Buka gambar di Single Editor untuk mulai.');
  };

  const handleSaveGemini = async () => {
    if (!isDesktop) {
      pushToast('warning', 'Buka aplikasi melalui "npm run tauri dev" untuk menyimpan konfigurasi lokal.');
      return;
    }
    setSaving(true);
    try {
      const updated = await saveGeminiConfig({
        apiKey: apiKeyInput.trim() ? apiKeyInput.trim() : null,
        model: geminiModel.trim() || 'gemini-3.5-flash-lite',
        targetPrompt: targetPrompt.trim() || 'the main foreground subject',
      });
      setAiConfig(updated);
      setApiKeyInput('');
      pushToast('success', 'Pengaturan Gemini berhasil disimpan secara lokal.');
    } catch (err) {
      pushToast('error', `Gagal menyimpan konfigurasi: ${String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const handleTestGemini = async () => {
    if (!isDesktop) {
      pushToast('warning', 'Test koneksi asli tersedia di aplikasi Desktop Tauri.');
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const result = await testGeminiConnection({
        apiKey: apiKeyInput.trim() ? apiKeyInput.trim() : null,
        model: geminiModel.trim() || 'gemini-3.5-flash-lite',
      });
      setTestResult(result);
      if (result.availableModels && result.availableModels.length > 0) {
        setAvailableModels(result.availableModels);
      }
      pushToast(result.ok ? 'success' : 'error', result.message);
    } catch (err) {
      pushToast('error', `Gagal menguji koneksi: ${String(err)}`);
    } finally {
      setTesting(false);
    }
  };

  const handleLoadGeminiModels = async () => {
    if (!isDesktop) {
      pushToast('warning', 'Muat daftar model memerlukan aplikasi Desktop Tauri.');
      return;
    }
    setLoadingModels(true);
    try {
      const list = await listGeminiModels(apiKeyInput.trim() ? apiKeyInput.trim() : null);
      setAvailableModels(list);
      if (list.length > 0) {
        if (!list.includes(geminiModel.trim())) {
          setGeminiModel(list[0]);
        }
        pushToast('success', `Ditemukan ${list.length} model aktif untuk API Key Anda.`);
      } else {
        pushToast('warning', 'Tidak ada model generateContent yang ditemukan untuk API Key ini.');
      }
    } catch (err) {
      pushToast('error', `Gagal memuat daftar model: ${String(err)}`);
    } finally {
      setLoadingModels(false);
    }
  };

  const handleClearKey = async () => {
    if (!isDesktop) return;
    try {
      const updated = await clearGeminiApiKey();
      setAiConfig(updated);
      setApiKeyInput('');
      setTestResult(null);
      pushToast('info', 'API Key Gemini telah dihapus dari penyimpanan lokal.');
    } catch (err) {
      pushToast('error', `Gagal menghapus API Key: ${String(err)}`);
    }
  };

  const handleImportModel = async (profile: 'fast' | 'high_quality') => {
    if (!isDesktop) {
      pushToast('warning', 'Import file .onnx memerlukan aplikasi Desktop Tauri.');
      return;
    }
    try {
      const imported = await importLocalModel(profile);
      if (!imported) return;
      const updated = await checkModelStatus();
      setModels(updated);
      pushToast('success', `${imported.filename} berhasil di-import dan lolos verifikasi SHA-256!`);
    } catch (err) {
      pushToast('error', `Import model gagal: ${String(err)}`);
    }
  };

  const handleOpenFolder = async () => {
    if (!isDesktop) {
      pushToast('warning', 'Buka folder model memerlukan aplikasi Desktop Tauri.');
      return;
    }
    try {
      const path = await openModelsFolder();
      pushToast('info', `Membuka: ${path}`);
      const updated = await getAiConfig();
      setAiConfig(updated);
    } catch (err) {
      pushToast('error', `Gagal membuka folder model: ${String(err)}`);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50 p-6 dark:bg-slate-950">
      <div className="mx-auto max-w-5xl space-y-6 pb-10">
        {/* Page Title */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wider text-emerald-600 uppercase dark:text-emerald-400">
              <BookOpen className="h-3.5 w-3.5" />
              Panduan Pemula &amp; Manajemen AI
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Cara Menggunakan BG Remover Studio (Dengan atau Tanpa AI)
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Panduan praktis untuk pemula, pengaturan API Key Google Gemini (BYOK), dan pengelolaan
              model AI lokal.
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleApplyScenario('classic_cv')}
            className="inline-flex items-center gap-2 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-sky-500"
          >
            <Wand2 className="h-4 w-4" />
            Langsung Coba Tanpa AI
          </button>
        </div>

        {/* 1. Live Diagnostic Card */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Status Sistem &amp; Diagnostik Langsung
            </h2>
            <div className="flex flex-wrap gap-2 text-xs">
              <button
                type="button"
                onClick={() => setModelManagerOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" />
                Model Manager
              </button>
              <button
                type="button"
                onClick={handleOpenFolder}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Buka Folder Model
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/70">
              <div className="text-slate-500 dark:text-slate-400">Runtime Aplikasi</div>
              <div
                className={`mt-1 font-bold ${
                  isDesktop
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {isDesktop ? 'Desktop Tauri v2 (Aktif)' : 'Browser Preview Mode'}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/70">
              <div className="text-slate-500 dark:text-slate-400">Tanpa AI (Classic CV)</div>
              <div className="mt-1 font-bold text-emerald-600 dark:text-emerald-400">
                Selalu Siap · 0 MB
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/70">
              <div className="text-slate-500 dark:text-slate-400">Model AI Lokal (ONNX)</div>
              <div className="mt-1 font-bold text-slate-800 dark:text-slate-100">
                {readyOnnx}/2 Terpasang &amp; Terverifikasi
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/70">
              <div className="text-slate-500 dark:text-slate-400">Gemini API Key (BYOK)</div>
              <div
                className={`mt-1 font-bold ${
                  aiConfig?.hasGeminiKey
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {aiConfig?.hasGeminiKey
                  ? `Aktif (${aiConfig.maskedGeminiKey})`
                  : 'Belum Diatur (Opsional)'}
              </div>
            </div>
          </div>
        </section>

        {/* 2. Interactive Mode Chooser Helper */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70">
          <div className="mb-3 flex items-center gap-2">
            <HelpCircle className="h-4 w-4 text-emerald-500" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Saya Bingung Pilih Mode Mana?
            </h2>
          </div>
          <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
            Klik kondisi foto yang paling sesuai dengan kebutuhan Anda:
          </p>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {SCENARIOS.map((sc) => {
              const active = sc.id === selectedScenario;
              return (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => setSelectedScenario(sc.id)}
                  className={`rounded-xl border p-3 text-left text-xs transition ${
                    active
                      ? 'border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/30'
                      : 'border-slate-200 bg-slate-50/70 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="font-semibold text-slate-800 dark:text-slate-100">
                    {sc.title}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {sc.subtitle}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs">
            <div className="max-w-2xl">
              <div className="font-bold text-emerald-700 dark:text-emerald-300">
                Rekomendasi: {activeScenario.recLabel}
              </div>
              <p className="mt-1 leading-relaxed text-slate-700 dark:text-slate-200">
                {activeScenario.reason}
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleApplyScenario(activeScenario.recommended)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 font-semibold text-white transition hover:bg-emerald-500"
            >
              Aktifkan &amp; Buka Editor
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>

        {/* 3. Full Beginner Tutorial for No-AI (Classic CV) */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70">
          <div className="mb-3 flex items-center gap-2">
            <Wand2 className="h-4 w-4 text-sky-500" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Tutorial Lengkap: Menghapus Background Tanpa AI (Untuk Pemula)
            </h2>
          </div>

          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            Anda <strong>tidak wajib</strong> mengunduh model AI atau memiliki API Key. Jika foto
            Anda memiliki latar belakang polos (putih, hitam, satu warna) atau <em>green screen</em>,
            pilih engine <strong>Tanpa AI</strong> dan ikuti 4 langkah mudah berikut:
          </p>

          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs dark:border-slate-800 dark:bg-slate-950/60">
              <div className="font-bold text-sky-600 dark:text-sky-400">
                1. Pilih Metode: Flood Fill vs Chroma Key
              </div>
              <ul className="mt-2 space-y-2 leading-relaxed text-slate-600 dark:text-slate-300">
                <li>
                  <strong>Flood Fill (Magic Wand):</strong> Bayangkan menuangkan cairan penghapus
                  dari pinggir foto. Hanya warna latar yang menyambung dari tepi yang dihapus — jadi
                  bagian putih <em>di dalam produk</em> (misal label botol atau baju putih) tetap
                  aman.
                </li>
                <li>
                  <strong>Chroma Key:</strong> Menghapus <em>semua</em> piksel berwarna target di
                  seluruh foto, termasuk lubang di sela jari, gagang tas, atau tengah huruf. Paling
                  pas untuk <em>green screen</em> (<code>#00FF00</code>) dan aset 2D.
                </li>
              </ul>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs dark:border-slate-800 dark:bg-slate-950/60">
              <div className="font-bold text-sky-600 dark:text-sky-400">
                2. Cara Mengatur Slider Tolerance &amp; Softness
              </div>
              <ul className="mt-2 space-y-2 leading-relaxed text-slate-600 dark:text-slate-300">
                <li>
                  <strong>Tolerance terlalu kecil (0–10):</strong> Sisa bayangan tipis di latar
                  belakang masih tertinggal.
                </li>
                <li>
                  <strong>Tolerance ideal (18–35):</strong> Pas untuk sebagian besar foto produk
                  latar putih atau <em>green screen</em>.
                </li>
                <li>
                  <strong>Tolerance terlalu besar (45+):</strong> Hati-hati, bagian tepi objek yang
                  warnanya mirip latar bisa ikut terhapus!
                </li>
                <li>
                  <strong>Softness (10–30):</strong> Membuat pinggiran potongan lebih halus agar
                  tidak bergerigi. Gunakan <code>0–5</code> untuk pixel art/ikon tajam.
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <div className="font-semibold text-slate-800 dark:text-slate-100">
                Resep Foto Produk Putih
              </div>
              <p className="mt-1 text-slate-500 dark:text-slate-400">
                Flood Fill · Warna <strong>Auto Tepi</strong> · Tolerance <code>22</code> · Softness{' '}
                <code>18</code> · Edge Feathering <code>0.5–1 px</code>.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <div className="font-semibold text-slate-800 dark:text-slate-100">
                Resep Sprite Sheet / Green Screen
              </div>
              <p className="mt-1 text-slate-500 dark:text-slate-400">
                <strong>Chroma Key</strong> · Warna <strong>Pink (#FF00FF)</strong> /{' '}
                <strong>Hijau (#00FF00)</strong> · Tolerance <code>25</code> · Softness{' '}
                <code>0–10</code> · Kikis Tepi <code>1px</code> (bersih sampai lubang busur/pedang).
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <div className="font-semibold text-slate-800 dark:text-slate-100">
                Hapus Sisa Lubang / Pinggir
              </div>
              <p className="mt-1 text-slate-500 dark:text-slate-400">
                Tekan <code>W</code> (<strong>Magic Wand</strong> → pilih <em>Semua Warna Sama</em>)
                lalu klik sisa warna 1x. Bisa dipakai setelah AI maupun Tanpa AI! Tekan{' '}
                <code>E</code>/<code>R</code> untuk kuas &amp; <code>Ctrl+Z</code> Undo.
              </p>
            </div>
          </div>

          <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
            <strong>Kapan sebaiknya pindah ke Mode AI?</strong> Jika latar belakang foto Anda ramai
            (pemandangan, ruangan, bayangan sangat gelap) atau warna baju/rambut mirip dengan warna
            tembok, beralihlah ke <strong>AI Fast</strong>, <strong>AI HD</strong>, atau{' '}
            <strong>Gemini AI</strong>.
          </div>
        </section>

        {/* 4. Gemini BYOK Config & Tutorial */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cloud className="h-4 w-4 text-violet-500" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Konfigurasi Google Gemini API Key (BYOK — Input oleh User)
              </h2>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="h-3 w-3" />
              Tidak ditanam di aplikasi / Git
            </span>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
            {/* Form */}
            <div className="space-y-3 text-xs lg:col-span-3">
              <label className="block space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  Gemini API Key (Google AI Studio)
                </span>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder={
                        aiConfig?.hasGeminiKey
                          ? `Tersimpan: ${aiConfig.maskedGeminiKey} (kosongkan jika tidak ingin mengganti)`
                          : 'Tempel API Key Anda di sini...'
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white py-2 pr-9 pl-3 font-mono text-xs outline-none focus:border-violet-500 dark:border-slate-700 dark:bg-slate-950"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey(!showKey)}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                      title={showKey ? 'Sembunyikan' : 'Tampilkan'}
                    >
                      {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              </label>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      Model Gemini
                    </span>
                    <button
                      type="button"
                      onClick={handleLoadGeminiModels}
                      disabled={loadingModels}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-violet-600 hover:text-violet-500 disabled:opacity-50 dark:text-violet-400"
                    >
                      {loadingModels ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3 w-3" />
                      )}
                      Muat Model Aktif
                    </button>
                  </div>
                  <input
                    list="gemini-model-presets"
                    value={geminiModel}
                    onChange={(e) => setGeminiModel(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs outline-none focus:border-violet-500 dark:border-slate-700 dark:bg-slate-950"
                  />
                  <datalist id="gemini-model-presets">
                    {(availableModels.length > 0
                      ? availableModels
                      : MODEL_PRESETS.map((p) => p.id)
                    ).map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </label>

                <label className="block space-y-1">
                  <span className="font-medium text-slate-700 dark:text-slate-200">
                    Default Prompt Target Objek
                  </span>
                  <input
                    type="text"
                    value={targetPrompt}
                    onChange={(e) => setTargetPrompt(e.target.value)}
                    placeholder="the main foreground subject"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs outline-none focus:border-violet-500 dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleSaveGemini}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
                  Simpan Pengaturan
                </button>
                <button
                  type="button"
                  onClick={handleTestGemini}
                  disabled={testing}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                  Test Connection
                </button>
                {aiConfig?.hasGeminiKey && (
                  <button
                    type="button"
                    onClick={handleClearKey}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 font-medium text-rose-600 transition hover:bg-rose-500/20 dark:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Hapus Key
                  </button>
                )}
              </div>

              {geminiModel.trim() === 'gemini-2.5-flash' && (
                <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                  <strong>Catatan:</strong> <code>gemini-2.5-flash</code> sudah tidak tersedia untuk
                  API Key baru di AI Studio. Klik salah satu model terbaru di bawah lalu klik{' '}
                  <strong>Simpan Pengaturan</strong>.
                </div>
              )}

              {/* Always-visible quick model picker (live account models when loaded, else newest AI Studio presets) */}
              <div className="space-y-1.5 rounded-xl border border-violet-500/25 bg-violet-500/5 p-3">
                <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  {availableModels.length > 0
                    ? 'Model aktif di akun Google AI Studio Anda (klik untuk pilih, lalu Simpan):'
                    : 'Model terbaru Google AI Studio (klik untuk pilih, atau tekan "Muat Model Aktif"):'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {availableModels.length > 0
                    ? availableModels.slice(0, 10).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setGeminiModel(m)}
                          className={`rounded-lg border px-2.5 py-1 font-mono text-[10px] transition ${
                            geminiModel === m
                              ? 'border-violet-500 bg-violet-600 font-semibold text-white'
                              : 'border-slate-300 bg-white text-slate-700 hover:border-violet-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                          }`}
                        >
                          {m}
                        </button>
                      ))
                    : MODEL_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => setGeminiModel(preset.id)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-mono text-[10px] transition ${
                            geminiModel === preset.id
                              ? 'border-violet-500 bg-violet-600 font-semibold text-white'
                              : 'border-slate-300 bg-white text-slate-700 hover:border-violet-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                          }`}
                        >
                          <span>{preset.id}</span>
                          <span
                            className={`rounded px-1 text-[9px] font-sans ${
                              geminiModel === preset.id
                                ? 'bg-white/20 text-white'
                                : 'bg-violet-500/10 text-violet-600 dark:text-violet-300'
                            }`}
                          >
                            {preset.tag}
                          </span>
                        </button>
                      ))}
                </div>
              </div>

              {testResult && (
                <div
                  className={`rounded-xl border px-3 py-2 text-xs ${
                    testResult.ok
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {testResult.message}
                </div>
              )}
            </div>

            {/* Steps to get key */}
            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs lg:col-span-2 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="font-bold text-slate-800 dark:text-slate-100">
                Cara Mendapatkan API Key Gemini
              </div>
              <ol className="list-decimal space-y-1.5 pl-4 leading-relaxed text-slate-600 dark:text-slate-300">
                <li>
                  Buka <code>aistudio.google.com/apikey</code> dan login dengan akun Google Anda.
                </li>
                <li>Klik tombol <strong>Create API key</strong> lalu salin kode yang muncul.</li>
                <li>
                  Tempel di kolom sebelah kiri, klik <strong>Test Connection</strong> (0 token
                  terpakai), lalu klik <strong>Simpan Pengaturan</strong>.
                </li>
                <li>
                  Kembali ke <strong>Single Editor</strong>, pilih engine <strong>Gemini AI</strong>.
                  Key hanya tersimpan di <code>app_data_dir/config/ai_settings.json</code> dan
                  dikirim lewat header HTTP <code>x-goog-api-key</code>.
                </li>
              </ol>
              <p className="pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Catatan privasi: Saat menggunakan Gemini AI, salinan gambar pratinjau (maks 1024px)
                dikirim ke server Google AI Studio sesuai kuota akun Anda.
              </p>
            </div>
          </div>
        </section>

        {/* 5. Manage Local ONNX Models */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70">
          <div className="mb-3 flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-emerald-500" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Kelola Model AI Lokal (.onnx) — Download Otomatis &amp; Import Manual
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-3 text-xs md:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-100">
                  <Zap className="h-4 w-4 text-amber-400" />
                  Fast Mode (u2netp.onnx · ~4,4 MB)
                </span>
                <button
                  type="button"
                  onClick={() => handleImportModel('fast')}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700"
                >
                  <Upload className="h-3 w-3" />
                  Import
                </button>
              </div>
              <p className="mt-1.5 text-slate-500 dark:text-slate-400">
                Cocok untuk pemrosesan massal (batch) di CPU biasa. Sangat cepat dan hemat memori.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-100">
                  <Sparkles className="h-4 w-4 text-emerald-400" />
                  High Quality (rmbg-1.4.onnx · ~168 MB)
                </span>
                <button
                  type="button"
                  onClick={() => handleImportModel('high_quality')}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700"
                >
                  <Upload className="h-3 w-3" />
                  Import
                </button>
              </div>
              <p className="mt-1.5 text-slate-500 dark:text-slate-400">
                Cocok untuk potret manusia, helaian rambut, kaca transparan, dan latar belakang
                ramai.
              </p>
            </div>
          </div>

          <p className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
            Lokasi folder model lokal:{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 dark:bg-slate-800">
              {aiConfig?.modelsDir || 'app_data_dir/models/'}
            </code>
            . Anda bisa memindahkan file <code>.onnx</code> lewat flashdisk ke PC offline lalu
            memasukkannya memakai tombol <strong>Import</strong> (aplikasi otomatis mengecek SHA-256).
          </p>
        </section>

        {/* 6. Beginner Glossary */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70">
          <h2 className="mb-3 text-sm font-bold text-slate-900 dark:text-white">
            Kamus Mini Istilah (Bahasa Santai untuk User Awam)
          </h2>
          <div className="space-y-2 text-xs">
            {GLOSSARY.map((item) => (
              <details
                key={item.term}
                className="rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-950/60"
              >
                <summary className="cursor-pointer font-semibold text-slate-800 dark:text-slate-100">
                  {item.term}
                </summary>
                <p className="mt-1.5 leading-relaxed text-slate-600 dark:text-slate-300">
                  {item.desc}
                </p>
              </details>
            ))}
          </div>
        </section>

        {/* 7. Quick Troubleshooting */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/70">
          <div className="mb-3 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-500" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Troubleshooting Cepat
            </h2>
          </div>
          <div className="grid grid-cols-1 gap-3 text-xs md:grid-cols-2">
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <div className="font-semibold text-slate-800 dark:text-slate-100">
                Muncul banner &quot;Browser Preview Mode&quot; / error transformCallback
              </div>
              <p className="mt-1 text-slate-500 dark:text-slate-400">
                Jangan buka <code>http://localhost:1420</code> langsung di Chrome/Edge. Jalankan{' '}
                <code>npm run tauri dev</code> agar aplikasi terbuka di window Desktop Tauri.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <div className="font-semibold text-slate-800 dark:text-slate-100">
                Bagian objek ikut hilang saat pakai Mode Tanpa AI
              </div>
              <p className="mt-1 text-slate-500 dark:text-slate-400">
                Turunkan slider <strong>Tolerance</strong>, pastikan metode berada di{' '}
                <strong>Flood Fill</strong>, atau pulihkan area yang terhapus dengan{' '}
                <strong>Kuas Restore (R)</strong>.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <div className="font-semibold text-slate-800 dark:text-slate-100">
                Error HTTP 429 pada Gemini AI
              </div>
              <p className="mt-1 text-slate-500 dark:text-slate-400">
                Batas kuota API Key sedang penuh sementara. Tunggu beberapa saat atau beralih ke{' '}
                <strong>AI Lokal</strong> / <strong>Tanpa AI</strong>.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <div className="font-semibold text-slate-800 dark:text-slate-100">
                Model gagal SHA-256 atau GPU otomatis ke CPU
              </div>
              <p className="mt-1 text-slate-500 dark:text-slate-400">
                File korup otomatis dihapus; coba unduh ulang dengan koneksi stabil. Jika GPU
                DirectML/CoreML tidak tersedia, aplikasi aman beralih ke CPU secara otomatis.
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};

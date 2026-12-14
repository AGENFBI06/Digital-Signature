# SignFlow — Aplikasi Tanda Tangan Digital (PDF & Word) + Database & QR Scan

Aplikasi web **Digital Signature** full-stack (HTML5, Tailwind CSS, JavaScript, Node.js, dan Database SQLite) yang mendukung penandatanganan dokumen **PDF (`.pdf`)** maupun **Microsoft Word (`.docx`)**, dilengkapi **Kode QR + Nama Penandatangan** (tanpa tambahan halaman sertifikat), dan siap di-hosting agar Kode QR dapat langsung di-scan dari perangkat lain.

---

## Struktur Folder

```text
Digital_Signature/
├── package.json                  # Konfigurasi proyek & skrip npm (start, dev, test)
├── server.js                     # Backend Node.js HTTP server (API, static files, rute /verify/:docId)
├── Dockerfile                    # Konfigurasi Docker untuk hosting (Render, Railway, Fly.io, VPS)
├── .env.example                  # Contoh environment variable (PORT, DB_PATH, PUBLIC_BASE_URL)
├── src/
│   ├── config.js                 # Konfigurasi port, path SQLite, PUBLIC_BASE_URL, & deteksi IP LAN
│   ├── db.js                     # Database SQLite (node:sqlite) menyimpan metadata & file BLOB
│   └── validators.js             # Validasi docId, magic bytes PDF (%PDF-) & DOCX (PK), & sanitasi
├── public/
│   ├── index.html                # Workspace tanda tangan digital (PDF & Word, Light Mode)
│   ├── verify.html               # Halaman hasil scan Kode QR (pratinjau PDF/Word + unduh)
│   ├── css/
│   │   └── styles.css            # Styling workspace, handle resize, & animasi
│   └── js/
│       ├── app.js                # State aplikasi, drag-drop, resize, & simpan ke database
│       ├── pdf-viewer.js         # Renderer multi-halaman PDF.js
│       ├── docx-viewer.js        # Renderer halaman Word (.docx) dengan docx-preview & fallback XML
│       ├── signature-pad.js      # Studio Tanda Tangan 3 mode (Gambar, Ketik, Unggah PNG)
│       ├── pdf-signer.js         # Mesin pdf-lib (tanda tangan, nama, & QR tanpa halaman sertifikat)
│       ├── docx-signer.js        # Mesin OOXML JSZip (menyematkan tanda tangan, nama, & QR ke .docx)
│       └── verify.js             # Logika halaman /verify/:docId untuk menampilkan PDF / Word hasil QR
├── storage/
│   └── signflow.db               # File database SQLite (terbuat otomatis saat server berjalan)
└── tests/
    └── server.test.js            # Automated test (SQLite, PDF, DOCX, SHA-256, & keamanan)
```

---

## Skema Database SQLite (`storage/signflow.db`)

Database menggunakan `node:sqlite` bawaan Node.js (WAL mode) dengan tabel `documents`:

| Kolom | Tipe | Keterangan |
|---|---|---|
| `doc_id` | `TEXT PRIMARY KEY` | ID unik dokumen (`DOC-YYYYMMDD-XXXXXXXX`) |
| `doc_type` | `TEXT` | Tipe dokumen (`pdf` atau `docx`) |
| `original_filename` | `TEXT` | Nama file asli |
| `mime_type` | `TEXT` | MIME type dokumen |
| `signer_name` | `TEXT` | Nama penandatangan |
| `signer_title`, `signer_email` | `TEXT` | Jabatan & email opsional |
| `signed_at` | `TEXT` | Timestamp ISO 8601 |
| `signed_hash` | `TEXT` | Sidik jari SHA-256 file hasil |
| `file_blob` | `BLOB` | Binary file PDF / Word yang sudah ditandatangani |
| `created_at` | `TEXT` | Waktu tersimpan di database |

---

## Cara Menjalankan di Lokal

1. Pastikan terpasang **Node.js `>= 22.5.0`** (disarankan **Node.js 24+** agar `node:sqlite` berjalan tanpa flag tambahan).
2. Jalankan server:
   ```bash
   cd d:\Digital_Signature
   node server.js
   ```
3. Buka `http://localhost:3000` di browser.

---

## Cara Hosting Agar Kode QR Bisa Di-scan dari Device Lain

Agar Kode QR yang ada di PDF maupun Word bisa di-scan dari HP/perangkat mana saja (lintas jaringan):

### Opsi 1: Hosting dengan Docker (Render / Railway / Fly.io / VPS)
1. Upload proyek ini ke repository GitHub Anda.
2. Deploy menggunakan **`Dockerfile`** yang sudah tersedia.
3. Pasang **Persistent Volume** ke `/app/storage` agar `signflow.db` tidak hilang saat container restart.
4. Set environment variable (opsional, otomatis terdeteksi juga via header proxy):
   ```env
   PUBLIC_BASE_URL=https://nama-app-anda.onrender.com
   DB_PATH=/app/storage/signflow.db
   ```
5. Setelah online, setiap dokumen yang ditandatangani akan menghasilkan Kode QR dengan URL `https://nama-app-anda.onrender.com/verify/<docId>`. Saat di-scan dari HP mana pun, dokumen PDF/Word hasil tanda tangan langsung terbuka dan bisa diunduh.

### Opsi 2: Uji Cepat dari HP Tanpa Deploy (Ngrok / Satu Wi-Fi)
- **Satu Wi-Fi**: Aplikasi otomatis mengisi kolom **URL Server / Hosting untuk QR** dengan IP LAN komputer Anda (`http://192.168.x.x:3000`).
- **Beda Jaringan**: Jalankan `ngrok http 3000`, lalu tempel URL HTTPS dari ngrok ke kolom **URL Server / Hosting untuk QR**.

---

## Pengujian Otomatis

```bash
node --test tests/server.test.js
```

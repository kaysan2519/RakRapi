# RakRapi — Digitalisasi UMKM Toko Sembako

**RakRapi** adalah aplikasi Android berbasis **Flutter** yang terhubung ke **REST API Express.js + TypeScript + Drizzle ORM**, database **MySQL 8** (**Aiven TLSv1.3** atau **Laragon lokal**), dan penyimpanan media **Cloudinary privat** (validasi foto biner bawaan Node.js tanpa library `sharp`).

Aplikasi mendukung **3 peran** dalam satu halaman masuk tanpa pilihan role:
- **Pembeli (`warga`):** melihat beranda info toko & Info Prioritas terpin, menjelajah katalog produk (pencarian & filter 10 kategori), keranjang & checkout (`Ambil di kasir`), memantau pesanan, melamar lowongan kerja, mengajukan program bansos, dan membaca pengumuman/diskon.
- **Pegawai (`pegawai`):** melihat dashboard operasional, mengelola produk/stok & foto, serta memproses alur pesanan (`Konfirmasi` → `Siap diambil` → `Verifikasi pembayaran` → `Selesai`).
- **Pemilik (`pemilik`):** seluruh akses pegawai ditambah CRUD kategori, hapus produk, kelola akun & pemberhentian pegawai non-permanen, kelola lowongan/bansos/pengumuman/diskon, pin informasi ke beranda pembeli, verifikasi lamaran & bansos, serta kelola info & rekening toko.

---

## Struktur Proyek

Di laptop ini, buka folder `C:\Users\Kaysan\UjiLevel` di VS Code. Branch lokal
`codex/integrasi-vercel` memuat backend, aplikasi Flutter, dan dokumentasi di bawah ini.
Backend lokal memakai database `rakrapi` pada layanan MySQL Aiven `ujilevel`.
Cadangan yang dipulihkan pada 28 November 2026 memuat 5 akun, 18 produk, dan 1 pesanan.
Konfigurasi koneksi tersimpan di `backend/.env` dan diabaikan oleh Git.

```text
RakRapi/
├── backend/                  # REST API Express.js + TypeScript + Drizzle ORM
│   ├── database/             # Migrasi SQL non-destruktif (01 s.d. 09)
│   ├── scripts/              # Utilitas pemeriksaan koneksi Aiven (periksa-aiven.cjs)
│   ├── src/                  # config/, routes/, controllers/, services/, middleware/, validations/
│   ├── test/                 # Pengujian terisolasi (koneksi, foto, akun/JWT/pesanan, katalog)
│   └── .env.example          # Template konfigurasi environment tanpa rahasia
├── frontend/                 # Aplikasi Android Flutter (Material 3)
│   ├── lib/                  # Layar 3 peran, api.dart, tema, dan komponen UI
│   ├── test/                 # Unit & widget test Flutter
│   └── integration_test/     # Pengujian E2E emulator Pixel 8
└── docs/                     # SRS, ERD, Dokumentasi API/DB, Blackbox, WBS, Panduan Presentasi, & bukti
```

---

## 1. Prasyarat (Software yang Harus Disiapkan)

Sebelum memulai dari awal, pastikan perangkat memiliki:
1. **Git** untuk clone repositori.
2. **Node.js versi `22.9.0` – `22.x`** (`>=22.9.0 <23.0.0`, dibutuhkan untuk `--env-file-if-exists=.env` dan `node:zlib` `crc32`) beserta `npm`.
3. **Flutter SDK** (Dart SDK `^3.12.2`) dan **Android Studio / Android SDK** (memuat `adb` dan emulator seperti `Pixel_8`).
4. **Database MySQL 8:**
   - **Utama (Cloud):** Layanan MySQL 8 di **Aiven** + file sertifikat `ca.pem`, **atau**
   - **Alternatif Lokal:** **Laragon** (MySQL `8.0.30`).
5. **Akun Cloudinary** *(opsional untuk produksi/cloud)* untuk menyimpan foto privat (`authenticated`). Jika tidak diisi pada mode lokal, backend otomatis memakai folder lokal.

---

## 2. Langkah Awal Membuat & Menyiapkan Proyek dari Nol

### Langkah 1 — Clone Repositori

```powershell
git clone https://github.com/kaysan2519/RakRapi.git
Set-Location RakRapi
git switch feat/transaksi-dan-bansos
```

### Langkah 2 — Siapkan Database MySQL (`rakrapi`)

1. Buat database kosong bernama `rakrapi` di MySQL (Aiven atau Laragon).
2. Jalankan file SQL pada folder `backend/database/` **secara berurutan** (seluruh migrasi bersifat non-destruktif):
   1. `01_skema.sql` *(tabel inti: `users`, `kategori`, `barang`)*
   2. `03_role_warga.sql` *(dukungan 3 role: `pemilik`, `pegawai`, `warga`)*
   3. `04_prosedur_pegawai.sql` *(stored procedure `tambah_pegawai`)*
   4. `05_lowongan.sql` *(tabel `lowongan`)*
   5. `06_pesanan.sql` *(tabel `pesanan` & `detail_pesanan`)*
   6. `07_v3_fitur.sql` *(migrasi V3: `lamaran`, `program_bansos`, `pengajuan_bansos`, `pengumuman`, `info_toko`)*
   7. `08_seed_demo_v3.sql` *(opsional — data awal bila memulai dari database kosong)*
   8. `09_pemberhentian_pegawai.sql` *(kolom `status`, `alasan_pemberhentian`, `diberhentikan_pada` pada `users`)*
3. *(Disarankan untuk keamanan)* Buat akun aplikasi non-admin khusus `rakrapi_app` (bukan `avnadmin` / `root`) yang hanya memiliki hak `SELECT, INSERT, UPDATE, DELETE` pada `rakrapi.*` serta `EXECUTE` pada `rakrapi.tambah_pegawai`.
4. **Khusus Aiven:** ubah sertifikat `ca.pem` menjadi string Base64 satu baris di PowerShell untuk diisi ke `DB_SSL_CA_BASE64`:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\path\ke\ca.pem"))
```

### Langkah 3 — Konfigurasi `backend/.env` & Instalasi Backend

1. Masuk ke folder `backend`, salin `.env.example` menjadi `.env`:

```powershell
Set-Location backend
Copy-Item .env.example .env
```

2. Buka `backend/.env` lalu isi variabel berikut (**jangan pernah unggah `.env` ke Git**):

| Variabel | Mode MySQL Aiven (Cloud) | Mode MySQL Laragon (Lokal) | Keterangan |
|---|---|---|---|
| `NODE_ENV` | `production` / `development` | `development` | Mode lingkungan Node.js |
| `PORT` | `3000` | `3000` | Port server lokal |
| `DB_HOST` | `*.aivencloud.com` | `localhost` | Host database MySQL |
| `DB_PORT` | Port layanan Aiven | `3306` | Port MySQL |
| `DB_USER` | `rakrapi_app` | `rakrapi_app` atau `root` | Akun runtime database |
| `DB_PASSWORD` | Sandi akun DB | Sandi akun DB (kosongkan jika default Laragon) | Jangan bagikan ke publik |
| `DB_NAME` | `rakrapi` | `rakrapi` | Nama database |
| `DB_SSL` | `true` | `false` | Wajib `true` untuk host `.aivencloud.com` |
| `DB_SSL_CA_BASE64` | Hasil Base64 `ca.pem` | *(kosongkan)* | Sertifikat CA Aiven |
| `JWT_SECRET` | String acak min. 32 byte | String acak min. 32 byte | Kunci penandatanganan token JWT HS256 |
| `JWT_EXPIRES_IN` | `1h` | `1h` | Masa berlaku token login |
| `BCRYPT_SALT_ROUNDS` | `12` | `12` | Cost hashing password (`10`–`14`) |
| `CLOUDINARY_CLOUD_NAME` | Nama cloud Cloudinary | *(opsional / kosongkan)* | Jika ketiganya kosong, pakai folder lokal |
| `CLOUDINARY_API_KEY` | API key Cloudinary | *(opsional / kosongkan)* | Kredensial Cloudinary privat |
| `CLOUDINARY_API_SECRET` | API secret Cloudinary | *(opsional / kosongkan)* | Kredensial Cloudinary privat |
| `CORS_ORIGIN` | `*` atau domain web | `*` | Allowlist origin CORS |

Membuat `JWT_SECRET` acak 64 karakter hex secara cepat:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

3. Instal dependency, kompilasi TypeScript, lalu jalankan server backend:

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd start
# Atau sekaligus: npm.cmd run dev
```

Server akan berjalan di `http://127.0.0.1:3000 (host: 0.0.0.0)`.

4. Verifikasi backend di terminal kedua:

```powershell
curl.exe -i http://127.0.0.1:3000/api/health
# Harus mengembalikan HTTP/1.1 200 OK dengan nama_database: "rakrapi"

# Khusus mode Aiven (uji TLS & tabel secara read-only):
npm.cmd run cek:aiven
```

### Langkah 4 — Instalasi Frontend Flutter

```powershell
Set-Location ..\frontend
flutter.bat pub get
flutter.bat doctor
```

---

## 3. Cara Menyambungkan Flutter ↔ Backend ↔ Database

```text
[Flutter Android] ── HTTP JSON / Multipart + Bearer JWT ──▶ [Express.js REST API]
                                                                 ├──▶ [MySQL 8 (Aiven TLS / Laragon)]
                                                                 └──▶ [Cloudinary Privat / Folder Lokal]
```

Alamat backend diatur lewat `--dart-define=API_URL=...` di [frontend/lib/api.dart](frontend/lib/api.dart):
- **Default (`flutter run` dan `flutter build apk --release`):** `http://127.0.0.1:3000/api` (langsung terhubung ke backend laptop melalui `adb reverse tcp:3000 tcp:3000`).
- **Menggunakan backend Vercel:** tambahkan `--dart-define=API_URL=https://back-end-rak-rapi-gurs.vercel.app/api` (pastikan Environment Variables Vercel memakai kredensial Aiven aktif).

Pilih salah satu jalur penyambungan berikut sesuai kebutuhan:

### Opsi A — Sambungkan ke Backend Vercel (Tanpa Jalankan Backend Lokal)

Pastikan backend Vercel sudah memiliki seluruh Environment Variables aktif (`DB_*`, `JWT_*`, `BCRYPT_SALT_ROUNDS`, `CLOUDINARY_*`, `CORS_ORIGIN`).

```powershell
Set-Location frontend
flutter.bat devices
flutter.bat run -d <ID_PERANGKAT> --dart-define=API_URL=https://back-end-rak-rapi-gurs.vercel.app/api
```

Untuk membangun **Release APK** yang langsung terhubung ke backend Vercel:

```powershell
flutter.bat build apk --release --dart-define=API_URL=https://back-end-rak-rapi-gurs.vercel.app/api
```

### Opsi B — Sambungkan ke Backend Lokal via Emulator Android (`Pixel_8` + `adb reverse`)

1. Pastikan backend lokal sedang berjalan di port `3000` (`http://127.0.0.1:3000/api/health` → `200`).
2. Jalankan emulator, aktifkan `adb reverse`, lalu jalankan Flutter:

```powershell
Set-Location frontend
flutter.bat emulators --launch Pixel_8
# Tunggu hingga layar Android siap, lalu jalankan:
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" -s emulator-5554 reverse tcp:3000 tcp:3000
flutter.bat run -d emulator-5554 --no-pub --dart-define=API_URL=http://127.0.0.1:3000/api
```

### Opsi C — Sambungkan ke Backend Lokal via HP Android Fisik (Kabel USB + `adb reverse`)

1. Di HP Android: aktifkan **Opsi Pengembang (Developer Options)** → aktifkan **USB Debugging**.
2. Sambungkan HP ke laptop dengan kabel USB data, lalu tekan **Izinkan (Allow)** pada dialog USB Debugging di layar HP.
3. Gunakan ID dari `adb devices` yang berstatus `device` untuk kedua perintah. Setelah kabel tersambung kembali atau koneksi ADB berganti, pasang ulang reverse pada ID yang dipakai Flutter. Contoh untuk Samsung melalui USB:

```powershell
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
& $adb devices -l
$device = 'RRCY901YB5F'
& $adb -s $device reverse tcp:3000 tcp:3000
& $adb -s $device reverse --list

Set-Location frontend
flutter.bat run -d $device --no-pub --dart-define=API_URL=http://127.0.0.1:3000/api
```

### Opsi D — Sambungkan ke Backend Lokal via Wi-Fi / LAN (Tanpa Kabel USB)

1. Hubungkan laptop dan HP ke jaringan Wi-Fi yang sama.
2. Cek IPv4 laptop di PowerShell dengan `ipconfig` (contoh: `192.168.1.15`).
3. Pastikan **Windows Defender Firewall** mengizinkan koneksi masuk TCP pada port `3000`.
4. Backend sudah otomatis bind ke `0.0.0.0:3000`, sehingga Flutter cukup dijalankan memakai IP laptop:

```powershell
Set-Location frontend
flutter.bat run -d <ID_HP> --no-pub --dart-define=API_URL=http://192.168.1.15:3000/api
```

### Opsi E — Deploy Backend ke Vercel

- [backend/src/index.ts](backend/src/index.ts) mengekspor `export default app` agar kompatibel dengan serverless Vercel, sekaligus tetap menjalankan `app.listen()` saat dieksekusi lokal.
- Proyek Vercel produksi mengikuti branch `main` di repositori `kaysan2519/BackEnd-RakRapi`. Di repositori tersebut, Express berada di root. Jika membuat proyek Vercel dari monorepo `kaysan2519/RakRapi`, pilih Root Directory `backend`.
- Atur variabel produksi di **Settings → Environment Variables** sesuai `backend/.env.example`. Saat merilis perubahan skema, cocokkan migrasi MySQL dengan versi API. Endpoint `/api/health` hanya memeriksa koneksi ke database.

---

## 4. Jika Terjadi Error: Penyebab & Alternatif Solusi

| Gejala / Error | Penyebab Umum | Solusi Utama | Alternatif Jika Masih Gagal |
|---|---|---|---|
| **`API tidak dapat dihubungi. Periksa koneksi ke backend.`** | Backend lokal belum jalan, lupa `adb reverse`, URL salah, atau firewall memblokir port `3000`. | Cek `curl.exe http://127.0.0.1:3000/api/health` hingga `200`, lalu ulangi `adb -s <ID> reverse tcp:3000 tcp:3000`. | 1. Pakai backend Vercel (`API_URL=https://back-end-rak-rapi-gurs.vercel.app/api`).<br>2. Di emulator Android, coba `API_URL=http://10.0.2.2:3000/api` tanpa `adb reverse`.<br>3. Di HP fisik, gunakan IP Wi-Fi laptop (`http://<IP_LAPTOP>:3000/api`). |
| **`EADDRINUSE: port 3000 sudah dipakai proses lain`** | Ada proses Node/server lama yang masih memegang port `3000`. | Cek PID: `netstat -ano \| findstr :3000`, lalu hentikan: `taskkill /PID <PID> /F`. | Ubah `PORT=3001` di `backend/.env`, jalankan ulang backend, lalu arahkan `adb reverse tcp:3001 tcp:3001` dan `--dart-define=API_URL=http://127.0.0.1:3001/api`. |
| **`npm run dev` langsung kembali ke prompt terminal** | Server error saat startup (`EADDRINUSE` atau variabel `.env` salah) sehingga proses keluar. | Periksa pesan error yang muncul di terminal dan pastikan kode terbaru (`backend/src/index.ts`) dipakai. | Jalankan secara terpisah: `npm.cmd run build` lalu `node --env-file-if-exists=.env dist/index.js` agar pesan error terlihat jelas. |
| **`GET /api/health` mengembalikan `503` / gagal konek MySQL Aiven** | Internet terputus, layanan Aiven sedang *paused*/habis kredit trial, `DB_SSL=false`, atau `DB_SSL_CA_BASE64` salah. | Cek status layanan di konsol Aiven, pastikan `DB_SSL=true` dan `DB_SSL_CA_BASE64` valid (hasil encode `ca.pem` yang memuat `BEGIN CERTIFICATE`), lalu jalankan `npm.cmd run cek:aiven`. | **Alternatif offline (Laragon):** nyalakan MySQL di Laragon, lalu ubah `backend/.env` ke `DB_HOST=localhost`, `DB_PORT=3306`, `DB_USER=root` (atau `rakrapi_app`), `DB_SSL=false`, `DB_SSL_CA_BASE64=`. |
| **Foto gagal dimuat (`503`) / Cloudinary timeout** | Koneksi internet lambat saat mengunduh foto privat besar dari Cloudinary (batas 30 detik), atau kredensial `CLOUDINARY_*` belum lengkap. | Cek `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, dan `CLOUDINARY_API_SECRET` di `.env`. Jika hanya lambat pada pemuatan pertama (mis. foto asli ID 2 sebesar 2,2 MB), muat ulang sekali hingga masuk cache memori server. | **Alternatif offline (penyimpanan lokal):** kosongkan ketiga variabel `CLOUDINARY_*` di `backend/.env` lalu restart backend; foto baru otomatis disimpan & dibaca dari `backend/private/uploads/`. |
| **Upload foto ditolak (`413` atau `415`)** | `413`: ukuran file `> 5 MiB`. `415`: file bukan JPG/PNG/WebP asli, struktur rusak, ekstensi diubah paksa, atau resolusi `> 16 MP`. | Gunakan foto asli berformat JPG/PNG/WebP dengan ukuran `<= 5 MiB` dan resolusi `<= 16 MP`. | Kompres atau ubah ukuran foto (misalnya ke lebar 700–1200 px) sebelum diunggah ulang. |
| **Login ditolak `401` / aplikasi kembali ke layar Masuk** | Email atau sandi salah, akun belum ada, atau masa berlaku token JWT (`1h`) sudah habis. | Pastikan email/password benar dan login ulang untuk mendapatkan token JWT baru. | Jika lupa sandi akun uji lokal, perbarui `password_hash` memakai hash `bcryptjs` (cost 12) atau daftar akun pembeli baru di menu **Daftar**. |
| **Login ditolak `403` untuk akun pegawai** | Akun pegawai tersebut berstatus `diberhentikan` oleh pemilik. | Cek menu **Kelola Pegawai → Tab Diberhentikan** pada akun Pemilik untuk melihat alasan dan tanggal pemberhentian. | Pemilik dapat membuat akun pegawai baru atau mengaktifkan kembali status akun di database jika hanya untuk keperluan uji. |
| **Metode `Transfer bank` ditolak (`400`) saat checkout** | Rekening bank toko pada tabel `info_toko` belum diisi (sengaja dinonaktifkan bila belum ada rekening resmi). | Pilih metode **Bayar di kasir (tunai)** yang selalu aktif. | Login sebagai **Pemilik** → buka menu **Info Toko** → isi lengkap nama bank, nomor rekening, dan nama pemilik rekening. |
| **HP fisik tidak terdeteksi di `adb devices` atau berstatus `unauthorized`** | Kabel hanya mendukung pengisian daya, USB Debugging mati, atau izin di layar HP belum diklik. | Pakai kabel USB data, cabut-pasang kabel, nyalakan **USB Debugging**, dan pilih **Allow** di HP. Jalankan `adb kill-server` lalu `adb start-server`. | Gunakan **Opsi D (Wi-Fi LAN)** tanpa kabel USB, atau jalankan pada emulator **`Pixel_8` (`emulator-5554`)**. |
| **`JWT_SECRET` error / minimal 32 byte** | Variabel `JWT_SECRET` di `.env` masih kosong atau terlalu pendek. | Generate string acak dengan `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` dan tempel ke `backend/.env`. | Restart backend setelah menyimpan perubahan `.env`. |
| **`flutter pub get` atau Gradle build error / `EPERM` di Windows** | Cache build kotor, antivirus/sandbox mengunci folder, atau koneksi Gradle putus. | Jalankan `flutter.bat clean` lalu `flutter.bat pub get` dari PowerShell biasa. | Jika paket sudah pernah diunduh, jalankan `flutter.bat test --no-pub` atau `flutter.bat run --no-pub`. |

---

## 5. Menjalankan Pengujian & Demo Terisolasi

### Pengujian Otomatis Backend & Frontend

```powershell
# Backend (memakai database uji terisolasi di MySQL lokal, tidak menyentuh data asli)
Set-Location backend
npm.cmd run build
node --test test/koneksi.cjs
node --test test/foto.cjs
node --env-file=.env test/akun.cjs --uji-jwt
node --env-file=.env test/akun.cjs --uji-pesanan
node --env-file=.env --test test/katalog.cjs

# Frontend
Set-Location ..\frontend
flutter.bat analyze --no-pub
flutter.bat test --no-pub
```

### Mencoba Pesanan & Latihan CRUD di Database Uji Terpisah

Untuk latihan presentasi (tambah/ubah/hapus barang, kategori, dan transaksi pesanan) tanpa mengubah data katalog utama:
1. Nyalakan MySQL Laragon dan emulator `Pixel_8`.
2. Di folder `backend`, jalankan `npm.cmd run build`, lalu:
   - `node --env-file=.env test/akun.cjs --demo-pesanan` *(khusus simulasi keranjang & konfirmasi stok)*, atau
   - `node --env-file=.env test/akun.cjs --demo` *(latihan CRUD penuh 3 peran dari katalog kosong)*.
3. Runner akan mencetak dua perintah `adb reverse` dan `flutter run` pada port sementara beserta lokasi file akun sementara. Biarkan terminal runner terbuka selama sesi demo.
4. Setelah selesai, tutup Flutter lalu tekan **Enter** di terminal runner agar database dan foto uji sementara dibersihkan otomatis.

---

## 6. Dokumen Proyek Lengkap

- Panduan teknis backend: [backend/README.md](backend/README.md)
- Panduan teknis Flutter Android: [frontend/README.md](frontend/README.md)
- Dokumen SRS: [docs/SRS-RakRapi.docx](docs/SRS-RakRapi.docx)
- Dokumentasi Database, REST API, & Instalasi: [docs/DOKUMENTASI-API-DATABASE-DAN-PANDUAN.md](docs/DOKUMENTASI-API-DATABASE-DAN-PANDUAN.md)
- Diagram Sistem & Blackbox Ringkas: [docs/DIAGRAM-DAN-BLACKBOX-RAKRAPI.md](docs/DIAGRAM-DAN-BLACKBOX-RAKRAPI.md)
- Workbook Black Box Testing (60 Test Case & 4 Bug Report): [docs/BLACKBOX-TESTING-RAKRAPI.xlsx](docs/BLACKBOX-TESTING-RAKRAPI.xlsx)
- Work Breakdown Structure (WBS 13–28 Nov 2026): [docs/WBS-RAKRAPI-2026.xlsx](docs/WBS-RAKRAPI-2026.xlsx)
- Panduan Presentasi & Tanya-Jawab Penguji: [docs/PANDUAN-PRESENTASI-UJIAN.md](docs/PANDUAN-PRESENTASI-UJIAN.md)

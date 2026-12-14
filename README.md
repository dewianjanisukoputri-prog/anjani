# SleepCheck Student

Website untuk memantau kebiasaan tidur mahasiswa. Data tidur, pengaturan pengingat, dan riwayat WhatsApp disimpan di Google Sheets. Pesan WhatsApp dikirim melalui Fonnte.

## Konfigurasi Google Sheets

1. Buat project Google Cloud dan aktifkan Google Sheets API.
2. Buat service account, lalu siapkan email dan private key JSON-nya.
3. Bagikan spreadsheet ke email service account dengan izin **Editor**.
4. Ambil ID dari URL spreadsheet: `https://docs.google.com/spreadsheets/d/<ID>/edit`.
5. Isi environment variables di Vercel untuk environment **Production**:

| Variable | Isi |
|---|---|
| `GOOGLE_SHEET_ID` | ID spreadsheet atau URL spreadsheet |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | Email service account |
| `GOOGLE_PRIVATE_KEY` | Private key service account; simpan sebagai secret |
| `WHATSAPP_TOKEN` | Token API Fonnte |
| `APP_PASSWORD` | Kata sandi akses aplikasi yang kuat |
| `CRON_SECRET` | Secret acak untuk mengamankan scheduler |
| `REMINDER_TIMEZONE` | Zona waktu jadwal; default `Asia/Jakarta` |

Saat pertama dipakai, aplikasi membuat tab `SleepEntries`, `ReminderSettings`, dan `ReminderLogs` beserta header-nya. Simpan private key dan token Fonnte hanya sebagai environment variables; jangan masukkan ke Git atau browser.

Setelah menyimpan variables di Vercel, lakukan redeploy Production. Akun Vercel Hobby membatasi cron ke satu kali sehari, jadi gunakan scheduler eksternal seperti cron-job.org untuk memeriksa pengingat setiap menit:

1. Buat job baru dengan URL `https://<domain-production>/api/reminder/run`, metode `GET`, dan frekuensi setiap menit.
2. Tambahkan request header `Authorization` dengan nilai `Bearer <nilai CRON_SECRET di Vercel>`.
3. Simpan job dan pastikan status respons `200`.

Endpoint hanya mengirim pesan ketika waktu lokal sesuai dengan `REMINDER_TIMEZONE` dan jadwal tidur tersimpan. Pengiriman yang berhasil dicatat agar satu jadwal tidak terkirim berulang kali. Fonnte harus aktif dan nomor WhatsApp valid. Data SQLite dari deployment lama tidak dimigrasikan otomatis.

## Menjalankan lokal

Salin `.env.example` menjadi `.env`, isi variabel yang diperlukan, lalu jalankan:

```powershell
npm install
npm start
```

Website dan API tersedia di `http://localhost:3000`. Penyimpanan Google Sheets dan pengiriman Fonnte memerlukan credential yang valid. Jika `APP_PASSWORD` diatur, halaman meminta kata sandi dan API menggunakan cookie HttpOnly.

## Fitur

- Sleep Diary tersimpan di Google Sheets
- Perhitungan durasi tidur melewati tengah malam
- Statistik, grafik tujuh hari, dan evaluasi
- Edukasi pola tidur
- Pemberitahuan browser
- Pesan uji Fonnte dan pengingat otomatis terjadwal
- Riwayat pengiriman pesan di Google Sheets

## API

| Method | Endpoint | Fungsi |
|---|---|---|
| GET | `/api/health` | Memeriksa konfigurasi dan koneksi Google Sheets |
| GET | `/api/sleep-entries` | Mengambil catatan tidur |
| POST | `/api/sleep-entries` | Menambah atau memperbarui catatan berdasarkan tanggal |
| DELETE | `/api/sleep-entries` | Menghapus seluruh catatan |
| GET | `/api/reminder` | Mengambil pengaturan pengingat |
| PUT | `/api/reminder` | Menyimpan pengaturan pengingat |
| POST | `/api/reminder/test` | Mengirim pesan uji lewat Fonnte |
| GET | `/api/reminder/logs` | Melihat riwayat pengiriman |
| GET | `/api/reminder/run` | Endpoint scheduler; memerlukan `Authorization: Bearer <CRON_SECRET>` |

Pengaturan browser disimpan oleh server bersama pengaturan pengingat, tetapi izin notifikasi tetap harus diberikan di browser masing-masing.

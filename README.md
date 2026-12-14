# SleepCheck Student

Website statis untuk memantau kebiasaan tidur mahasiswa.

## Menjalankan dengan backend

```powershell
npm install
npm start
```

Website dan API tersedia di `http://localhost:3000`.

## Deploy ke Render (gratis, penyimpanan sementara)

`render.yaml` menyiapkan Render Web Service Free. Hubungkan repositori GitHub di Render, lalu buat Blueprint dari file tersebut. Masukkan `APP_PASSWORD` yang kuat dan `WHATSAPP_TOKEN` Fonnte pada konfigurasi environment service sebelum digunakan. Aplikasi meminta kata sandi bersama saat dibuka dan melindungi API menggunakan cookie HttpOnly.

Paket Free menggunakan filesystem sementara: database SQLite dapat hilang saat service tidur, restart, atau deploy ulang. Service Free juga dapat tidur setelah tidak aktif, sehingga scheduler pengingat WhatsApp tidak dapat diandalkan. Untuk data persisten dan pengingat terjadwal yang andal, gunakan service berbayar dengan persistent disk atau pindahkan database ke layanan terkelola dan scheduler ke worker aktif.

## Menjalankan frontend lama

Buka `index.html` langsung di browser atau jalankan server lokal:

```powershell
python -m http.server 8000
```

Kemudian buka `http://localhost:8000`.

## Fitur

- Sleep Diary dan penyimpanan catatan lokal
- Perhitungan durasi tidur melewati tengah malam
- Statistik dan grafik tujuh hari
- Evaluasi mingguan dan kuesioner singkat
- Edukasi tidur sehat
- Pengingat browser
- Pembuatan pesan WhatsApp melalui tautan `wa.me`

## API

| Method | Endpoint | Fungsi |
|---|---|---|
| GET | `/api/health` | Status server dan database |
| GET | `/api/sleep-entries` | Mengambil catatan tidur |
| POST | `/api/sleep-entries` | Menambah atau memperbarui catatan berdasarkan tanggal |
| DELETE | `/api/sleep-entries` | Menghapus seluruh catatan |
| GET | `/api/reminder` | Mengambil pengaturan pengingat |
| PUT | `/api/reminder` | Menyimpan pengaturan pengingat |
| POST | `/api/reminder/test` | Mengirim pesan WhatsApp uji coba |
| GET | `/api/reminder/logs` | Melihat riwayat pengiriman |

Catatan tidur dan pengingat disimpan dalam SQLite. Jika `API_TOKEN` dikonfigurasi, semua endpoint `/api` memerlukan header:

```text
Authorization: Bearer <API_TOKEN>
```

## Integrasi WhatsApp

Variabel environment untuk penyedia Fonnte:

```text
WHATSAPP_PROVIDER=fonnte
WHATSAPP_TOKEN=token_fonnte
WHATSAPP_API_URL=https://api.fonnte.com/send
```

Untuk penyedia lain, set `WHATSAPP_PROVIDER=generic` dan `WHATSAPP_API_URL` ke endpoint gateway. API generic mengirim JSON:

```json
{"phone":"628123456789","message":"Isi pesan"}
```

Pengiriman WhatsApp otomatis dijalankan oleh scheduler server setiap 30 detik.

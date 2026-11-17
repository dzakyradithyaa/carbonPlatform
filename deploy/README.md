# Deployment VPS Nyamplung

Target: `https://nyamplung.komunitech.id`, berdasarkan petunjuk SSH di `vps-rpld.txt`.
Kunci SSH tidak disalin ke server atau image. Direktori produksi: `/opt/nyamplung`.

## Topologi

Nginx host (HTTPS 443) → `127.0.0.1:8049` → container FastAPI, satu worker
Uvicorn + thread job → PostGIS pada jaringan Docker privat. PostgreSQL tidak
menerbitkan port host. Frontend merupakan hasil `npm run build` lokal dari
lockfile; Node.js tidak dibutuhkan saat runtime. Image Python memakai lockfile
backend yang sama. Proyek Compose bernama `nyamplung`, terpisah dari layanan lain.
Database aplikasi adalah `primestep_live`, dibuat dari `template0` agar restore
tidak bentrok dengan skema tiger/topology yang telah disiapkan pada database
default image PostGIS. Restore dijalankan dalam satu transaksi.

- `releases/20260928T020500Z`: kode, build, konfigurasi, dan dokumentasi snapshot awal.
- `current`: symlink ke release aktif.
- Release aktif terverifikasi: `20260928T022000Z`; memperbaiki bundling worker
  MapLibre v6. Release awal tetap disimpan untuk rollback frontend.
- Release `20260929T022456Z` (29 September 2026): halaman **Protokol lapangan**
  (Protokol Survei Karbon TNTP 2026) dan migrasi aditif `003_field_protocol`
  (tabel `survey_protocols`, `sample_plots`, `plot_tree_records`, `soil_samples`).
  Dipasang dengan `publish-release.sh` setelah backup `backups/live-20260929T022523Z`
  (checksum terverifikasi). Image `20260928T022000Z` tetap dapat dipakai untuk
  rollback karena tabel baru tidak dibaca kode lama.
- `documentation`: sumber Typst dan PDF teknis final (bukan direktori web publik).
- `shared/assets`: LAZ asli, analysis.f64, indeks, dan aset terdaftar.
- `shared/runtime.env`: konfigurasi privat, mode 0600; jangan kirim ke log/git.
- `shared/private/access.json`: kredensial produksi; mode 0600.
- `backups/initial-snapshot`: backup asal Windows sebelum relokasi path.
- `backups/nginx-before-*.tar.gz`: konfigurasi Nginx sebelum penambahan domain.

`DEMO_SEED=false` menonaktifkan seeding dan tombol login demo tanpa menghapus
site/survei/scan demo yang telah diimpor. Empat akun demo tetap ada, tetapi kata
sandi bawaan dirotasi pada salinan VPS. Akun admin produksi baru disediakan.
Data dan kredensial lokal tidak diubah. Sesi login lokal tidak dibawa ke VPS.

## Operasi normal (SSH pada VPS)

```sh
cd /opt/nyamplung/current
docker compose --env-file /opt/nyamplung/shared/runtime.env -f deploy/compose.vps.yaml ps
docker compose --env-file /opt/nyamplung/shared/runtime.env -f deploy/compose.vps.yaml logs --tail 100 app
curl --fail https://nyamplung.komunitech.id/api/health
```

Jangan menjalankan `docker compose config` tanpa `--quiet` pada log bersama:
interpolasi konfigurasi dapat menampilkan rahasia. Jangan memakai `down -v`.
Volume database, aset, dan kredensial bukan bagian yang dibuang saat update kode.

## Backup dan pemulihan

Backup awal dibuat menggunakan snapshot database konsisten dan telah diuji
restore pada database lokal sementara. Sesudah transfer, checksum semua aset
dan jumlah record setiap tabel diperiksa kembali sebelum relokasi path Linux.

`bash /opt/nyamplung/current/deploy/backup-vps.sh` membuat backup produksi konsisten
dengan menghentikan **aplikasi Nyamplung saja** selama dump dan pengarsipan aset;
aplikasi dinyalakan kembali melalui trap. Jalankan dalam jendela pemeliharaan.
Backup berisi rahasia dan perlu akses terbatas. Tidak ada penghapusan/retensi otomatis.
Skrip ini bukan backup tanpa downtime. Backup rutin/offsite belum dijadwalkan.

Untuk pemulihan, gunakan database/volume BARU yang terisolasi, periksa
`sha256sum -c SHA256SUMS`, restore dump, dan pulihkan aset di `/data/assets`
pada container. Cocokkan versi image/skema dan uji health, login, tiga scan, dan
checksum sebelum mengalihkan proxy. Jangan menimpa database live untuk menguji restore.
Snapshot awal masih memakai path Windows: `prepare-restored.py` melakukan
relokasi serta pengamanan akun **hanya untuk deployment pertama**, bukan rutin update.

## Update dan rollback

Pembaruan frontend saja memakai `publish-frontend-release.sh` (menolak perubahan
backend). Pembaruan backend dengan migrasi aditif memakai `publish-release.sh <tag>`:
skrip menjalankan `backup-vps.sh` terlebih dahulu (aplikasi berhenti sejenak), lalu
build, start, health check, dan kembali ke image sebelumnya bila gagal.
Simpan setiap build sebagai direktori/tag release baru. Backup database/aset
sebelum migrasi. Periksa perubahan skema dan kompatibilitas rollback; pergantian
image saja tidak membalik migrasi data. Jangan menjalankan `init-host.py`,
`prepare-host.sh`, atau `restore-first.sh` terhadap instance live yang sudah terisi.
Skrip initial restore menolak database berisi dan tidak menggunakan `DROP`/`--clean`.

## Verifikasi

Pengujian lokal 28 September 2026: 31 backend, 10 frontend, 3 browser lulus;
build produksi lulus. Backup: 23 tabel, 650 record, 6.749 file termasuk dump.
Browser smoke publik dijalankan dengan `node scripts/verify-vps.mjs` dari
`app/frontend`, memakai kredensial di `deploy/.secrets/nyamplung-access.json`.
Skrip hanya membaca data penelitian; mutasinya terbatas pada login/logout sesi uji.

Smoke publik terakhir lulus 28 September 2026: HTTPS, cookie Secure/HttpOnly,
login admin, CSRF, penolakan empat kata sandi demo bawaan, worker peta HTTP 200,
Crop LAZ 39.116.261 titik, filter tanah pada region (28.663 titik), zoom detail,
dan dua scan demo 56.320 titik. Tidak ada error JavaScript atau aset first-party
gagal dimuat. Screenshot tersimpan di `outputs/nyamplung-*.png` pada workspace.
`npm run build` juga memeriksa worker terbundel melalui `scripts/verify-build.mjs`.
Pola `?worker&url` mengikuti [MapLibre v6 / Vite](https://maplibre.org/maplibre-gl-js/docs/#installation).

Simulasi `certbot renew --cert-name nyamplung.komunitech.id --dry-run` berhasil
pada 28 September. Sertifikat aktif berlaku sampai 27 Desember 2026.
Snapshot awal memakai PostgreSQL 17.5; pembaruan keamanan image/dependensi
dan uji beban tetap perlu ditinjau berkala, bukan dianggap selesai oleh smoke test.

TLS memakai Certbot webroot; timer renewal dan hook reload Nginx dipasang.
Referensi konfigurasi: [Docker Compose services](https://docs.docker.com/reference/compose-file/services/)
dan [Certbot webroot](https://eff-certbot.readthedocs.io/en/stable/using.html#webroot).
Login wajib, cookie Secure/HttpOnly, origin HTTPS eksplisit, container non-root,
filesystem image read-only, batas CPU/RAM/PID, dan log rotation diterapkan.
Ini bukan klaim audit keamanan independen, SLA, atau uji beban multi-user.

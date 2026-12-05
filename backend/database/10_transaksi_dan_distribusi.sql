-- Jalankan sekali setelah 09. Semua nilai enum lama tetap pada posisi semula.
ALTER TABLE pesanan
  MODIFY metode_pembayaran ENUM('Bayar di kasir','Transfer bank','Saldo RakRapi','QR simulasi') NOT NULL DEFAULT 'Bayar di kasir',
  MODIFY status ENUM('Menunggu konfirmasi','Dikonfirmasi','Siap diambil','Selesai','Dibatalkan') NOT NULL DEFAULT 'Menunggu konfirmasi',
  ADD antrean ENUM('Menunggu','Dipanggil','Selesai') NULL,
  ADD diterima_oleh INT UNSIGNED NULL,
  ADD CONSTRAINT fk_pesanan_penerima FOREIGN KEY(diterima_oleh) REFERENCES users(id),
  ADD dibayar_pada DATETIME NULL,
  ADD batas_qr DATETIME NULL,
  ADD sidik_kiriman CHAR(64) NULL;
UPDATE pesanan SET antrean=IF(status_pembayaran='Sudah dibayar','Selesai','Menunggu') WHERE metode_pembayaran='Bayar di kasir';
CREATE TABLE isi_saldo (
  id INT UNSIGNED PRIMARY KEY AUTO_INCREMENT, warga_id INT UNSIGNED NOT NULL, kunci CHAR(32) NOT NULL,
  kode CHAR(23) NOT NULL UNIQUE, metode ENUM('Kasir','QR simulasi') NOT NULL, nominal INT UNSIGNED NOT NULL CHECK(nominal>0),
  dibuat DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, batas DATETIME NOT NULL,
  diterima_oleh INT UNSIGNED NULL, diterima_pada DATETIME NULL, UNIQUE(warga_id,kunci),
  FOREIGN KEY(warga_id) REFERENCES users(id), FOREIGN KEY(diterima_oleh) REFERENCES users(id)
) ENGINE=InnoDB;
CREATE TABLE mutasi_saldo (
  id INT UNSIGNED PRIMARY KEY AUTO_INCREMENT, warga_id INT UNSIGNED NOT NULL, referensi VARCHAR(64) NOT NULL UNIQUE,
  perubahan DECIMAL(32,0) NOT NULL CHECK(perubahan<>0), dibuat DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX(warga_id,id), FOREIGN KEY(warga_id) REFERENCES users(id)
) ENGINE=InnoDB;
CREATE TABLE refund (
  id INT UNSIGNED PRIMARY KEY AUTO_INCREMENT, pesanan_id INT UNSIGNED NOT NULL, kunci CHAR(32) NOT NULL,
  alasan VARCHAR(500) NOT NULL, nominal DECIMAL(32,0) NOT NULL CHECK(nominal>0), petugas_id INT UNSIGNED NOT NULL,
  bukti VARCHAR(100) NOT NULL, sidik CHAR(64) NOT NULL, dibuat DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(pesanan_id,kunci), FOREIGN KEY(pesanan_id) REFERENCES pesanan(id), FOREIGN KEY(petugas_id) REFERENCES users(id)
) ENGINE=InnoDB;
CREATE TABLE detail_refund (
  refund_id INT UNSIGNED NOT NULL, detail_id INT UNSIGNED NOT NULL, jumlah DECIMAL(12,3) NOT NULL CHECK(jumlah>0),
  kembali_stok BOOLEAN NOT NULL, PRIMARY KEY(refund_id,detail_id), FOREIGN KEY(refund_id) REFERENCES refund(id),
  FOREIGN KEY(detail_id) REFERENCES detail_pesanan(id)
) ENGINE=InnoDB;
ALTER TABLE program_bansos ADD aturan JSON NULL;
ALTER TABLE pengajuan_bansos ADD kondisi JSON NULL, ADD verifikasi VARCHAR(500) NULL,
  ADD pemeriksa INT UNSIGNED NULL, ADD kode_ambil CHAR(23) NULL UNIQUE, ADD diserahkan DATETIME NULL,
  ADD penyerah INT UNSIGNED NULL, ADD paket_disetujui VARCHAR(300) NULL,
  ADD CONSTRAINT fk_bansos_pemeriksa FOREIGN KEY(pemeriksa) REFERENCES users(id),
  ADD CONSTRAINT fk_bansos_penyerah FOREIGN KEY(penyerah) REFERENCES users(id);

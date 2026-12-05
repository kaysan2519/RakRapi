import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../config/db";
import { barang, detailPesanan, infoToko, pesanan, users } from "../config/schema";
import { KesalahanKatalog } from "../middleware/error.middleware";
import type { validasiPesanan } from "../validations/pesanan.validation";

import { catatMutasi } from "./saldo.service";
import { jumlahRefund, perseribu, riwayatRefund, rupiah } from "./refund.service";

const ringkasan = {
  antrean: pesanan.antrean,
  batas_qr: pesanan.batas_qr,
  status_qr: sql<
    string | null
  >`CASE WHEN ${pesanan.batas_qr} IS NULL THEN NULL WHEN ${pesanan.batas_qr}<=CURRENT_TIMESTAMP THEN 'Kedaluwarsa' ELSE 'Menunggu' END`.as(
    "status_qr",
  ),
  dibayar_pada: pesanan.dibayar_pada,
  id: pesanan.id,
  warga_id: pesanan.warga_id,
  nama_pemesan: pesanan.nama_pemesan,
  status: pesanan.status,
  metode_pembayaran: pesanan.metode_pembayaran,
  status_pembayaran: pesanan.status_pembayaran,
  dibuat: pesanan.dibuat,
  total_rupiah: pesanan.total_rupiah,
};

function formatJumlah(nilai: bigint) {
  return `${nilai / 1000n}.${String(nilai % 1000n).padStart(3, "0")}`;
}

function subtotal(harga: number, jumlah: string) {
  return rupiah(harga, perseribu(jumlah));
}

function kodePesanan(id: number) {
  return `RR-${String(id).padStart(4, "0")}`;
}

export async function buatPesanan(
  warga: { id: number; nama: string },
  input: ReturnType<typeof validasiPesanan>,
) {
  const filter = and(eq(pesanan.warga_id, warga.id), eq(pesanan.kunci_kirim, input.kunci));
  // Kunci unik juga menangani dua kiriman yang datang bersamaan.
  const urut = [...input.item].sort((a, b) => a.barang_id - b.barang_id);
  const sidik = createHash("sha256")
    .update(
      JSON.stringify([
        input.metode_pembayaran,
        urut.map((r) => [r.barang_id, perseribu(r.jumlah).toString(), r.satuan ?? null]),
      ]),
    )
    .digest("hex");
  const cariKiriman = async () => {
    const [row] = await db
      .select({ ...ringkasan, sidik: pesanan.sidik_kiriman })
      .from(pesanan)
      .where(filter);
    if (!row) return undefined;
    const { sidik: lama, ...data } = row;
    if (lama && lama !== sidik)
      throw new KesalahanKatalog(409, "Kunci pengiriman telah dipakai untuk pesanan berbeda.");
    return data;
  };
  const sudahAda = await cariKiriman();
  if (sudahAda) return { ...sudahAda, kode_pesanan: kodePesanan(sudahAda.id), pengambilan: "Ambil di kasir" };

  if (input.metode_pembayaran === "Transfer bank") {
    const [toko] = await db.select().from(infoToko).where(eq(infoToko.id, 1)).limit(1);
    const rekeningSiap = Boolean(
      toko?.nama_bank?.trim() && toko?.nomor_rekening?.trim() && toko?.nama_pemilik_rekening?.trim(),
    );
    if (!rekeningSiap) {
      throw new KesalahanKatalog(
        400,
        "Pembayaran transfer bank belum tersedia karena rekening toko belum dikonfigurasi pemilik.",
      );
    }
  }

  try {
    return await db.transaction(async (tx) => {
      // Ambil kunci akun sebelum INSERT mengambil kunci foreign key ke pengguna.
      await tx.select({ id: users.id }).from(users).where(eq(users.id, warga.id)).for("update");
      const [ulang] = await tx
        .select({ ...ringkasan, sidik: pesanan.sidik_kiriman })
        .from(pesanan)
        .where(filter)
        .for("update");
      if (ulang) {
        const { sidik: tersimpan, ...data } = ulang;
        if (tersimpan && tersimpan !== sidik)
          throw new KesalahanKatalog(409, "Kunci pengiriman telah dipakai untuk pesanan berbeda.");
        return { ...data, kode_pesanan: kodePesanan(data.id), pengambilan: "Ambil di kasir" };
      }
      let total = 0n;
      const rincian = [];
      // Urutan ID yang sama mencegah dua pesanan mengunci barang dalam urutan terbalik.
      for (const baris of urut) {
        const [b] = await tx.select().from(barang).where(eq(barang.id, baris.barang_id)).for("share");
        if (!b) throw new KesalahanKatalog(409, "Barang tidak tersedia lagi. Periksa keranjang.");
        if (baris.satuan !== undefined && baris.satuan !== b.satuan) {
          throw new KesalahanKatalog(409, `Satuan ${b.nama} berubah. Tambahkan kembali dari katalog.`);
        }
        if (b.satuan !== "kg" && !Number.isInteger(Number(baris.jumlah))) {
          throw new KesalahanKatalog(400, `Jumlah ${b.nama} harus bulat untuk satuan ${b.satuan}.`);
        }
        if (Number(b.stok) <= 0 || Number(b.stok) < Number(baris.jumlah)) {
          throw new KesalahanKatalog(409, `Stok ${b.nama} tidak mencukupi.`);
        }
        total += subtotal(b.harga_rupiah, baris.jumlah);
        rincian.push({
          barang_id: b.id,
          nama_barang: b.nama,
          satuan: b.satuan,
          jumlah: baris.jumlah,
          harga_rupiah: b.harga_rupiah,
        });
      }
      if (total < 1n) throw new KesalahanKatalog(400, "Total pembayaran harus sekurangnya satu rupiah.");
      const [hasil] = await tx.insert(pesanan).values({
        warga_id: warga.id,
        nama_pemesan: warga.nama,
        kunci_kirim: input.kunci,
        sidik_kiriman: sidik,
        metode_pembayaran: input.metode_pembayaran,
        status_pembayaran: input.metode_pembayaran === "Saldo RakRapi" ? "Sudah dibayar" : "Belum dibayar",
        antrean: input.metode_pembayaran === "Bayar di kasir" ? "Menunggu" : null,
        dibayar_pada: input.metode_pembayaran === "Saldo RakRapi" ? sql`CURRENT_TIMESTAMP` : null,
        batas_qr:
          input.metode_pembayaran === "QR simulasi"
            ? sql`DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 30 MINUTE)`
            : null,
        total_rupiah: total.toString(),
      });
      if (input.metode_pembayaran === "Saldo RakRapi")
        await catatMutasi(tx, warga.id, -total, kodePesanan(hasil.insertId));
      await tx.insert(detailPesanan).values(rincian.map((r) => ({ ...r, pesanan_id: hasil.insertId })));
      const [baru] = await tx.select(ringkasan).from(pesanan).where(eq(pesanan.id, hasil.insertId));
      return {
        ...baru,
        kode_pesanan: kodePesanan(baru.id),
        pengambilan: "Ambil di kasir",
        item: rincian.map((r) => ({ ...r, subtotal_rupiah: subtotal(r.harga_rupiah, r.jumlah).toString() })),
      };
    });
  } catch (error) {
    const kiriman = await cariKiriman();
    if (kiriman) return { ...kiriman, kode_pesanan: kodePesanan(kiriman.id), pengambilan: "Ambil di kasir" };
    throw error;
  }
}

export async function daftarPesanan(wargaId?: number) {
  const filter = wargaId === undefined ? undefined : eq(pesanan.warga_id, wargaId);
  const daftar = await db.select(ringkasan).from(pesanan).where(filter).orderBy(desc(pesanan.id));
  if (!daftar.length) return [];

  const ids = daftar.map((d) => d.id);
  const semuaDetail = await db
    .select()
    .from(detailPesanan)
    .where(inArray(detailPesanan.pesanan_id, ids))
    .orderBy(asc(detailPesanan.id));

  const peta = new Map<number, typeof semuaDetail>();
  for (const d of semuaDetail) {
    const arr = peta.get(d.pesanan_id) ?? [];
    arr.push(d);
    peta.set(d.pesanan_id, arr);
  }

  return daftar.map((p) => ({
    ...p,
    kode_pesanan: kodePesanan(p.id),
    pengambilan: "Ambil di kasir",
    item: (peta.get(p.id) ?? []).map((r) => ({
      ...r,
      subtotal_rupiah: subtotal(r.harga_rupiah, r.jumlah).toString(),
    })),
  }));
}

export async function ambilPesanan(id: number, wargaId?: number) {
  const filter = and(eq(pesanan.id, id), wargaId === undefined ? undefined : eq(pesanan.warga_id, wargaId));
  return db.transaction(async (tx) => {
    const [data] = await tx.select(ringkasan).from(pesanan).where(filter);
    if (!data) throw new KesalahanKatalog(404, "Pesanan tidak ditemukan.");
    const dikembalikan = await jumlahRefund(tx, id);
    const rincian = await tx
      .select()
      .from(detailPesanan)
      .where(eq(detailPesanan.pesanan_id, id))
      .orderBy(asc(detailPesanan.id));
    return {
      ...data,
      kode_pesanan: kodePesanan(data.id),
      refund: await riwayatRefund(tx, id),
      pengambilan: "Ambil di kasir",
      item: rincian.map((r) => {
        const kembali = dikembalikan.get(r.id) ?? 0n;
        const sisa = perseribu(r.jumlah) - kembali;
        return {
          ...r,
          sisa_jumlah: formatJumlah(sisa),
          jumlah_refund: formatJumlah(kembali),
          subtotal_rupiah: subtotal(r.harga_rupiah, r.jumlah).toString(),
        };
      }),
    };
  });
}

export async function konfirmasiPesanan(id: number) {
  await db.transaction(async (tx) => {
    const [data] = await tx.select().from(pesanan).where(eq(pesanan.id, id)).for("update");
    if (!data) {
      throw new KesalahanKatalog(404, "Pesanan tidak ditemukan.");
    }
    if (data.metode_pembayaran === "QR simulasi")
      throw new KesalahanKatalog(
        409,
        "Pembeli perlu memilih bayar di kasir untuk memenuhi pesanan simulasi.",
      );
    // Petugas kedua menunggu kunci, lalu membaca status yang sudah dikonfirmasi.
    if (data.status === "Dikonfirmasi") return;
    if (data.status !== "Menunggu konfirmasi") {
      throw new KesalahanKatalog(409, "Pesanan sudah melewati tahap konfirmasi.");
    }
    const rincian = await tx
      .select()
      .from(detailPesanan)
      .where(eq(detailPesanan.pesanan_id, id))
      .orderBy(asc(detailPesanan.barang_id));
    const dikembalikan = await jumlahRefund(tx, id);
    for (const r of rincian) {
      const sisa = perseribu(r.jumlah) - (dikembalikan.get(r.id) ?? 0n);
      if (!sisa) continue;
      const jumlah = formatJumlah(sisa);
      if (r.barang_id === null) {
        throw new KesalahanKatalog(409, `${r.nama_barang} sudah dihapus dari katalog.`);
      }
      const [b] = await tx.select().from(barang).where(eq(barang.id, r.barang_id)).for("update");
      if (!b || b.satuan !== r.satuan) {
        throw new KesalahanKatalog(409, `${r.nama_barang} sudah dihapus atau satuannya berubah.`);
      }
      if (perseribu(b.stok) < sisa) {
        throw new KesalahanKatalog(409, `Stok ${b.nama} tidak cukup.`);
      }
      // Jika item berikutnya gagal, MySQL membatalkan semua pengurangan pada transaksi ini.
      await tx
        .update(barang)
        .set({ stok: sql`${barang.stok} - ${jumlah}` })
        .where(eq(barang.id, b.id));
    }
    await tx.update(pesanan).set({ status: "Dikonfirmasi" }).where(eq(pesanan.id, id));
  });
  return ambilPesanan(id);
}

export async function tandaiSiapDiambil(id: number) {
  await db.transaction(async (tx) => {
    const [data] = await tx.select().from(pesanan).where(eq(pesanan.id, id)).for("update");
    if (!data) throw new KesalahanKatalog(404, "Pesanan tidak ditemukan.");
    if (data.status === "Siap diambil") return;
    if (data.status !== "Dikonfirmasi") {
      throw new KesalahanKatalog(409, "Pesanan hanya bisa ditandai Siap diambil setelah Dikonfirmasi.");
    }
    await tx.update(pesanan).set({ status: "Siap diambil" }).where(eq(pesanan.id, id));
  });
  return ambilPesanan(id);
}

export async function verifikasiPembayaran(id: number, kasir: number) {
  await db.transaction(async (tx) => {
    const [data] = await tx.select().from(pesanan).where(eq(pesanan.id, id)).for("update");
    if (!data) throw new KesalahanKatalog(404, "Pesanan tidak ditemukan.");
    if (data.status === "Menunggu konfirmasi") {
      throw new KesalahanKatalog(409, "Konfirmasi pesanan terlebih dahulu sebelum memverifikasi pembayaran.");
    }
    if (data.status_pembayaran === "Sudah dibayar") return;
    if (data.metode_pembayaran === "QR simulasi" || data.metode_pembayaran === "Saldo RakRapi") {
      throw new KesalahanKatalog(409, "Metode ini tidak dapat diverifikasi secara manual.");
    }
    await tx
      .update(pesanan)
      .set({
        status_pembayaran: "Sudah dibayar",
        diterima_oleh: kasir,
        dibayar_pada: sql`CURRENT_TIMESTAMP`,
        antrean: data.antrean ? "Selesai" : null,
      })
      .where(eq(pesanan.id, id));
  });
  return ambilPesanan(id);
}

export async function selesaikanPesanan(id: number) {
  await db.transaction(async (tx) => {
    const [data] = await tx.select().from(pesanan).where(eq(pesanan.id, id)).for("update");
    if (!data) throw new KesalahanKatalog(404, "Pesanan tidak ditemukan.");
    if (data.status === "Selesai") return;
    if (data.status !== "Siap diambil") {
      throw new KesalahanKatalog(409, "Pesanan harus berstatus Siap diambil sebelum diselesaikan.");
    }
    if (data.status_pembayaran !== "Sudah dibayar") {
      throw new KesalahanKatalog(
        409,
        "Pembayaran belum diverifikasi. Catat pembayaran sebelum menyelesaikan pesanan.",
      );
    }
    await tx.update(pesanan).set({ status: "Selesai" }).where(eq(pesanan.id, id));
  });
  return ambilPesanan(id);
}

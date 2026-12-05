import { createHash } from "node:crypto";
import { asc, eq, sql } from "drizzle-orm";
import { db } from "../config/db";
import { barang, detailPesanan, pesanan } from "../config/schema";
import { KesalahanKatalog } from "../middleware/error.middleware";
import { bilanganBulat, namaValid } from "../validations/umum.validation";
import { baris, catatMutasi, kunciValid, type Transaksi } from "./saldo.service";

export function perseribu(jumlah: string) {
  const [bulat, pecahan = ""] = jumlah.split(".");
  return BigInt(bulat + pecahan.padEnd(3, "0"));
}
export function rupiah(harga: number, jumlah: bigint) {
  return (BigInt(harga) * jumlah + 500n) / 1000n;
}
export async function jumlahRefund(tx: Transaksi, pesananId: number) {
  const rows = await baris<{ detail_id: number; jumlah: string }>(
    tx,
    sql`
    SELECT d.detail_id, SUM(d.jumlah) jumlah FROM detail_refund d JOIN refund r ON r.id=d.refund_id
    WHERE r.pesanan_id=${pesananId} GROUP BY d.detail_id`,
  );
  return new Map(rows.map((r) => [r.detail_id, perseribu(r.jumlah)]));
}
export async function riwayatRefund(tx: Transaksi, id: number) {
  return baris(
    tx,
    sql`SELECT id,alasan,nominal,dibuat,'Dikembalikan' AS status FROM refund WHERE pesanan_id=${id} ORDER BY id DESC`,
  );
}
export async function kembalikanDana(id: number, petugas: number, body: Record<string, unknown>) {
  const kunci = kunciValid(body.kunci);
  const alasan = namaValid(body.alasan, 500, "Alasan refund");
  if (!Array.isArray(body.item) || !body.item.length)
    throw new KesalahanKatalog(400, "Pilih barang yang dikembalikan.");
  const pilihan = new Map<number, { jumlah: string; kembali: boolean }>();
  for (const item of body.item) {
    const detail = bilanganBulat(item?.detail_id, 1, "ID detail");
    const jumlah = String(item.jumlah);
    if (
      pilihan.has(detail) ||
      !/^\d{1,9}(\.\d{1,3})?$/.test(jumlah) ||
      perseribu(jumlah) <= 0n ||
      typeof item.kembali_stok !== "boolean"
    ) {
      throw new KesalahanKatalog(400, "Periksa jumlah dan kondisi pengembalian barang.");
    }
    pilihan.set(detail, { jumlah, kembali: item.kembali_stok });
  }
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(pesanan).where(eq(pesanan.id, id)).for("update");
    if (!p) throw new KesalahanKatalog(404, "Pesanan tidak ditemukan.");
    const sidik = createHash("sha256")
      .update(JSON.stringify([alasan, body.bukti ?? "", [...pilihan].sort(([a], [b]) => a - b)]))
      .digest("hex");
    const [lama] = await baris<{ id: number; nominal: string; sidik: string }>(
      tx,
      sql`SELECT id,nominal,sidik FROM refund WHERE pesanan_id=${id} AND kunci=${kunci}`,
    );
    if (lama) {
      if (lama.sidik !== sidik)
        throw new KesalahanKatalog(409, "Kunci refund sudah digunakan untuk isian berbeda.");
      return { id: lama.id, nominal: lama.nominal };
    }
    if (p.status_pembayaran !== "Sudah dibayar" || p.status === "Dibatalkan")
      throw new KesalahanKatalog(409, "Pesanan belum dibayar atau sudah dikembalikan seluruhnya.");
    const bukti =
      p.metode_pembayaran === "Saldo RakRapi"
        ? "Mutasi saldo"
        : namaValid(body.bukti, 100, "Referensi pengembalian melalui metode asal");
    const semua = await tx
      .select()
      .from(detailPesanan)
      .where(eq(detailPesanan.pesanan_id, id))
      .orderBy(asc(detailPesanan.barang_id));
    const sebelumnya = await jumlahRefund(tx, id);
    let nominal = 0n,
      sisa = 0n,
      cocok = 0;
    for (const row of semua) {
      const item = pilihan.get(row.id);
      const awal = perseribu(row.jumlah) - (sebelumnya.get(row.id) ?? 0n);
      const akhir = awal - (item ? perseribu(item.jumlah) : 0n);
      if (akhir < 0n) throw new KesalahanKatalog(409, "Jumlah refund melebihi sisa barang.");
      sisa += akhir;
      if (!item) continue;
      cocok++;
      if (row.satuan !== "kg" && perseribu(item.jumlah) % 1000n !== 0n)
        throw new KesalahanKatalog(400, "Satuan ini harus bulat.");
      nominal += rupiah(row.harga_rupiah, awal) - rupiah(row.harga_rupiah, akhir);
      if (item.kembali) {
        if (p.status === "Menunggu konfirmasi" || !row.barang_id)
          throw new KesalahanKatalog(409, "Stok barang ini tidak dapat dikembalikan.");
        const [b] = await tx.select().from(barang).where(eq(barang.id, row.barang_id)).for("update");
        if (!b || b.satuan !== row.satuan) throw new KesalahanKatalog(409, "Satuan katalog berubah.");
        await tx
          .update(barang)
          .set({ stok: sql`${barang.stok} + ${item.jumlah}` })
          .where(eq(barang.id, b.id));
      }
    }
    if (cocok !== pilihan.size || nominal <= 0n)
      throw new KesalahanKatalog(400, "Periksa barang dan nominal refund.");
    const [jumlah] = await baris<{ total: string }>(
      tx,
      sql`SELECT COALESCE(SUM(nominal),0) AS total FROM refund WHERE pesanan_id=${id}`,
    );
    if (BigInt(jumlah.total) + nominal > BigInt(p.total_rupiah))
      throw new KesalahanKatalog(409, "Nilai refund melebihi pembayaran.");
    const [hasil] =
      await tx.execute(sql`INSERT INTO refund(pesanan_id,kunci,alasan,nominal,petugas_id,bukti,sidik)
      VALUES(${id},${kunci},${alasan},${nominal.toString()},${petugas},${bukti},${sidik})`);
    for (const [detail, item] of pilihan)
      await tx.execute(sql`INSERT INTO detail_refund(refund_id,detail_id,jumlah,kembali_stok)
      VALUES(${hasil.insertId},${detail},${item.jumlah},${item.kembali})`);
    if (p.metode_pembayaran === "Saldo RakRapi")
      await catatMutasi(tx, p.warga_id, nominal, "Refund #" + hasil.insertId);
    if (!sisa) await tx.update(pesanan).set({ status: "Dibatalkan" }).where(eq(pesanan.id, id));
    return { id: hasil.insertId, nominal: nominal.toString() };
  });
}

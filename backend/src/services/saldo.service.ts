import { randomBytes } from "node:crypto";
import { eq, sql, type SQL } from "drizzle-orm";
import { db } from "../config/db";
import { users } from "../config/schema";
import { KesalahanKatalog } from "../middleware/error.middleware";
import { bilanganBulat } from "../validations/umum.validation";

export type Transaksi = Parameters<Parameters<typeof db.transaction>[0]>[0];
export async function baris<T>(koneksi: Transaksi | typeof db, query: SQL): Promise<T[]> {
  const [rows] = await koneksi.execute(query);
  return rows as unknown as T[];
}
export function kunciValid(nilai: unknown) {
  if (typeof nilai !== "string" || !/^[a-f0-9]{32}$/.test(nilai))
    throw new KesalahanKatalog(400, "Kunci permintaan tidak valid.");
  return nilai;
}
export function kodeUnik(awalan: string) {
  return awalan + "-" + randomBytes(10).toString("hex").toUpperCase();
}
export async function catatMutasi(tx: Transaksi, warga: number, perubahan: bigint, referensi: string) {
  // Semua penulis mengambil kunci pengguna yang sama sebelum membaca buku saldo.
  await tx.select({ id: users.id }).from(users).where(eq(users.id, warga)).for("update");
  const entri = await baris<{ perubahan: string }>(
    tx,
    sql`SELECT perubahan FROM mutasi_saldo WHERE warga_id=${warga} FOR UPDATE`,
  );
  const saldo = entri.reduce((total, row) => total + BigInt(row.perubahan), 0n);
  if (saldo + perubahan < 0n) throw new KesalahanKatalog(409, "Saldo tidak mencukupi.");
  await tx.execute(
    sql`INSERT INTO mutasi_saldo(warga_id,perubahan,referensi) VALUES(${warga},${perubahan.toString()},${referensi})`,
  );
}
const kolom = sql`i.kode,i.nominal,i.metode,i.dibuat,i.batas,i.diterima_pada,u.nama,
  CASE WHEN i.diterima_pada IS NOT NULL THEN 'Diterima' WHEN i.batas<=CURRENT_TIMESTAMP THEN 'Kedaluwarsa' ELSE 'Menunggu' END AS status`;
export async function ringkasanSaldo(id: number, kasir: boolean) {
  const filter = kasir
    ? sql`WHERE i.metode='Kasir' AND i.diterima_pada IS NULL AND i.batas>CURRENT_TIMESTAMP`
    : sql`WHERE i.warga_id=${id}`;
  return db.transaction(async (tx) => {
    const topup = await baris(
      tx,
      sql`SELECT ${kolom} FROM isi_saldo i JOIN users u ON u.id=i.warga_id ${filter} ORDER BY i.id DESC`,
    );
    if (kasir) return { topup };
    const mutasi = await baris<{ perubahan: string }>(
      tx,
      sql`SELECT referensi,perubahan,dibuat FROM mutasi_saldo WHERE warga_id=${id} ORDER BY id DESC`,
    );
    return { topup, mutasi, saldo: mutasi.reduce((n, r) => n + BigInt(r.perubahan), 0n).toString() };
  });
}
export async function buatTopup(warga: number, input: Record<string, unknown>) {
  const nominal = bilanganBulat(input.nominal, 1, "Nominal");
  const metode = input.metode;
  if (metode !== "Kasir" && metode !== "QR simulasi") throw new KesalahanKatalog(400, "Pilih metode top-up.");
  const kunci = kunciValid(input.kunci);
  const kode = kodeUnik(metode === "Kasir" ? "TU" : "SQ");
  return db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, warga)).for("update");
    const [lama] = await baris<{ kode: string; nominal: number; metode: string }>(
      tx,
      sql`SELECT kode,nominal,metode FROM isi_saldo WHERE warga_id=${warga} AND kunci=${kunci} FOR UPDATE`,
    );
    if (lama) {
      if (lama.nominal !== nominal || lama.metode !== metode)
        throw new KesalahanKatalog(409, "Kunci telah dipakai untuk transaksi lain.");
      return lama;
    }
    await tx.execute(sql`INSERT INTO isi_saldo(warga_id,kunci,kode,metode,nominal,batas) VALUES
      (${warga},${kunci},${kode},${metode},${nominal},DATE_ADD(CURRENT_TIMESTAMP,INTERVAL 30 MINUTE))`);
    return { kode, nominal, metode };
  });
}
export async function terimaTopup(kode: string, kasir: number) {
  return db.transaction(async (tx) => {
    const [row] = await baris<{
      warga_id: number;
      nominal: number;
      diterima_pada: unknown;
      aktif: number;
      metode: string;
    }>(
      tx,
      sql`
      SELECT warga_id,nominal,diterima_pada,batas>CURRENT_TIMESTAMP AS aktif,metode FROM isi_saldo WHERE kode=${kode} FOR UPDATE`,
    );
    if (!row) throw new KesalahanKatalog(404, "Kode transaksi tidak ditemukan.");
    if (row.metode !== "Kasir") throw new KesalahanKatalog(409, "Simulasi QR tidak menambah saldo.");
    if (row.diterima_pada) return { kode, status: "Diterima" };
    if (!row.aktif) throw new KesalahanKatalog(409, "Transaksi sudah kedaluwarsa.");
    await catatMutasi(tx, row.warga_id, BigInt(row.nominal), kode);
    await tx.execute(
      sql`UPDATE isi_saldo SET diterima_oleh=${kasir},diterima_pada=CURRENT_TIMESTAMP WHERE kode=${kode}`,
    );
    return { kode, status: "Diterima" };
  });
}

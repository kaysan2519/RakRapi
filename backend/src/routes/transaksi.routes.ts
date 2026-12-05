import { Router } from "express";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../config/db";
import { pesanan } from "../config/schema";
import { perluLogin, perluRole } from "../middleware/akses.middleware";
import { KesalahanKatalog } from "../middleware/error.middleware";
import { bilanganBulat } from "../validations/umum.validation";
import { baris, buatTopup, ringkasanSaldo, terimaTopup } from "../services/saldo.service";
import { kembalikanDana } from "../services/refund.service";

export const transaksiRouter = Router();
transaksiRouter.use(perluLogin, (_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
const kasir = perluRole("pegawai", "pemilik");
const warga = perluRole("warga");
const idPesanan = (nilai: unknown) => bilanganBulat(nilai, 1, "ID pesanan");
transaksiRouter.get("/kode/:kode", async (req, res) => {
  const kode = String(req.params.kode).toUpperCase();
  const akun = res.locals.user;
  const milik = akun.role === "warga" ? sql`AND warga_id=${akun.id}` : sql``;
  let data: unknown;
  if (/^(TU|SQ)-[A-F0-9]{20}$/.test(kode)) {
    [data] = await baris(
      db,
      sql`SELECT i.kode,i.nominal,i.metode,u.nama,i.batas,
      CASE WHEN i.diterima_pada IS NOT NULL THEN 'Diterima' WHEN i.batas<=CURRENT_TIMESTAMP THEN 'Kedaluwarsa' ELSE 'Menunggu' END AS status
      FROM isi_saldo i JOIN users u ON u.id=i.warga_id WHERE kode=${kode} ${milik}`,
    );
  } else {
    const m = /^(RR|A|SP)-(\d{1,10})$/.exec(kode);
    if (m) {
      const syarat =
        m[1] === "A"
          ? sql`AND antrean IS NOT NULL`
          : m[1] === "SP"
            ? sql`AND metode_pembayaran='QR simulasi'`
            : sql``;
      [data] = await baris(
        db,
        sql`SELECT id,status,status_pembayaran,antrean,total_rupiah,batas_qr,
        IF(batas_qr<=CURRENT_TIMESTAMP,'Kedaluwarsa','Menunggu') AS status_qr
        FROM pesanan WHERE id=${Number(m[2])} ${milik} ${syarat}`,
      );
    }
  }
  if (!data) throw new KesalahanKatalog(404, "Kode transaksi tidak ditemukan.");
  res.json({ data });
});
transaksiRouter.get("/saldo", async (_req, res) => {
  const akun = res.locals.user;
  res.json({ data: await ringkasanSaldo(akun.id, akun.role !== "warga") });
});
transaksiRouter.post("/topup", warga, async (req, res) => {
  res.status(201).json({ data: await buatTopup(res.locals.user.id, req.body ?? {}) });
});
transaksiRouter.post("/topup/:kode/terima", kasir, async (req, res) => {
  if (req.body?.uang_diterima !== true)
    throw new KesalahanKatalog(400, "Konfirmasi penerimaan uang terlebih dahulu.");
  res.json({ data: await terimaTopup(String(req.params.kode), res.locals.user.id) });
});
transaksiRouter.get("/antrean", kasir, async (_req, res) => {
  const data = await db
    .select({
      id: pesanan.id,
      nama: pesanan.nama_pemesan,
      antrean: pesanan.antrean,
      total: pesanan.total_rupiah,
    })
    .from(pesanan)
    .where(inArray(pesanan.antrean, ["Menunggu", "Dipanggil"]))
    .orderBy(asc(pesanan.id));
  res.json({ data });
});
transaksiRouter.post("/antrean/:id/panggil", kasir, async (req, res) => {
  const id = idPesanan(req.params.id);
  const data = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(pesanan).where(eq(pesanan.id, id)).for("update");
    if (!row || !row.antrean || row.antrean === "Selesai")
      throw new KesalahanKatalog(409, "Antrean sudah selesai atau tidak tersedia.");
    await tx.update(pesanan).set({ antrean: "Dipanggil" }).where(eq(pesanan.id, id));
    return { id, antrean: "Dipanggil" };
  });
  res.json({ data });
});
transaksiRouter.post("/pesanan/:id/kasir", warga, async (req, res) => {
  const id = idPesanan(req.params.id);
  const filter = and(eq(pesanan.id, id), eq(pesanan.warga_id, res.locals.user.id));
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(pesanan).where(filter).for("update");
    if (!p) throw new KesalahanKatalog(404, "Pesanan tidak ditemukan.");
    if (p.metode_pembayaran === "Bayar di kasir") return;
    if (p.metode_pembayaran !== "QR simulasi" || p.status_pembayaran !== "Belum dibayar")
      throw new KesalahanKatalog(409, "Metode tidak dapat diubah.");
    await tx
      .update(pesanan)
      .set({ metode_pembayaran: "Bayar di kasir", antrean: "Menunggu", batas_qr: null })
      .where(filter);
  });
  res.json({ data: { id } });
});
transaksiRouter.post("/pesanan/:id/refund", perluRole("pemilik"), async (req, res) => {
  res
    .status(201)
    .json({ data: await kembalikanDana(idPesanan(req.params.id), res.locals.user.id, req.body ?? {}) });
});

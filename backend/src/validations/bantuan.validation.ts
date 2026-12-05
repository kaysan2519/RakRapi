import { KesalahanKatalog } from "../middleware/error.middleware";
import { bilanganBulat, namaValid, teksOpsional } from "./umum.validation";

type Isian = Record<string, string>;
function objek(nilai: unknown): Record<string, unknown> {
  if (!nilai || typeof nilai !== "object" || Array.isArray(nilai))
    throw new KesalahanKatalog(400, "Isian bantuan tidak valid.");
  return nilai as Record<string, unknown>;
}
export function dataPemohon(nilai: unknown): Isian {
  const input = objek(nilai),
    hasil: Isian = {};
  for (const key of [
    "alamat",
    "kota",
    "kecamatan",
    "kelurahan",
    "rt_rw",
    "nomor_rumah",
    "pekerjaan",
    "sumber_penghasilan",
    "kondisi_ekonomi",
  ]) {
    hasil[key] = namaValid(input[key], 300, key.replaceAll("_", " "));
  }
  for (const key of ["penghasilan", "tanggungan", "penghasilan_keluarga"]) {
    if (key === "penghasilan_keluarga" && !input[key]) continue;
    hasil[key] = String(bilanganBulat(input[key], 0, key.replaceAll("_", " ")));
  }
  return hasil;
}
export function aturanProgram(nilai: unknown): Isian {
  let raw = nilai;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      throw new KesalahanKatalog(400, "Aturan program tidak valid.");
    }
  }
  const input = objek(raw),
    hasil: Isian = {};
  for (const key of ["wilayah", "paket", "prioritas"]) hasil[key] = teksOpsional(input[key], 200, key);
  for (const key of ["minimum", "maksimum", "jumlah", "tanggungan_prioritas"]) {
    if (input[key] !== undefined && input[key] !== null && input[key] !== "")
      hasil[key] = String(bilanganBulat(input[key], key === "jumlah" ? 1 : 0, key));
  }
  for (const key of ["mulai", "akhir"]) {
    if (!input[key]) continue;
    const waktu = String(input[key]);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(waktu) ||
      !Number.isFinite(Date.parse(waktu)) ||
      new Date(waktu).toISOString().slice(0, 10) !== waktu
    )
      throw new KesalahanKatalog(400, "Tanggal program tidak valid.");
    hasil[key] = waktu;
  }
  if (
    (hasil.akhir && hasil.mulai && hasil.akhir < hasil.mulai) ||
    (hasil.minimum && hasil.maksimum && Number(hasil.minimum) > Number(hasil.maksimum))
  )
    throw new KesalahanKatalog(400, "Urutan batas program tidak valid.");
  return hasil;
}
export function rekomendasi(aturan: Isian | null, kondisi: Isian | null, jenis: string) {
  if (!kondisi || !aturan) return "Tinjau kondisi pemohon secara manual";
  const pendapatan = Number(kondisi.penghasilan),
    wilayah = aturan.wilayah?.trim().toLowerCase();
  const cocok =
    (!wilayah || ["kota", "kecamatan", "kelurahan"].some((k) => kondisi[k]?.toLowerCase() === wilayah)) &&
    (!aturan.minimum || pendapatan >= Number(aturan.minimum)) &&
    (!aturan.maksimum || pendapatan <= Number(aturan.maksimum));
  const prioritas =
    aturan.tanggungan_prioritas && Number(kondisi.tanggungan) >= Number(aturan.tanggungan_prioritas)
      ? "Prioritas tanggungan keluarga"
      : null;
  return cocok
    ? [aturan.paket || jenis, aturan.jumlah && aturan.jumlah + " unit", prioritas, aturan.prioritas]
        .filter(Boolean)
        .join(" · ")
    : "Perlu tinjauan wilayah atau penghasilan";
}

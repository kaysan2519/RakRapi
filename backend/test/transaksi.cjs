const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");

test("REST transaksi dan bantuan pada skema QA terisolasi", { skip: !process.env.QA_PASSWORD }, async (t) => {
  assert.match(process.env.DB_NAME, /^rakrapi_qa_[a-f0-9]{8}$/);
  const { app } = require("../dist/app"),
    { pool } = require("../dist/config/db");
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  });
  const api = "http://127.0.0.1:" + server.address().port + "/api";
  const key = () => randomBytes(16).toString("hex");
  async function http(method, path, token, body, status = 200) {
    const r = await fetch(api + path, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
      body: JSON.stringify(body),
    });
    const d = await r.json();
    assert.equal(r.status, status, method + " " + path + " " + (d.pesan ?? ""));
    return d.data ?? d;
  }
  const password = process.env.QA_PASSWORD;
  const login = async (email) => (await http("POST", "/auth/login", null, { email, password })).token;
  const owner = await login("pemilik@rakrapi.test"),
    staff = await login("pegawai@rakrapi.test"),
    other = await login("warga@rakrapi.test");
  const email = "uji-" + key() + "@rakrapi.test";
  await http("POST", "/auth/register", null, { nama: "Pembeli uji terisolasi", email, password }, 201);
  const buyer = await login(email);
  const [barang] = await http("GET", "/barang", buyer);
  const asal = Number(barang.stok);
  assert.equal(barang.harga_rupiah, 1500);
  const saldo = async () => (await http("GET", "/transaksi/saldo", buyer)).saldo;
  let topup, order, item;
  const bayar = (metode, jumlah, kunci = key()) => ({
    metode_pembayaran: metode,
    kunci_kirim: kunci,
    item: [{ barang_id: barang.id, jumlah }],
  });
  await t.test("Login tiga peran, kepemilikan dan saldo awal", async () => {
    for (const [token, role] of [
      [owner, "pemilik"],
      [staff, "pegawai"],
      [buyer, "warga"],
    ])
      assert.equal((await http("GET", "/auth/me", token)).user.role, role);
    await http("GET", "/transaksi/saldo", null, undefined, 401);
    await http("GET", "/transaksi/antrean", buyer, undefined, 403);
    await http("POST", "/pesanan", buyer, bayar("Saldo RakRapi", 1), 409);
    assert.equal(await saldo(), "0");
  });
  await t.test("Top-up kasir paralel, kedaluwarsa dan buku saldo", async () => {
    const body = { nominal: 10000, metode: "Kasir", kunci: key() };
    const kirim = () => http("POST", "/transaksi/topup", buyer, body, 201);
    const [a, b] = await Promise.all([kirim(), kirim()]);
    assert.equal(a.kode, b.kode);
    topup = a.kode;
    await http("POST", "/transaksi/topup", buyer, { ...body, nominal: 100 }, 409);
    await http("GET", "/transaksi/kode/" + topup, other, undefined, 404);
    const path = "/transaksi/topup/" + topup + "/terima";
    await http("POST", path, buyer, { uang_diterima: true }, 403);
    await http("POST", path, staff, {}, 400);
    await Promise.all([1, 2].map(() => http("POST", path, staff, { uang_diterima: true })));
    assert.equal(await saldo(), "10000");
    const basi = await http("POST", "/transaksi/topup", buyer, { ...body, kunci: key() }, 201);
    await pool.execute(
      "UPDATE isi_saldo SET batas=DATE_SUB(CURRENT_TIMESTAMP,INTERVAL 1 MINUTE) WHERE kode=?",
      [basi.kode],
    );
    await http("POST", "/transaksi/topup/" + basi.kode + "/terima", staff, { uang_diterima: true }, 409);
  });
  await t.test("Pembayaran saldo, replay pesanan, partial lalu full refund, stok", async () => {
    const body = bayar("Saldo RakRapi", 3);
    const [p, q] = await Promise.all([1, 2].map(() => http("POST", "/pesanan", buyer, body, 201)));
    order = p.id;
    assert.equal(q.id, p.id);
    assert.equal(await saldo(), "5500");
    await http("POST", "/pesanan", buyer, bayar("Saldo RakRapi", 1, body.kunci_kirim), 409);
    await http("GET", "/pesanan/" + order, other, undefined, 404);
    item = (await http("GET", "/pesanan/" + order, buyer)).item[0].id;
    const path = "/transaksi/pesanan/" + order + "/refund";
    const refund = {
      kunci: key(),
      alasan: "Satu barang tidak tersedia dalam pengujian",
      item: [{ detail_id: item, jumlah: "1", kembali_stok: false }],
    };
    await http("POST", path, staff, refund, 403);
    const [a, b] = await Promise.all([1, 2].map(() => http("POST", path, owner, refund, 201)));
    assert.equal(a.id, b.id);
    assert.equal(await saldo(), "7000");
    assert.equal((await http("GET", "/pesanan/" + order, buyer)).item[0].sisa_jumlah, "2.000");
    await http("POST", path, owner, { ...refund, alasan: "Berbeda" }, 409);
    await http("PATCH", "/pesanan/" + order + "/konfirmasi", staff);
    assert.equal(Number((await http("GET", "/barang/" + barang.id, buyer)).stok), asal - 2);
    await http(
      "POST",
      path,
      owner,
      { ...refund, kunci: key(), item: [{ detail_id: item, jumlah: "3", kembali_stok: true }] },
      409,
    );
    await http(
      "POST",
      path,
      owner,
      { ...refund, kunci: key(), item: [{ detail_id: item, jumlah: "2", kembali_stok: true }] },
      201,
    );
    assert.equal(await saldo(), "10000");
    assert.equal(Number((await http("GET", "/barang/" + barang.id, buyer)).stok), asal);
    assert.equal((await http("GET", "/pesanan/" + order, buyer)).status, "Dibatalkan");
  });
  await t.test("QR simulasi, antrean, pelunasan tunai dan refund metode asal", async () => {
    const sim = await http(
      "POST",
      "/transaksi/topup",
      buyer,
      { kunci: key(), metode: "QR simulasi", nominal: 2000 },
      201,
    );
    await http("GET", "/transaksi/kode/" + sim.kode, buyer);
    await http("POST", "/transaksi/topup/" + sim.kode + "/terima", staff, { uang_diterima: true }, 409);
    const p = await http("POST", "/pesanan", buyer, bayar("QR simulasi", 1), 201);
    await http("GET", "/transaksi/kode/SP-" + p.id, buyer);
    await http("PATCH", "/pesanan/" + p.id + "/bayar", staff, undefined, 409);
    await http("POST", "/transaksi/pesanan/" + p.id + "/kasir", buyer, {});
    const queue = await http("GET", "/transaksi/antrean", staff);
    assert.ok(queue.some((r) => r.id === p.id));
    await http("POST", "/transaksi/antrean/" + p.id + "/panggil", staff, {});
    assert.equal((await http("GET", "/transaksi/kode/A-" + p.id, buyer)).antrean, "Dipanggil");
    for (const op of ["konfirmasi", "bayar", "siap", "selesai"])
      await http("PATCH", "/pesanan/" + p.id + "/" + op, staff);
    const selesai = await http("GET", "/pesanan/" + p.id, buyer);
    assert.equal(selesai.antrean, "Selesai");
    assert.equal(selesai.status_pembayaran, "Sudah dibayar");
    const refund = {
      kunci: key(),
      alasan: "Pengembalian simulasi QA",
      item: [{ detail_id: selesai.item[0].id, jumlah: "1", kembali_stok: true }],
    };
    await http("POST", "/transaksi/pesanan/" + p.id + "/refund", owner, refund, 400);
    await http(
      "POST",
      "/transaksi/pesanan/" + p.id + "/refund",
      owner,
      { ...refund, bukti: "Bukti tunai QA " + p.id },
      201,
    );
    assert.equal(await saldo(), "10000");
  });
  await t.test("Dua pesanan berbeda tidak bisa memakai rupiah yang sama", async () => {
    const minta = () =>
      fetch(api + "/pesanan", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + buyer },
        body: JSON.stringify(bayar("Saldo RakRapi", 4)),
      });
    const hasil = await Promise.all([minta(), minta()]);
    assert.deepEqual(hasil.map((r) => r.status).sort(), [201, 409]);
    assert.equal(await saldo(), "4000");
    const dibuat = (await hasil.find((r) => r.status === 201).json()).data;
    const detail = await http("GET", "/pesanan/" + dibuat.id, buyer);
    await http(
      "POST",
      "/transaksi/pesanan/" + dibuat.id + "/refund",
      owner,
      {
        kunci: key(),
        alasan: "Pembatalan QA",
        item: [{ detail_id: detail.item[0].id, jumlah: "4", kembali_stok: false }],
      },
      201,
    );
    assert.equal(await saldo(), "10000");
  });
  await t.test("Bansos privat, kuota, keputusan, klaim dan penyerahan tunggal", async () => {
    const program = await http(
      "POST",
      "/bansos",
      owner,
      {
        nama: "Program QA " + key().slice(0, 6),
        kuota: 1,
        jenis_bantuan: "Paket QA",
        aturan: { wilayah: "Wilayah QA", paket: "Beras uji", jumlah: "2", tanggungan_prioritas: "1" },
      },
      201,
    );
    const kondisi = {
      alamat: "Alamat uji",
      kota: "Wilayah QA",
      kecamatan: "Kecamatan uji",
      kelurahan: "Kelurahan uji",
      rt_rw: "01/01",
      nomor_rumah: "QA",
      pekerjaan: "Uji",
      sumber_penghasilan: "Uji",
      kondisi_ekonomi: "Simulasi",
      penghasilan: "0",
      tanggungan: "1",
    };
    const body = { keterangan: "Uji terisolasi", kondisi };
    const p = await http("POST", "/bansos/" + program.id + "/ajukan", buyer, body, 201);
    await http("POST", "/bansos/" + program.id + "/ajukan", buyer, body, 409);
    const kedua = await http("POST", "/bansos/" + program.id + "/ajukan", other, body, 201);
    const lain = await http("GET", "/bansos/pengajuan/saya", other);
    assert.ok(!lain.some((r) => r.id === p.id));
    await http("GET", "/bansos/pengajuan", staff, undefined, 403);
    const keputusan = {
      status: "Disetujui",
      verifikasi: "Kondisi diperiksa pada lingkungan QA",
      paket: "Beras uji 2 unit",
    };
    await http("PATCH", "/bansos/pengajuan/" + p.id, owner, keputusan);
    await http("PATCH", "/bansos/pengajuan/" + kedua.id, owner, keputusan, 409);
    const [milik] = await http("GET", "/bansos/pengajuan/saya", buyer);
    assert.match(milik.kode_ambil, /^BS-/);
    assert.match(milik.rekomendasi, /Beras.*Prioritas tanggungan keluarga/);
    const jalur = "/bansos/pengajuan/" + p.id + "/serahkan";
    await http("POST", jalur, owner, { kode: "salah" }, 409);
    await http("PATCH", "/bansos/" + program.id, owner, { aturan: { mulai: "2099-12-31" } });
    await http("POST", jalur, owner, { kode: milik.kode_ambil }, 409);
    await http("PATCH", "/bansos/" + program.id, owner, { aturan: {} });
    const serah = () =>
      fetch(api + jalur, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + owner },
        body: JSON.stringify({ kode: milik.kode_ambil }),
      });
    const respons = await Promise.all([serah(), serah()]);
    assert.deepEqual(respons.map((r) => r.status).sort(), [200, 409]);
    const [akhir] = await http("GET", "/bansos/pengajuan/saya", buyer);
    assert.ok(akhir.diserahkan);
    assert.equal(akhir.kode_ambil, null);
  });
});

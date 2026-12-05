import 'dart:math';
import 'package:flutter/material.dart';
import 'api.dart';
import 'katalog.dart';

import 'widgets/kode_transaksi.dart';

String kunciTransaksi() {
  final acak = Random.secure();
  return List.generate(
    16,
    (_) => acak.nextInt(256).toRadixString(16).padLeft(2, '0'),
  ).join();
}

Future<bool> formTransaksi(
  BuildContext context, {
  required String judul,
  required String tombol,
  required Map<String, String> kolom,
  required Future<void> Function(Map<String, String>) kirim,
  Map<String, String> awal = const {},
  Set<String> angka = const {},
  String? info,
}) async {
  final nilai = {...awal};
  bool sibuk = false;
  String? gagal;
  return await showDialog<bool>(
        context: context,
        barrierDismissible: false,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, ubah) => PopScope(
            canPop: !sibuk,
            child: AlertDialog(
              title: Text(judul),
              content: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (info != null) Text(info),
                    for (final entry in kolom.entries)
                      Padding(
                        padding: const EdgeInsets.only(top: 12),
                        child: TextFormField(
                          initialValue: nilai[entry.key],
                          enabled: !sibuk,
                          keyboardType: angka.contains(entry.key)
                              ? const TextInputType.numberWithOptions(
                                  decimal: true,
                                )
                              : TextInputType.text,
                          decoration: InputDecoration(labelText: entry.value),
                          onChanged: (v) => nilai[entry.key] = v.trim(),
                        ),
                      ),
                    if (gagal != null) PesanGagal(gagal!),
                  ],
                ),
              ),
              actions: [
                TextButton(
                  onPressed: sibuk ? null : () => Navigator.pop(ctx, false),
                  child: const Text('Batal'),
                ),
                FilledButton(
                  onPressed: sibuk
                      ? null
                      : () async {
                          ubah(() {
                            sibuk = true;
                            gagal = null;
                          });
                          try {
                            await kirim(nilai);
                            if (ctx.mounted) Navigator.pop(ctx, true);
                          } catch (e) {
                            if (ctx.mounted) {
                              ubah(() {
                                gagal = e.toString();
                                sibuk = false;
                              });
                            }
                          }
                        },
                  child: Text(sibuk ? 'Memproses…' : tombol),
                ),
              ],
            ),
          ),
        ),
      ) ??
      false;
}

class LayarSaldo extends StatefulWidget {
  const LayarSaldo({
    super.key,
    required this.api,
    required this.toko,
    required this.bukaPesanan,
  });
  final RakRapiApi api;
  final bool toko;
  final Future<void> Function(int) bukaPesanan;
  @override
  State<LayarSaldo> createState() => _LayarSaldoState();
}

class _LayarSaldoState extends State<LayarSaldo> {
  late Future<Json> data = ambil();
  Future<Json> ambil() async {
    final hasil = await widget.api.saldo();
    if (widget.toko) hasil['antrean'] = await widget.api.antreanKasir();
    return hasil;
  }

  void muat() {
    if (!mounted) return;
    setState(() {
      data = ambil();
    });
  }

  Future<void> topup(String metode) async {
    final kunci = kunciTransaksi();
    final ok = await formTransaksi(
      context,
      judul: 'Top-up · $metode',
      tombol: 'Buat transaksi',
      info: metode == 'QR simulasi'
          ? 'Simulasi internal. Tidak menerima uang atau menambah saldo.'
          : null,
      kolom: {'nominal': 'Nominal rupiah'},
      angka: {'nominal'},
      kirim: (v) async {
        final nominal = int.tryParse(v['nominal'] ?? '');
        if (nominal == null || nominal < 1) {
          throw const KesalahanApi('Masukkan rupiah bulat di atas nol.');
        }
        await widget.api.aksiTransaksi('topup', {
          'nominal': nominal,
          'metode': metode,
          'kunci': kunci,
        });
      },
    );
    if (ok) muat();
  }

  Future<void> terima(Json r) async {
    final ok = await formTransaksi(
      context,
      judul: 'Konfirmasi uang diterima',
      tombol: 'Uang sudah diterima',
      kolom: {},
      info: "${r['nama']} · ${hargaRupiah(r['nominal'])}\n${r['kode']}",
      kirim: (_) async {
        await widget.api.aksiTransaksi("topup/${r['kode']}/terima", {
          'uang_diterima': true,
        });
      },
    );
    if (ok) muat();
  }

  Future<void> panggil(Json r) async {
    final ok = await formTransaksi(
      context,
      judul: "Panggil A-${r['id']}?",
      tombol: 'Panggil',
      kolom: {},
      info: r['nama'].toString(),
      kirim: (_) async {
        await widget.api.aksiTransaksi("antrean/${r['id']}/panggil", {});
      },
    );
    if (ok) muat();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(widget.toko ? 'Meja kasir' : 'Saldo RakRapi'),
      actions: [
        if (widget.toko)
          IconButton(
            tooltip: 'Cari kode transaksi',
            icon: const Icon(Icons.qr_code),
            onPressed: () async {
              Json? hasil;
              final ok = await formTransaksi(
                context,
                judul: 'Cari transaksi',
                tombol: 'Cari',
                kolom: {'kode': 'Tempel hasil pindai atau ketik kode'},
                kirim: (v) async {
                  hasil = await widget.api.cariKode(
                    (v['kode'] ?? '').toUpperCase(),
                  );
                },
              );
              if (!ok || !mounted || hasil == null) return;
              final row = hasil!;
              if (row['id'] != null) {
                await widget.bukaPesanan(row['id'] as int);
              } else if (row['metode'] == 'Kasir' &&
                  row['status'] == 'Menunggu') {
                await terima(row);
              } else if (context.mounted) {
                await tampilkanKode(
                  context,
                  row['status'].toString(),
                  row['kode'].toString(),
                  keterangan: row['metode'].toString(),
                );
              }
              muat();
            },
          ),
        IconButton(
          tooltip: 'Muat ulang',
          onPressed: muat,
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: FutureBuilder<Json>(
      future: data,
      builder: (context, s) {
        if (s.connectionState != ConnectionState.done) {
          return const Center(child: CircularProgressIndicator());
        }
        if (s.hasError) {
          return Center(child: PesanGagal(s.error.toString(), ulangi: muat));
        }
        final d = s.requireData;
        final topups = (d['topup'] as List).cast<Json>();
        return ListView(
          padding: const EdgeInsets.fromLTRB(20, 16, 20, 32),
          children: [
            if (!widget.toko) ...[
              const Text('Saldo tersedia'),
              Text(
                hargaRupiah(d['saldo']),
                style: Theme.of(context).textTheme.headlineMedium,
              ),
              const SizedBox(height: 16),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  FilledButton(
                    onPressed: () => topup('Kasir'),
                    child: const Text('Top-up di kasir'),
                  ),
                  OutlinedButton(
                    onPressed: () => topup('QR simulasi'),
                    child: const Text('Simulasi QR'),
                  ),
                ],
              ),
            ],
            if (widget.toko) ...[
              Text(
                'Antrean pembayaran',
                style: Theme.of(context).textTheme.titleLarge,
              ),
              if ((d['antrean'] as List).isEmpty)
                const ListTile(title: Text('Belum ada antrean.')),
              for (final r in (d['antrean'] as List).cast<Json>())
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text("A-${r['id']} · ${r['nama']}"),
                  subtitle: Text(
                    "${r['antrean']} · ${hargaRupiah(r['total'])}",
                  ),
                  onTap: () async {
                    await widget.bukaPesanan(r['id'] as int);
                    muat();
                  },
                  trailing: r['antrean'] == 'Menunggu'
                      ? TextButton(
                          onPressed: () => panggil(r),
                          child: const Text('Panggil'),
                        )
                      : const Icon(Icons.chevron_right),
                ),
            ],
            const SizedBox(height: 20),
            Text(
              widget.toko ? 'Top-up menunggu' : 'Transaksi top-up',
              style: Theme.of(context).textTheme.titleLarge,
            ),
            if (topups.isEmpty)
              const ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text('Belum ada transaksi top-up.'),
              ),
            for (final r in topups)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(
                  "${hargaRupiah(r['nominal'])} · ${widget.toko ? r['nama'] : r['metode']}",
                ),
                subtitle: Text(
                  "${r['status']} · ${r['kode']}\nBatas ${r['batas']}",
                ),
                onTap: widget.toko
                    ? () => terima(r)
                    : () => tampilkanKode(
                        context,
                        r['metode'] == 'Kasir'
                            ? 'Kode top-up kasir'
                            : 'Simulasi pembayaran',
                        r['kode'] as String,
                        keterangan:
                            "${hargaRupiah(r['nominal'])} · ${r['status']}\nBatas ${r['batas']}",
                      ),
              ),
            if (!widget.toko) ...[
              const Divider(),
              Text(
                'Riwayat saldo',
                style: Theme.of(context).textTheme.titleLarge,
              ),
              if ((d['mutasi'] as List).isEmpty)
                const ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('Belum ada perubahan saldo.'),
                ),
              for (final r in (d['mutasi'] as List).cast<Json>())
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(r['referensi'].toString()),
                  subtitle: Text(r['dibuat'].toString()),
                  trailing: Text(hargaRupiah(r['perubahan'])),
                ),
            ],
          ],
        );
      },
    ),
  );
}

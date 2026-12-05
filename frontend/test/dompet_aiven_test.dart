import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rakrapi/api.dart';
import 'package:rakrapi/main.dart';
// ignore: depend_on_referenced_packages
import 'package:shared_preferences_platform_interface/in_memory_shared_preferences_async.dart';
// ignore: depend_on_referenced_packages
import 'package:shared_preferences_platform_interface/shared_preferences_async_platform_interface.dart';

class _BindingQa extends AutomatedTestWidgetsFlutterBinding {
  @override
  bool get overrideHttpClient => false;
}

void main() {
  const skema = String.fromEnvironment('API_DATABASE');
  final aktif = RegExp(r'^rakrapi_qa_[0-9a-f]{8}$').hasMatch(skema);
  if (aktif) _BindingQa();
  testWidgets('Login dan top-up dari layar Flutter sampai ke database QA', (
    tester,
  ) async {
    SharedPreferencesAsyncPlatform.instance =
        InMemorySharedPreferencesAsync.empty();
    final api = RakRapiApi(alamat: 'http://127.0.0.1:3107/api');
    final acak = Random.secure();
    final identitas = List.generate(
      16,
      (_) => acak.nextInt(256).toRadixString(16).padLeft(2, '0'),
    ).join();
    final email = 'ui-$identitas@rakrapi.test';
    final sandi = 'Qa!1$identitas';
    await tester.runAsync(() async {
      await api.cekKoneksi();
      await api.daftarWarga('Pembeli uji layar', email, sandi);
    });
    Future<void> tunggu(Finder target) async {
      for (var i = 0; i < 120; i++) {
        await tester.pump(const Duration(milliseconds: 80));
        if (target.evaluate().isNotEmpty) return;
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 100)),
        );
      }
      fail('Kontrol belum tampil: $target');
    }

    await tester.binding.setSurfaceSize(const Size(440, 960));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(RakRapi(api: api));
    await tunggu(find.text('Masuk ke Akun'));
    await tester.enterText(find.byType(TextField).first, email);
    await tester.enterText(find.byType(TextField).last, sandi);
    await tester.tap(find.text('Masuk'));
    await tunggu(find.text('Saldo RakRapi'));
    await tester.ensureVisible(find.text('Saldo RakRapi'));
    await tester.tap(find.text('Saldo RakRapi'));
    await tunggu(find.text('Simulasi QR'));
    await tester.tap(find.text('Simulasi QR'));
    await tunggu(find.text('Buat transaksi'));
    await tester.enterText(find.byType(TextFormField), '12500');
    await tester.tap(find.text('Buat transaksi'));
    final riwayat = find.text('Rp12.500 · QR simulasi');
    await tunggu(riwayat);
    await tester.ensureVisible(riwayat);
    await tester.tap(riwayat);
    await tunggu(find.byType(SelectableText));
    final kode = tester
        .widget<SelectableText>(find.byType(SelectableText))
        .data!;
    expect(kode, matches(RegExp(r'^SQ-[A-F0-9]{20}$')));
    await tester.runAsync(() async {
      final transaksi = await api.cariKode(kode);
      expect(transaksi['nominal'], 12500);
      expect(transaksi['status'], 'Menunggu');
      expect((await api.saldo())['saldo'], '0');
    });
    await tester.tap(find.text('Tutup'));
    await tester.pumpAndSettle();
  }, skip: !aktif);
}

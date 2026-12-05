import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rakrapi/widgets/kode_transaksi.dart';

void main() {
  testWidgets('Kode transaksi dapat dibuka, dibaca dan ditutup', (
    tester,
  ) async {
    final batas = GlobalKey();
    final ekspor = Platform.environment['RAKRAPI_QA_QR_DIR'];
    final daftar = ekspor == null
        ? ['RR-0001']
        : File('$ekspor/kode.txt').readAsLinesSync();
    expect(daftar, isNotEmpty);
    await tester.pumpWidget(
      RepaintBoundary(
        key: batas,
        child: MaterialApp(
          home: Builder(
            builder: (ctx) => Scaffold(
              body: ListView(
                children: [
                  for (final kode in daftar)
                    TextButton(
                      onPressed: () =>
                          tampilkanKode(ctx, 'Kode transaksi', kode),
                      child: Text(kode),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    for (var i = 0; i < daftar.length; i++) {
      await tester.tap(find.text(daftar[i]));
      await tester.pumpAndSettle();
      expect(find.byType(SelectableText), findsOneWidget);
      expect(
        tester.widget<SelectableText>(find.byType(SelectableText)).data,
        daftar[i],
      );
      if (ekspor != null) {
        await tester.runAsync(() async {
          final gambar =
              await (batas.currentContext!.findRenderObject()!
                      as RenderRepaintBoundary)
                  .toImage(pixelRatio: 2);
          try {
            final png = await gambar.toByteData(format: ui.ImageByteFormat.png);
            await File(
              '$ekspor/qr-$i.png',
            ).writeAsBytes(png!.buffer.asUint8List());
          } finally {
            gambar.dispose();
          }
        });
      }
      await tester.tap(find.text('Tutup'));
      await tester.pumpAndSettle();
      expect(find.byType(SelectableText), findsNothing);
    }
  });
}

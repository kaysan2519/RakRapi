import 'package:flutter/material.dart';
import 'package:qr/qr.dart';

Future<void> tampilkanKode(
  BuildContext context,
  String judul,
  String kode, {
  String? keterangan,
}) => showDialog<void>(
  context: context,
  builder: (ctx) => AlertDialog(
    title: Text(judul),
    content: SingleChildScrollView(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Semantics(
            label: judul,
            child: CustomPaint(
              size: const Size.square(192),
              painter: _GambarKode(kode),
            ),
          ),
          const SizedBox(height: 12),
          SelectableText(kode, textAlign: TextAlign.center),
          if (keterangan != null)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(keterangan),
            ),
        ],
      ),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(ctx),
        child: const Text('Tutup'),
      ),
    ],
  ),
);

class _GambarKode extends CustomPainter {
  _GambarKode(this.kode)
    : gambar = QrImage(
        QrCode(
          payload: QrPayload.fromString(kode),
          errorCorrectLevel: QrErrorCorrectLevel.medium,
        ),
      );
  final String kode;
  final QrImage gambar;
  @override
  void paint(Canvas canvas, Size size) {
    canvas.drawRect(Offset.zero & size, Paint()..color = Colors.white);
    final sisi = (size.shortestSide / (gambar.moduleCount + 8)).floorToDouble();
    final tepi = (size.shortestSide - sisi * gambar.moduleCount) / 2;
    final tinta = Paint()
      ..color = Colors.black
      ..isAntiAlias = false;
    for (var y = 0; y < gambar.moduleCount; y++) {
      for (var x = 0; x < gambar.moduleCount; x++) {
        if (gambar.isDark(y, x)) {
          canvas.drawRect(
            Rect.fromLTWH(tepi + x * sisi, tepi + y * sisi, sisi, sisi),
            tinta,
          );
        }
      }
    }
  }

  @override
  bool shouldRepaint(_GambarKode oldDelegate) => oldDelegate.kode != kode;
}

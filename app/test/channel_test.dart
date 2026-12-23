import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:rivalx/core/app_state.dart';
import 'package:rivalx/sports/sports_data.dart';
import 'package:rivalx/sports/sports_screen.dart';
import 'package:rivalx/widgets/channel_video.dart';

void main() {
  test('the uploaded video is put together on the phone, once', () async {
    final bytes = Uint8List.fromList(List.generate(1000, (i) => i % 251));
    var asked = 0;
    AppState.fakeServer = (id, payload) async {
      if (id == 'channel_get') return {'on': true, 'title': 'ملخص', 'id': 'abcdef0123456789', 'parts': 4, 'size': 1000, 'url': ''};
      asked++;
      final n = payload!['n'] as int;
      await Future<void>.delayed(Duration(milliseconds: 20 - n * 5)); // answers come back out of order
      return {'d': base64Encode(bytes.sublist(n * 250, (n + 1) * 250))};
    };
    final dir = Directory('${Directory.systemTemp.path}/rx_channel');
    if (dir.existsSync()) dir.deleteSync(recursive: true);
    final v = ChannelVideo.instance;
    await v.refresh(AppState());
    expect(v.ready, isTrue);
    expect(File(v.file!).readAsBytesSync(), bytes);
    await v.refresh(AppState());
    expect(asked, 4);
    AppState.fakeServer = null;
  });

  test('home shows live and coming matches only, live first', () {
    final now = DateTime(2026, 12, 22, 20);
    Match m(int id, int hours, String st) => Match({'id': id, 'st': st, 'ts': now.add(Duration(hours: hours)).millisecondsSinceEpoch ~/ 1000});
    final got = HomeMatches.pick([m(1, 30, 'NS'), m(2, 2, 'NS'), m(3, -1, '2H'), m(4, -5, 'FT'), m(5, 40, 'FT'), m(6, 5, 'PST'), m(7, -8, 'NS')], now);
    expect([for (final x in got) x.id], [3, 2, 1]);
  });
}

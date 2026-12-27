import 'dart:async';
import 'dart:ffi' show Abi;
import 'dart:io';

import 'package:flutter/services.dart';

const _ch = MethodChannel('rivalx/update');

bool get canUpdate => Platform.isAndroid;
bool get isArm64 => Abi.current() == Abi.androidArm64;

/// Downloads the file from the first address that has it whole, then opens Android's own
/// installer. 'ok', 'permission' (allow installing first, then press again) or 'error'.
/// Android itself refuses a file that is not signed with the app's own key.
Future<String> installUpdate(List<String> urls, int size, int code, void Function(double) progress) async {
  final dir = await _ch.invokeMethod<String>('dir');
  if (dir == null) return 'error';
  final f = File('$dir/rivalx-$code.apk');
  if (!f.existsSync() || f.lengthSync() != size) {
    // what earlier updates left behind
    for (final old in Directory(dir).listSync().whereType<File>().where((x) => x.path.contains('/rivalx-'))) {
      try {
        old.deleteSync();
      } catch (_) {}
    }
    final part = File('${f.path}.part');
    var done = false;
    for (final u in urls) {
      final http = HttpClient()..connectionTimeout = const Duration(seconds: 15);
      try {
        final res = await (await http.getUrl(Uri.parse(u))).close().timeout(const Duration(seconds: 25));
        // another size is another build, or a page that only says the file is not there
        if (res.statusCode != 200 || (res.contentLength > 0 && res.contentLength != size)) continue;
        final out = part.openWrite();
        var got = 0;
        try {
          await for (final b in res.timeout(const Duration(seconds: 40))) {
            out.add(b);
            got += b.length;
            progress(got / size);
          }
        } finally {
          await out.close();
        }
        if (got == size) {
          part.renameSync(f.path);
          done = true;
          break;
        }
      } catch (_) {
        // the next address
      } finally {
        http.close(force: true);
      }
    }
    if (!done) return 'error';
  }
  progress(1);
  return await _ch.invokeMethod<String>('install', {'path': f.path}) ?? 'error';
}

import 'dart:typed_data';

import 'package:video_player/video_player.dart';

import '../core/browser.dart';

VideoPlayerController clipPlayer(String at, VideoPlayerOptions options) => VideoPlayerController.networkUrl(Uri.parse(at), videoPlayerOptions: options);

final _kept = <String, String>{};

Future<String> clipKeep(String id, int parts, Future<List<Uint8List>> Function(int from) fetch) async {
  final have = _kept[id];
  if (have != null) return have;
  final all = <Uint8List>[];
  while (all.length < parts) {
    all.addAll(await fetch(all.length));
  }
  return _kept[id] = browserFile(all, 'video/mp4');
}

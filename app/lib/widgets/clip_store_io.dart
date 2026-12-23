import 'dart:io';
import 'dart:typed_data';

import 'package:video_player/video_player.dart';

VideoPlayerController clipPlayer(String at, VideoPlayerOptions options) => VideoPlayerController.file(File(at), videoPlayerOptions: options);

/// The path of the video, brought part by part the first time.
Future<String> clipKeep(String id, int parts, Future<List<Uint8List>> Function(int from) fetch) async {
  final dir = Directory('${Directory.systemTemp.path}/rx_channel');
  await dir.create(recursive: true);
  final done = File('${dir.path}/$id.mp4');
  if (await done.exists()) return done.path;
  // older videos and unfinished files are not needed any more
  await for (final f in dir.list()) {
    await f.delete(recursive: true).catchError((_) => f);
  }
  final part = File('${dir.path}/$id.part');
  final out = part.openWrite();
  try {
    for (var n = 0; n < parts;) {
      final got = await fetch(n);
      got.forEach(out.add);
      n += got.length;
    }
  } finally {
    await out.close();
  }
  await part.rename(done.path);
  return done.path;
}

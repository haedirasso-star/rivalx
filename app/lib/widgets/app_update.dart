import 'dart:async';

import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/config.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../core/update.dart';
import 'look.dart' show SolidButton;

/// A build the owner sent to the players.
class AppUpdate {
  AppUpdate(this.code, this.name, this.notes, this.force, this.size, this.urls);
  final int code, size;
  final String name, notes;
  final bool force;
  final List<String> urls;

  /// What the server offers, when it is newer than this app; null otherwise.
  static AppUpdate? from(Map<String, dynamic> r, {required int mine, required bool arm64}) {
    final n = r['now'];
    if (n is! Map || mine <= 0) return null;
    final code = (n['code'] as num?)?.toInt() ?? 0;
    final f = ((n['files'] as Map?) ?? const {})[arm64 ? 'arm64' : 'all'];
    if (code <= mine || f is! Map) return null;
    final size = (f['size'] as num?)?.toInt() ?? 0;
    final urls = [for (final s in (r['sites'] as List?) ?? const []) if ('$s'.startsWith('https://')) '$s${f['file']}?v=$code'];
    if (size <= 0 || urls.isEmpty) return null;
    return AppUpdate(code, '${n['name'] ?? ''}', '${n['notes'] ?? ''}', n['force'] == true, size, urls);
  }
}

class Updater {
  Updater._();
  static DateTime _asked = DateTime(2000);
  static bool _open = false;
  static int _later = 0;

  /// Asks at the start and on coming back, at most twice an hour; [now] is the button in the
  /// account page. True when there is a newer version.
  static Future<bool> look(BuildContext context, {bool now = false}) async {
    if (!canUpdate || _open || RxConfig.build <= 0) return false;
    if (!now && DateTime.now().difference(_asked).inMinutes < 30) return false;
    _asked = DateTime.now();
    final AppUpdate? u;
    try {
      u = AppUpdate.from(await AppScope.read(context).rpc('app_update'), mine: RxConfig.build, arm64: isArm64);
    } catch (_) {
      if (now) rethrow;
      return false;
    }
    if (u == null) return false;
    if (!context.mounted || (!now && !u.force && _later == u.code)) return true;
    _open = true;
    _later = u.code;
    await Navigator.of(context, rootNavigator: true).push(MaterialPageRoute(fullscreenDialog: true, builder: (_) => UpdateScreen(u!)));
    _open = false;
    return true;
  }
}

class UpdateScreen extends StatefulWidget {
  const UpdateScreen(this.u, {super.key});
  final AppUpdate u;
  @override
  State<UpdateScreen> createState() => _UpdateScreenState();
}

class _UpdateScreenState extends State<UpdateScreen> {
  double _p = 0;
  bool _busy = false;
  String _say = '';

  Future<void> _go() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _say = '';
    });
    var r = 'error';
    try {
      r = await installUpdate(widget.u.urls, widget.u.size, widget.u.code, (v) {
        if (mounted && (v - _p > 0.01 || v == 1)) setState(() => _p = v);
      });
    } catch (_) {}
    if (!mounted) return;
    setState(() {
      _busy = false;
      _say = r == 'ok' ? 'up_press' : r == 'permission' ? 'up_allow' : 'up_failed';
    });
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final u = widget.u;
    return PopScope(
      canPop: !u.force && !_busy,
      child: Scaffold(
        body: SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(24, 24, 24, 20),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Expanded(
                child: Center(
                  child: SingleChildScrollView(
                    child: Column(children: [
                      Container(width: 104, height: 104, decoration: const BoxDecoration(color: RxColors.flare, shape: BoxShape.circle), child: const Icon(Icons.system_update_rounded, color: Colors.white, size: 54)),
                      const SizedBox(height: 24),
                      Text(s.t('up_title'), textAlign: TextAlign.center, style: RxText.display(28)),
                      const SizedBox(height: 6),
                      Text('${u.name}  ·  ${(u.size / 1048576).round()} MB', textDirection: TextDirection.ltr, style: RxText.mono(15, color: RxColors.muted)),
                      if (u.notes.isNotEmpty) ...[
                        const SizedBox(height: 22),
                        Container(
                          width: double.infinity,
                          padding: const EdgeInsets.all(18),
                          decoration: BoxDecoration(color: RxColors.surface, borderRadius: BorderRadius.circular(20)),
                          child: Text(u.notes, style: RxText.body(15.5)),
                        ),
                      ],
                      const SizedBox(height: 16),
                      Text(s.t(_say.isEmpty ? (u.force ? 'up_must' : 'up_keeps') : _say), textAlign: TextAlign.center, style: RxText.body(14.5, color: _say == 'up_failed' ? RxColors.flare2 : RxColors.muted, weight: FontWeight.w700)),
                    ]),
                  ),
                ),
              ),
              if (_busy) ...[
                ClipRRect(borderRadius: BorderRadius.circular(8), child: LinearProgressIndicator(value: _p == 0 ? null : _p, minHeight: 12, color: RxColors.flare, backgroundColor: RxColors.surface2)),
                const SizedBox(height: 10),
                Text('${(_p * 100).round()}%', textAlign: TextAlign.center, style: RxText.mono(16)),
              ] else ...[
                SolidButton(key: const ValueKey('up_go'), label: s.t('up_go'), onTap: _go),
                if (!u.force) TextButton(onPressed: () => Navigator.of(context).pop(), child: Text(s.t('up_later'), style: RxText.body(15, color: RxColors.muted, weight: FontWeight.w700))),
              ],
            ]),
          ),
        ),
      ),
    );
  }
}

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:android_intent_plus/android_intent.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../domino/domino_entry.dart';
import '../widgets/common.dart';

/// One external-game challenge: room details, reporting the result, and its outcome.
class ChallengeScreen extends StatefulWidget {
  const ChallengeScreen({super.key, required this.id});
  final String id;
  @override
  State<ChallengeScreen> createState() => _ChallengeScreenState();
}

class _ChallengeScreenState extends State<ChallengeScreen> {
  Map<String, dynamic>? _c;
  bool _busy = false;
  bool _entered = false;
  Timer? _poll;
  final _evidence = TextEditingController();
  final _note = TextEditingController();
  Uint8List? _shot; // the result screenshot picked from the phone

  @override
  void initState() {
    super.initState();
    _load();
    // Keep the screen fresh while waiting for the opponent or the referee.
    _poll = Timer.periodic(const Duration(seconds: 8), (_) => _load(silent: true));
  }

  @override
  void dispose() {
    _poll?.cancel();
    _evidence.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _load({bool silent = false}) async {
    try {
      final res = await AppScope.read(context).rpc('challenge_get', {'id': widget.id});
      if (!mounted) return;
      setState(() => _c = res);
      // a game played inside RivalX (domino): go to the table
      final matchId = (res['matchId'] ?? '') as String;
      if (!_entered && res['status'] == 'live' && matchId.isNotEmpty) {
        _entered = true;
        _poll?.cancel();
        await openInAppMatch(context, (res['game'] ?? '') as String, matchId, replace: true);
      }
    } catch (e) {
      if (mounted && !silent) showError(context, e);
    }
  }

  Future<void> _act(String rpc, Map<String, dynamic> body) async {
    setState(() => _busy = true);
    try {
      final res = await AppScope.read(context).rpc(rpc, {'id': widget.id, ...body});
      if (!mounted) return;
      setState(() => _c = res);
      await AppScope.read(context).refreshProfile();
    } catch (e) {
      if (mounted) showError(context, e);
    }
    if (mounted) setState(() => _busy = false);
  }

  /// Opens the game itself (PUBG, 8 Ball...) on the phone, or its store page if missing.
  Future<void> _openGame(String gameId) async {
    final g = AppScope.read(context).game(gameId);
    if (g == null) return;
    HapticFeedback.mediumImpact();
    if (g.androidPackage.isNotEmpty && Theme.of(context).platform == TargetPlatform.android) {
      try {
        await AndroidIntent(action: 'action_main', package: g.androidPackage, category: 'android.intent.category.LAUNCHER', flags: const [268435456]).launch();
        return;
      } catch (_) {}
    }
    if (g.storeUrl.isNotEmpty) await launchUrl(Uri.parse(g.storeUrl), mode: LaunchMode.externalApplication);
  }

  Future<void> _pickShot() async {
    final f = await ImagePicker().pickImage(source: ImageSource.gallery, maxWidth: 1080, imageQuality: 60);
    if (f == null) return;
    final bytes = await f.readAsBytes();
    if (mounted) setState(() => _shot = bytes);
  }

  Future<void> _report(bool iWon) async {
    final app = AppScope.read(context);
    final link = _evidence.text.trim();
    var stored = false;
    if (_shot != null) {
      setState(() => _busy = true);
      try {
        await app.rpc('evidence_upload', {'id': widget.id, 'data': base64Encode(_shot!)});
        stored = true;
      } catch (e) {
        if (mounted) {
          showError(context, e);
          setState(() => _busy = false);
        }
        return;
      }
    }
    await _act('challenge_report', {
      'winner': iWon ? 'me' : 'opponent',
      if (stored) 'evidenceStored': true,
      if (!stored && link.isNotEmpty) 'evidenceUrl': link,
      if (_note.text.trim().isNotEmpty) 'note': _note.text.trim(),
    });
  }

  @override
  Widget build(BuildContext context) {
    final c = _c;
    return Scaffold(
      appBar: AppBar(title: Text(c == null ? '' : gameLabel(context, c['game'] as String))),
      body: c == null
          ? const Center(child: CircularProgressIndicator(color: RxColors.flare, strokeWidth: 2))
          : ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.s, RxSpace.l, RxSpace.xxl), children: _content(c)),
    );
  }

  List<Widget> _content(Map<String, dynamic> c) {
    final s = context.s;
    final me = AppScope.read(context).userId;
    final status = c['status'] as String;
    final creator = c['creator'] as Map;
    final opponent = c['opponent'] as Map?;
    final isCreator = creator['userId'] == me;
    final isPlayer = c['isMine'] == true;
    final myReport = c['myReport'] as Map?;

    return [
      Row(children: [
        StatusChip(status),
        const Spacer(),
        Text('${s.t('entry')} ', style: RxText.body(13, color: RxColors.muted)),
        CoinAmount((c['stake'] ?? 0) as int, size: 14),
      ]),
      const SizedBox(height: RxSpace.l),
      // Head to head.
      Panel(
        padding: const EdgeInsets.symmetric(vertical: RxSpace.xl, horizontal: RxSpace.l),
        child: Row(children: [
          Expanded(child: _Side(name: creator['username'] as String, highlight: c['winnerId'] == creator['userId'])),
          Column(children: [
            Text(s.t('vs'), style: RxText.score(26, color: RxColors.flare)),
            const SizedBox(height: 6),
            CoinAmount((c['prize'] ?? 0) as int, size: 14),
          ]),
          Expanded(
            child: _Side(
              name: opponent == null ? '?' : opponent['username'] as String,
              highlight: opponent != null && c['winnerId'] == opponent['userId'],
            ),
          ),
        ]),
      ),
      const SizedBox(height: RxSpace.l),

      if (status == 'open' && !isCreator)
        RxButton(label: s.t('accept'), loading: _busy, onPressed: () => _act('challenge_accept', {})),
      if (status == 'open' && isCreator) ...[
        Panel(child: Text(s.t('st_open'), style: RxText.body(14, color: RxColors.muted))),
        const SizedBox(height: RxSpace.m),
        RxButton(label: s.t('cancel_challenge'), secondary: true, loading: _busy, onPressed: () => _act('challenge_cancel', {})),
      ],

      if (status == 'live' && isPlayer && (AppScope.read(context).game(c['game'] as String)?.storeUrl.isNotEmpty ?? false)) ...[
        RxButton(label: s.t('open_game'), onPressed: () => _openGame(c['game'] as String)),
        const SizedBox(height: 6),
        Text(s.t('open_game_hint'), textAlign: TextAlign.center, style: RxText.body(12, color: RxColors.muted)),
        const SizedBox(height: RxSpace.l),
      ],
      if (status == 'live' && c['room'] != null) ...[
        SectionLabel(s.t('room')),
        Panel(
          child: Column(children: [
            _CopyRow(label: s.t('room_name'), value: (c['room'] as Map)['name'] as String),
            const Divider(height: 24),
            _CopyRow(label: s.t('room_pass'), value: (c['room'] as Map)['password'] as String),
            const SizedBox(height: RxSpace.m),
            Text(s.t('room_hint'), style: RxText.body(12, color: RxColors.muted)),
          ]),
        ),
        const SizedBox(height: RxSpace.xl),
      ],

      if (status == 'live' && isPlayer && myReport == null) ...[
        SectionLabel(s.t('report_title')),
        GestureDetector(
          onTap: _pickShot,
          child: Container(
            height: _shot == null ? 92 : 220,
            decoration: BoxDecoration(
              color: RxColors.surface,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: _shot == null ? RxColors.line : RxColors.win, width: 1.4),
            ),
            clipBehavior: Clip.antiAlias,
            child: _shot == null
                ? Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                    const Icon(Icons.add_photo_alternate_rounded, color: RxColors.flare, size: 30),
                    const SizedBox(width: 10),
                    Flexible(child: Text(s.t('add_screenshot'), style: RxText.body(14, weight: FontWeight.w800))),
                  ])
                : Stack(fit: StackFit.expand, children: [
                    Image.memory(_shot!, fit: BoxFit.cover),
                    Align(
                      alignment: AlignmentDirectional.topEnd,
                      child: Padding(
                        padding: const EdgeInsets.all(6),
                        child: CircleAvatar(
                          radius: 16,
                          backgroundColor: const Color(0xCC000000),
                          child: IconButton(
                            padding: EdgeInsets.zero,
                            icon: const Icon(Icons.close_rounded, size: 18, color: Colors.white),
                            onPressed: () => setState(() => _shot = null),
                          ),
                        ),
                      ),
                    ),
                  ]),
          ),
        ),
        const SizedBox(height: RxSpace.s),
        TextField(controller: _note, maxLength: 280, style: RxText.body(14), decoration: InputDecoration(hintText: s.t('note'))),
        const SizedBox(height: RxSpace.s),
        Row(children: [
          Expanded(child: RxButton(label: s.t('i_won'), loading: _busy, onPressed: () => _report(true))),
          const SizedBox(width: RxSpace.m),
          Expanded(child: RxButton(label: s.t('i_lost'), secondary: true, loading: _busy, onPressed: () => _report(false))),
        ]),
        const SizedBox(height: RxSpace.m),
        Text(s.t('warning_false'), style: RxText.body(12, color: RxColors.muted)),
        const SizedBox(height: RxSpace.m),
        _Deadline(ms: (c['reportDeadline'] ?? 0) as int),
      ],

      if (status == 'live' && myReport != null) ...[
        Panel(accent: RxColors.gold, child: Text(s.t('reported_wait'), style: RxText.body(14))),
        const SizedBox(height: RxSpace.m),
        _Deadline(ms: (c['reportDeadline'] ?? 0) as int),
      ],

      if (status == 'disputed') Panel(accent: RxColors.gold, child: Text(s.t('disputed_body'), style: RxText.body(14))),

      if (status == 'resolved')
        Panel(
          accent: RxColors.win,
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(s.t('winner'), style: RxText.label()),
            const SizedBox(height: 6),
            Text(
              c['winnerId'] == creator['userId'] ? creator['username'] as String : (opponent?['username'] ?? '') as String,
              style: RxText.display(22),
            ),
            const SizedBox(height: 4),
            Text(s.t('by_${c['resolvedBy']}'), style: RxText.body(13, color: RxColors.muted)),
          ]),
        ),

      if (status == 'void' || status == 'cancelled')
        Panel(child: Text(s.t('st_$status'), style: RxText.body(14, color: RxColors.muted))),
    ];
  }
}

class _Side extends StatelessWidget {
  const _Side({required this.name, required this.highlight});
  final String name;
  final bool highlight;
  @override
  Widget build(BuildContext context) {
    return Column(children: [
      Avatar(name: name, size: 56, ring: highlight ? RxColors.win : RxColors.line),
      const SizedBox(height: 8),
      Directionality(
        textDirection: TextDirection.ltr,
        child: Text(name, style: RxText.display(14), overflow: TextOverflow.ellipsis),
      ),
    ]);
  }
}

class _CopyRow extends StatelessWidget {
  const _CopyRow({required this.label, required this.value});
  final String label;
  final String value;
  @override
  Widget build(BuildContext context) {
    return Row(children: [
      Expanded(child: Text(label, style: RxText.body(14, color: RxColors.muted))),
      Directionality(textDirection: TextDirection.ltr, child: Text(value, style: RxText.mono(22))),
      IconButton(
        icon: const Icon(Icons.copy_rounded, size: 18, color: RxColors.muted),
        onPressed: () {
          Clipboard.setData(ClipboardData(text: value));
          HapticFeedback.selectionClick();
          ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.s.t('copied'))));
        },
      ),
    ]);
  }
}

class _Deadline extends StatelessWidget {
  const _Deadline({required this.ms});
  final int ms;
  @override
  Widget build(BuildContext context) {
    if (ms == 0) return const SizedBox.shrink();
    final t = DateTime.fromMillisecondsSinceEpoch(ms).toLocal();
    final hh = t.hour.toString().padLeft(2, '0');
    final mm = t.minute.toString().padLeft(2, '0');
    return Row(children: [
      const Icon(Icons.schedule, size: 16, color: RxColors.muted),
      const SizedBox(width: 6),
      Text('${context.s.t('deadline')}  ', style: RxText.body(13, color: RxColors.muted)),
      Directionality(textDirection: TextDirection.ltr, child: Text('$hh:$mm', style: RxText.mono(14))),
    ]);
  }
}

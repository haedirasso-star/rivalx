import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';

/// Ask for the verified mark: the platform, the account link, the followers. The owner
/// reviews it; once approved the mark shows next to the name and buying opens.
class VerifyScreen extends StatefulWidget {
  const VerifyScreen({super.key});
  @override
  State<VerifyScreen> createState() => _VerifyScreenState();
}

class _VerifyScreenState extends State<VerifyScreen> {
  static const _platforms = ['tiktok', 'youtube', 'instagram', 'snapchat', 'facebook', 'x', 'twitch', 'kick', 'other'];
  Map<String, dynamic>? _st;
  String _platform = 'tiktok';
  final _link = TextEditingController();
  final _followers = TextEditingController();
  final _name = TextEditingController();
  final _note = TextEditingController();
  bool _busy = false;
  bool _again = false; // rejected: fill the form again

  @override
  void initState() {
    super.initState();
    Future.microtask(_load);
  }

  @override
  void dispose() {
    _link.dispose();
    _followers.dispose();
    _name.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final st = await AppScope.read(context).rpc('verify_status');
      if (mounted) setState(() => _st = st);
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  Future<void> _send() async {
    final s = context.s;
    if (_link.text.trim().isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('vf_need_link'))));
      return;
    }
    setState(() => _busy = true);
    try {
      await AppScope.read(context).rpc('verify_request', {
        'platform': _platform,
        'link': _link.text.trim(),
        'followers': int.tryParse(_followers.text.replaceAll(RegExp(r'\D'), '')) ?? 0,
        'name': _name.text.trim(),
        'note': _note.text.trim(),
      });
      HapticFeedback.mediumImpact();
      _again = false;
      await _load();
    } catch (e) {
      if (!mounted) return;
      final m = e.toString();
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t(m.contains('link') ? 'vf_bad_link' : 'error'))));
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final st = _st;
    final status = (st?['status'] ?? 'none') as String;
    final showForm = status == 'none' || (status == 'rejected' && _again);
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(backgroundColor: Colors.black, title: Text(s.t('vf_title'), style: RxText.display(19)), centerTitle: true),
      body: st == null
          ? const Center(child: CircularProgressIndicator(color: RxColors.sky, strokeWidth: 2))
          : ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.m, RxSpace.l, 40), children: [
              // how the name will look
              Center(child: Avatar(name: app.username, avatar: app.avatar, size: 76, ring: const Color(0xFF1DA1F2))),
              const SizedBox(height: 10),
              Center(
                child: Directionality(
                  textDirection: TextDirection.ltr,
                  child: Row(mainAxisSize: MainAxisSize.min, children: [
                    Text(app.username, style: RxText.display(22)),
                    const SizedBox(width: 6),
                    Opacity(opacity: status == 'approved' ? 1 : 0.35, child: const VerifiedMark(size: 20)),
                  ]),
                ),
              ),
              const SizedBox(height: RxSpace.l),
              if (status == 'approved')
                _Note(color: const Color(0xFF1DA1F2), title: s.t('vf_done'), body: s.t('vf_done_sub'))
              else if (status == 'pending')
                _Note(color: RxColors.gold, title: s.t('vf_pending'), body: s.t('vf_pending_sub'))
              else if (status == 'rejected' && !_again) ...[
                _Note(color: RxColors.flare, title: s.t('vf_rejected'), body: '${st['note'] ?? ''}'),
                const SizedBox(height: RxSpace.l),
                RxButton(label: s.t('vf_again'), onPressed: () => setState(() => _again = true)),
              ],
              if (showForm) ...[
                Text(s.t('vf_intro'), textAlign: TextAlign.center, style: RxText.body(14, color: RxColors.muted)),
                const SizedBox(height: RxSpace.l),
                Text(s.t('vf_platform'), style: RxText.label()),
                const SizedBox(height: 8),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  for (final p in _platforms)
                    ChoiceChip(
                      selected: _platform == p,
                      onSelected: (_) => setState(() => _platform = p),
                      showCheckmark: false,
                      backgroundColor: const Color(0x14FFFFFF),
                      selectedColor: const Color(0xFF1DA1F2),
                      side: BorderSide(color: _platform == p ? const Color(0xFF1DA1F2) : const Color(0x22FFFFFF)),
                      label: Text(s.t('pf_$p'), style: RxText.body(13.5, color: Colors.white, weight: FontWeight.w700)),
                    ),
                ]),
                const SizedBox(height: RxSpace.l),
                TextField(
                  controller: _link,
                  keyboardType: TextInputType.url,
                  style: RxText.body(14.5),
                  decoration: InputDecoration(labelText: s.t('vf_link'), hintText: 'https://www.tiktok.com/@name'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _followers,
                  keyboardType: TextInputType.number,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                  style: RxText.body(14.5),
                  decoration: InputDecoration(labelText: s.t('vf_followers')),
                ),
                const SizedBox(height: 10),
                TextField(controller: _name, style: RxText.body(14.5), decoration: InputDecoration(labelText: s.t('vf_name'))),
                const SizedBox(height: 10),
                TextField(controller: _note, maxLines: 3, maxLength: 300, style: RxText.body(14.5), decoration: InputDecoration(labelText: s.t('vf_note'))),
                const SizedBox(height: RxSpace.m),
                RxButton(label: s.t('vf_send'), loading: _busy, onPressed: _send),
              ],
            ]),
    );
  }
}

class _Note extends StatelessWidget {
  const _Note({required this.color, required this.title, required this.body});
  final Color color;
  final String title, body;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(color: color.withAlpha(26), borderRadius: BorderRadius.circular(18), border: Border.all(color: color.withAlpha(110))),
        child: Column(children: [
          Text(title, textAlign: TextAlign.center, style: RxText.body(16, weight: FontWeight.w800, color: color)),
          if (body.isNotEmpty) ...[
            const SizedBox(height: 6),
            Text(body, textAlign: TextAlign.center, style: RxText.body(13.5, color: RxColors.muted)),
          ],
        ]),
      );
}

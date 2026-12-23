import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../core/i18n.dart';
import '../core/match_link.dart';
import '../core/theme.dart';
import '../core/voice.dart';
import '../domino/sfx.dart';

/// Talk to the rival: one button beside my own picture, on every table. Off until I tap it;
/// green while my voice goes out. Not shown against the computer.
class MicButton extends StatefulWidget {
  const MicButton({super.key, required this.link, this.size = 44});
  final MatchLink? link;
  final double size;
  @override
  State<MicButton> createState() => _MicButtonState();
}

class _MicButtonState extends State<MicButton> {
  VoiceChat? _v;

  @override
  void initState() {
    super.initState();
    _v = widget.link?.voice?..addListener(_changed);
  }

  void _changed() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _v?.removeListener(_changed);
    super.dispose();
  }

  Future<void> _tap() async {
    final v = _v;
    if (v == null) return;
    HapticFeedback.mediumImpact();
    await v.setMic(!v.micOn);
    if (mounted && v.failed) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.s.t('ga_no_mic'))));
  }

  @override
  Widget build(BuildContext context) {
    if (widget.link == null) return const SizedBox.shrink();
    final s = context.s;
    final v = _v;
    final on = v?.micOn ?? false;
    return Tooltip(
      message: s.t(on ? 'ga_mic_on' : 'ga_mic_off'),
      child: Semantics(
        button: true,
        toggled: on,
        child: GestureDetector(
          key: const ValueKey('ga_mic'),
          behavior: HitTestBehavior.opaque,
          onTap: _tap,
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 180),
            width: widget.size,
            height: widget.size,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: on ? const Color(0xFF1FA855) : const Color(0xFF26262A),
              border: Border.all(color: on ? const Color(0xFF8BF0B1) : const Color(0x33FFFFFF), width: on ? 2 : 1),
            ),
            alignment: Alignment.center,
            child: v?.busy == true
                ? SizedBox(width: widget.size * 0.42, height: widget.size * 0.42, child: const CircularProgressIndicator(strokeWidth: 2.2, color: Colors.white))
                : Icon(on ? Icons.mic_rounded : Icons.mic_off_rounded, size: widget.size * 0.52, color: on ? Colors.white : const Color(0xFFB9B9C0)),
          ),
        ),
      ),
    );
  }
}

/// Everything about sound behind one button at the top of every table: the game's sounds, the
/// rival's voice and the loudspeaker. A green dot says the rival's voice is connected.
class GameAudioBar extends StatefulWidget {
  const GameAudioBar({super.key, this.link});
  final MatchLink? link;
  @override
  State<GameAudioBar> createState() => _GameAudioBarState();
}

class _GameAudioBarState extends State<GameAudioBar> {
  VoiceChat? _voice;

  @override
  void initState() {
    super.initState();
    if (!DominoSfx.silent) {
      SharedPreferences.getInstance().then((p) {
        final v = p.getDouble('game_volume');
        if (v != null && mounted) setState(() => DominoSfx.volume = v);
      }).catchError((_) {});
    }
    _voice = widget.link?.voice?..addListener(_changed);
  }

  void _changed() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _voice?.removeListener(_changed);
    super.dispose();
  }

  Future<void> _open() async {
    HapticFeedback.selectionClick();
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: RxDark.surface,
      builder: (ctx) => SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 18),
          child: Center(child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 480), child: _SoundSheet(link: widget.link))),
        ),
      ),
    );
    if (mounted) setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final muted = DominoSfx.volume <= 0.01;
    return Tooltip(
      message: context.s.t('ga_title'),
      child: GestureDetector(
        key: const ValueKey('ga_volume'),
        behavior: HitTestBehavior.opaque,
        onTap: _open,
        child: SizedBox(
          width: 40,
          height: 40,
          child: Stack(alignment: Alignment.center, children: [
            Container(
              width: 36,
              height: 36,
              decoration: BoxDecoration(color: const Color(0xFF26262A), borderRadius: BorderRadius.circular(11), border: Border.all(color: const Color(0x33FFFFFF))),
              alignment: Alignment.center,
              child: Icon(muted ? Icons.volume_off_rounded : Icons.volume_up_rounded, size: 20, color: RxDark.bone),
            ),
            if (_voice != null && _voice!.connected.isNotEmpty)
              PositionedDirectional(
                top: 0,
                end: 0,
                child: Container(width: 11, height: 11, decoration: BoxDecoration(shape: BoxShape.circle, color: const Color(0xFF2BD16D), border: Border.all(color: Colors.black, width: 1.5))),
              ),
          ]),
        ),
      ),
    );
  }
}

class _SoundSheet extends StatefulWidget {
  const _SoundSheet({required this.link});
  final MatchLink? link;
  @override
  State<_SoundSheet> createState() => _SoundSheetState();
}

class _SoundSheetState extends State<_SoundSheet> {
  late final VoiceChat? _v = widget.link?.voice?..addListener(_changed);

  void _changed() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _v?.removeListener(_changed);
    super.dispose();
  }

  void _game(double x) {
    setState(() => DominoSfx.volume = x);
    SharedPreferences.getInstance().then((p) => p.setDouble('game_volume', x)).catchError((_) => false);
  }

  Widget _level(IconData on, IconData off, String title, double value, ValueChanged<double> set) => Padding(
        padding: const EdgeInsets.only(bottom: 6),
        child: Row(children: [
          IconButton(onPressed: () => set(value > 0.01 ? 0 : 0.8), icon: Icon(value > 0.01 ? on : off, color: value > 0.01 ? RxDark.bone : RxDark.muted)),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Padding(padding: const EdgeInsets.symmetric(horizontal: 12), child: Text(title, style: RxTextDark.body(14.5, weight: FontWeight.w700))),
              Slider(value: value, onChanged: set, activeColor: RxDark.flare, inactiveColor: const Color(0x33FFFFFF)),
            ]),
          ),
          SizedBox(width: 44, child: Text('${(value * 100).round()}%', textAlign: TextAlign.center, style: RxTextDark.mono(13.5))),
        ]),
      );

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final v = _v;
    return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(s.t('ga_title'), textAlign: TextAlign.center, style: RxTextDark.display(21)),
      const SizedBox(height: 12),
      _level(Icons.volume_up_rounded, Icons.volume_off_rounded, s.t('ga_sound'), DominoSfx.volume, _game),
      if (widget.link != null) ...[
        _level(Icons.headset_rounded, Icons.headset_off_rounded, s.t('ga_rival_voice'), v == null ? 1 : (v.hearOn ? v.rivalVolume : 0), (x) {
          if (v == null) return;
          x <= 0.01 ? v.setHear(false) : v.setRivalVolume(x);
        }),
        const Divider(height: 18),
        SwitchListTile(
          contentPadding: const EdgeInsets.symmetric(horizontal: 12),
          value: v?.micOn ?? false,
          activeTrackColor: const Color(0xFF1FA855),
          onChanged: v == null ? null : (on) => v.setMic(on),
          title: Text(s.t('ga_mic'), style: RxTextDark.body(14.5, weight: FontWeight.w700)),
          subtitle: Text(s.t(v?.failed == true ? 'ga_no_mic' : (v?.micOn == true ? 'ga_mic_on' : 'ga_mic_off')), style: RxTextDark.body(12.5, color: RxDark.muted)),
        ),
        SwitchListTile(
          contentPadding: const EdgeInsets.symmetric(horizontal: 12),
          value: v?.speaker ?? true,
          activeTrackColor: RxDark.flare,
          onChanged: v == null ? null : (on) => v.setSpeaker(on),
          title: Text(s.t('ga_loudspeaker'), style: RxTextDark.body(14.5, weight: FontWeight.w700)),
          subtitle: Text(s.t('ga_loudspeaker_sub'), style: RxTextDark.body(12.5, color: RxDark.muted)),
        ),
      ],
    ]);
  }
}

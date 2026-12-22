import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../core/voice.dart';
import '../domino/sfx.dart';

/// The same three round buttons on top of every game table:
///   microphone (talk to the rival; starts off), headphones (hear the rival or not),
///   and the game sounds volume (with mute).
/// Practice games against the computer show only the volume button.
class GameAudioBar extends StatefulWidget {
  const GameAudioBar({super.key, this.matchId, this.vertical = false});

  /// Stacked in a column (narrow side panels, e.g. tawla in landscape).
  final bool vertical;

  /// The online match (voice goes through it); null for practice.
  final String? matchId;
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
    final id = widget.matchId;
    if (id != null && id.isNotEmpty && !DominoSfx.silent) {
      final app = AppScope.read(context);
      _voice = VoiceChat(app: app, matchId: id, me: app.userId)..addListener(_changed);
      _voice!.start();
    }
  }

  void _changed() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _voice?.removeListener(_changed);
    _voice?.dispose();
    super.dispose();
  }

  Future<void> _volume() async {
    final s = context.s;
    await showModalBottomSheet<void>(
      context: context,
      backgroundColor: RxDark.surface,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(22))),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) {
          void apply(double v) {
            set(() => DominoSfx.volume = v);
            setState(() {});
            SharedPreferences.getInstance().then((p) => p.setDouble('game_volume', v));
          }

          final v = _voice;
          return Padding(
            padding: const EdgeInsets.fromLTRB(20, 18, 20, 28),
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text(s.t('ga_sound'), style: RxTextDark.display(18)),
              const SizedBox(height: 8),
              Row(children: [
                IconButton(
                  onPressed: () => apply(DominoSfx.volume > 0.01 ? 0 : 0.8),
                  icon: Icon(DominoSfx.volume > 0.01 ? Icons.volume_up_rounded : Icons.volume_off_rounded, color: RxDark.flare),
                ),
                Expanded(
                  child: Slider(value: DominoSfx.volume, onChanged: apply, activeColor: RxDark.flare, inactiveColor: const Color(0x33FFFFFF)),
                ),
                SizedBox(width: 40, child: Text('${(DominoSfx.volume * 100).round()}%', style: RxTextDark.mono(13))),
              ]),
              if (v != null) ...[
                const Divider(height: 24),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  value: v.speaker,
                  onChanged: (on) async {
                    await v.setSpeaker(on);
                    set(() {});
                  },
                  title: Text(s.t('ga_loudspeaker'), style: RxTextDark.body(15)),
                  subtitle: Text(s.t('ga_loudspeaker_sub'), style: RxTextDark.body(12, color: RxDark.muted)),
                ),
              ],
            ]),
          );
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final v = _voice;
    final talking = v != null && v.connected.isNotEmpty;
    return Flex(direction: widget.vertical ? Axis.vertical : Axis.horizontal, mainAxisSize: MainAxisSize.min, children: [
      if (v != null) ...[
        _RoundBtn(
          key: const ValueKey('ga_mic'),
          icon: v.micOn ? Icons.mic_rounded : Icons.mic_off_rounded,
          on: v.micOn,
          tip: s.t(v.failed ? 'ga_no_mic' : (v.micOn ? 'ga_mic_on' : 'ga_mic_off')),
          badge: talking,
          onTap: v.failed
              ? () => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('ga_no_mic'))))
              : () {
                  HapticFeedback.selectionClick();
                  v.setMic(!v.micOn);
                },
        ),
        const SizedBox(width: 6, height: 6),
        _RoundBtn(
          key: const ValueKey('ga_hear'),
          icon: v.hearOn ? Icons.headset_rounded : Icons.headset_off_rounded,
          on: v.hearOn,
          tip: s.t(v.hearOn ? 'ga_hear_on' : 'ga_hear_off'),
          onTap: () {
            HapticFeedback.selectionClick();
            v.setHear(!v.hearOn);
          },
        ),
        const SizedBox(width: 6, height: 6),
      ],
      _RoundBtn(
        key: const ValueKey('ga_volume'),
        icon: DominoSfx.volume <= 0.01 ? Icons.volume_off_rounded : (DominoSfx.volume < 0.5 ? Icons.volume_down_rounded : Icons.volume_up_rounded),
        on: DominoSfx.volume > 0.01,
        tip: s.t('ga_sound'),
        onTap: _volume,
      ),
    ]);
  }
}

class _RoundBtn extends StatelessWidget {
  const _RoundBtn({super.key, required this.icon, required this.on, required this.tip, required this.onTap, this.badge = false});
  final IconData icon;
  final bool on;
  final String tip;
  final VoidCallback onTap;
  final bool badge;
  @override
  Widget build(BuildContext context) {
    return Tooltip(
      message: tip,
      child: GestureDetector(
        onTap: onTap,
        child: Stack(clipBehavior: Clip.none, children: [
          AnimatedContainer(
            duration: const Duration(milliseconds: 160),
            width: 36,
            height: 36,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: on ? fade(RxDark.flare, 0.22) : const Color(0x66000000),
              border: Border.all(color: on ? RxDark.flare : const Color(0x33FFFFFF)),
            ),
            child: Icon(icon, size: 19, color: on ? RxDark.bone : RxDark.muted),
          ),
          if (badge)
            const PositionedDirectional(
              top: -1,
              end: -1,
              child: CircleAvatar(radius: 5, backgroundColor: Color(0xFF10B981)),
            ),
        ]),
      ),
    );
  }
}

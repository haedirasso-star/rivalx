import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';

import '../core/browser.dart';
import '../core/config.dart';
import '../core/i18n.dart';
import '../core/theme.dart';

/// Cloudflare Turnstile "not a robot" check. Calls [onToken] with the token the server
/// verifies; tokens are single-use, so call [TurnstileBox.reset] after a failed sign-up.
class TurnstileBox extends StatefulWidget {
  const TurnstileBox({super.key, required this.onToken, this.lang = 'ar'});
  final void Function(String? token) onToken;
  final String lang;

  @override
  State<TurnstileBox> createState() => TurnstileBoxState();
}

class TurnstileBoxState extends State<TurnstileBox> {
  WebViewController? _web;
  bool _passed = false;
  bool _asking = false;

  /// In the browser the check opens in its own small window.
  Future<void> _ask() async {
    if (_asking) return;
    setState(() => _asking = true);
    final t = await browserCaptcha(RxConfig.turnstileSiteKey, widget.lang).catchError((_) => null);
    if (!mounted) return;
    setState(() {
      _asking = false;
      _passed = t != null;
    });
    widget.onToken(t);
  }

  String get _html => '''<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width,initial-scale=1">
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?onload=ready&render=explicit" async defer></script>
<style>html,body{margin:0;background:#17191C;display:flex;justify-content:center;align-items:center;height:100%}</style>
</head><body><div id="box"></div>
<script>
function ready(){turnstile.render('#box',{sitekey:'${RxConfig.turnstileSiteKey}',theme:'dark',language:'${widget.lang}',
 callback:function(t){Captcha.postMessage(t)},'expired-callback':function(){Captcha.postMessage('')},'error-callback':function(){Captcha.postMessage('')}});}
function again(){try{turnstile.reset('#box')}catch(e){}}
</script></body></html>''';

  @override
  void initState() {
    super.initState();
    if (kIsWeb) return;
    _web = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(RxColors.surface)
      ..addJavaScriptChannel('Captcha', onMessageReceived: (m) => widget.onToken(m.message.isEmpty ? null : m.message))
      ..loadHtmlString(_html, baseUrl: 'https://rivalx.app');
  }

  void reset() {
    widget.onToken(null);
    if (_passed) setState(() => _passed = false);
    _web?.runJavaScript('again()');
  }

  @override
  Widget build(BuildContext context) {
    final web = _web;
    if (web == null) {
      return Material(
        color: RxColors.surface,
        borderRadius: BorderRadius.circular(14),
        child: InkWell(
          key: const ValueKey('robot_check'),
          borderRadius: BorderRadius.circular(14),
          onTap: _passed ? null : _ask,
          child: SizedBox(
            height: 60,
            child: Row(children: [
              const SizedBox(width: 16),
              Icon(_passed ? Icons.check_circle_rounded : Icons.radio_button_unchecked_rounded, color: _passed ? RxColors.win : RxColors.muted, size: 26),
              const SizedBox(width: 12),
              Expanded(child: Text(context.s.t(_passed ? 'robot_ok' : 'robot_tap'), style: RxText.body(15, weight: FontWeight.w700))),
              if (_asking) const Padding(padding: EdgeInsets.symmetric(horizontal: 16), child: SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))),
            ]),
          ),
        ),
      );
    }
    return ClipRRect(
      borderRadius: BorderRadius.circular(6),
      child: SizedBox(height: 72, child: WebViewWidget(controller: web)),
    );
  }
}

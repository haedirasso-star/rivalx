import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';

import '../core/config.dart';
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
  late final WebViewController _web;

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
    _web = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(RxColors.surface)
      ..addJavaScriptChannel('Captcha', onMessageReceived: (m) => widget.onToken(m.message.isEmpty ? null : m.message))
      ..loadHtmlString(_html, baseUrl: 'https://rivalx.app');
  }

  void reset() {
    widget.onToken(null);
    _web.runJavaScript('again()');
  }

  @override
  Widget build(BuildContext context) {
    return ClipRRect(
      borderRadius: BorderRadius.circular(6),
      child: SizedBox(height: 72, child: WebViewWidget(controller: _web)),
    );
  }
}

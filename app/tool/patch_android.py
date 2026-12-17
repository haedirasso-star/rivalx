"""Adds internet permission, the app name and (for local testing over http) cleartext traffic
to the Android manifest that `flutter create` generates. Safe to run more than once."""
import pathlib
import re

p = pathlib.Path("android/app/src/main/AndroidManifest.xml")
s = p.read_text()
if "android.permission.INTERNET" not in s:
    s = s.replace("<application", '<uses-permission android:name="android.permission.INTERNET"/>\n    <application', 1)
if "usesCleartextTraffic" not in s:
    s = s.replace("<application", '<application\n        android:usesCleartextTraffic="true"', 1)
s = re.sub(r'android:label="[^"]*"', 'android:label="RivalX"', s, count=1)
p.write_text(s)
print("AndroidManifest.xml patched")

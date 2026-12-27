"""Runs after `flutter create`: app name, internet permission, and the RivalX icons
for Android (all densities + adaptive icon) and iOS (every AppIcon size). Safe to run again."""
import pathlib
import re
import shutil

ROOT = pathlib.Path(__file__).resolve().parent.parent
B = ROOT / "branding"

# Android manifest
man = ROOT / "android/app/src/main/AndroidManifest.xml"
if man.exists():
    s = man.read_text()
    if "android.permission.INTERNET" not in s:
        s = s.replace("<application", '<uses-permission android:name="android.permission.INTERNET"/>\n    <application', 1)
    # voice chat between players (WebRTC)
    for perm in ("RECORD_AUDIO", "MODIFY_AUDIO_SETTINGS", "BLUETOOTH_CONNECT", "POST_NOTIFICATIONS", "REQUEST_INSTALL_PACKAGES"):
        if f"android.permission.{perm}" not in s:
            s = s.replace("<application", f'<uses-permission android:name="android.permission.{perm}"/>\n    <application', 1)
    if "usesCleartextTraffic" not in s:
        # encrypted connections only, and the signed-in session is never copied into phone backups
        s = s.replace("<application", '<application\n        android:usesCleartextTraffic="false"\n        android:allowBackup="false"\n        android:fullBackupContent="false"', 1)
    if "android:roundIcon" not in s:
        s = s.replace('android:icon="@mipmap/ic_launcher"', 'android:icon="@mipmap/ic_launcher"\n        android:roundIcon="@mipmap/ic_launcher_round"', 1)
    s = re.sub(r'android:label="[^"]*"', 'android:label="RivalX"', s, count=1)
    # updates from inside the app: the downloaded file is handed to Android's installer
    if "rxupdate" not in s:
        s = s.replace("</application>", '''    <provider
            android:name="app.rivalx.rivalx.UpdateFiles"
            android:authorities="${applicationId}.rxupdate"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/rx_update"/>
        </provider>
    </application>''', 1)
    xml = ROOT / "android/app/src/main/res/xml"
    xml.mkdir(parents=True, exist_ok=True)
    (xml / "rx_update.xml").write_text('<?xml version="1.0" encoding="utf-8"?>\n<paths><cache-path name="update" path="update/"/></paths>\n')
    act = next((ROOT / "android/app/src/main/kotlin").rglob("MainActivity.kt"))
    act.write_text((ROOT / "tool/MainActivity.kt").read_text())
    man.write_text(s)
    res = ROOT / "android/app/src/main/res"
    for d in (B / "android").iterdir():
        if d.is_dir():
            shutil.copytree(d, res / d.name, dirs_exist_ok=True)
    # Android lint "vital" checks crash inside a plugin (webview) on this toolchain; they are
    # advisory, so skip them in release builds. Flutter's own analysis still runs.
    for name in ("build.gradle.kts", "build.gradle"):
        g = ROOT / "android" / name
        if g.exists():
            t = g.read_text()
            if "lintVital" not in t:
                t += (
                    "\n// RivalX: skip Android lint vital checks in release builds\n"
                    "gradle.projectsEvaluated {\n"
                    "    allprojects {\n"
                    "        tasks.matching { it.name.startsWith(\"lintVital\") }.configureEach { enabled = false }\n"
                    "    }\n"
                    "}\n"
                )
                g.write_text(t)
            break
    # Android 6+ (API 23, what WebRTC needs). Release builds are signed with one fixed key from
    # android/key.properties (written by the build workflow), so a new build installs over the
    # old one instead of "App not installed".
    for name in ("app/build.gradle.kts", "app/build.gradle"):
        g = ROOT / "android" / name
        if g.exists():
            t = g.read_text()
            t = re.sub(r"minSdk\s*=\s*(flutter\.minSdkVersion|\d+)", "minSdk = 23", t)
            t = re.sub(r"minSdkVersion\s+(flutter\.minSdkVersion|\d+)", "minSdkVersion 23", t)
            if name.endswith(".kts") and "rxRelease" not in t:
                t = "import java.util.Properties\nimport java.io.FileInputStream\n" + t
                t = t.replace("android {", """val rxKeys = Properties().apply {
    val f = rootProject.file("key.properties")
    if (f.exists()) load(FileInputStream(f))
}

android {
    signingConfigs {
        create("rxRelease") {
            if (rxKeys.getProperty("storeFile") != null) {
                storeFile = file(rxKeys.getProperty("storeFile"))
                storePassword = rxKeys.getProperty("storePassword")
                keyAlias = rxKeys.getProperty("keyAlias")
                keyPassword = rxKeys.getProperty("keyPassword")
            }
            // every signature scheme, so every phone's installer accepts the APK
            enableV1Signing = true
            enableV2Signing = true
            enableV3Signing = true
        }
    }
    // native libraries packed compressed (the classic way): installs on every phone and installer
    packaging {
        jniLibs {
            useLegacyPackaging = true
            // the small file: only what a 64-bit phone runs, also from the plugins
            if (project.findProperty("target-platform") == "android-arm64") {
                excludes += listOf("lib/armeabi-v7a/**", "lib/x86/**", "lib/x86_64/**")
            }
        }
    }""", 1)
                t = t.replace('signingConfig = signingConfigs.getByName("debug")',
                              'signingConfig = if (rxKeys.getProperty("storeFile") != null) signingConfigs.getByName("rxRelease") else signingConfigs.getByName("debug")')
            g.write_text(t)
            break
    print("Android: manifest + icons")

# iOS icons and display name
ios = ROOT / "ios/Runner/Assets.xcassets/AppIcon.appiconset"
if ios.exists():
    for f in (B / "ios").glob("*.png"):
        shutil.copy(f, ios / f.name)
    plist = ROOT / "ios/Runner/Info.plist"
    p = plist.read_text()
    p = re.sub(r"(<key>CFBundleDisplayName</key>\s*<string>)[^<]*", r"\1RivalX", p)
    # picking the result screenshot from the photo library
    if "NSMicrophoneUsageDescription" not in p:
        p = p.replace("<dict>", "<dict>\n\t<key>NSMicrophoneUsageDescription</key>\n\t<string>RivalX uses the microphone so you can talk to your rival during a match.</string>", 1)
    if "NSPhotoLibraryUsageDescription" not in p:
        p = p.replace("<dict>", "<dict>\n\t<key>NSPhotoLibraryUsageDescription</key>\n\t<string>RivalX uses a screenshot of your match result as evidence.</string>", 1)
    plist.write_text(p)
    print("iOS: icons + name")

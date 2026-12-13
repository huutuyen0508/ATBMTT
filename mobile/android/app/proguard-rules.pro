# Keep Flutter engine and app entry point intact under R8 obfuscation.
-keep class io.flutter.app.** { *; }
-keep class io.flutter.plugin.** { *; }
-keep class io.flutter.util.** { *; }
-keep class io.flutter.view.** { *; }
-keep class io.flutter.** { *; }
-keep class io.flutter.plugins.** { *; }
-keep class vn.atbmtt.atbmtt_mobile.MainActivity { *; }
-dontwarn io.flutter.embedding.**

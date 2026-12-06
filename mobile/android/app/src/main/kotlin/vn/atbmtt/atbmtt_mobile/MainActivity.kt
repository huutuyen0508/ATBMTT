package vn.atbmtt.atbmtt_mobile

import android.provider.Settings
import android.view.WindowManager
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.security.MessageDigest

class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "vn.atbmtt/exam")
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "secure" -> {
                        val flag = WindowManager.LayoutParams.FLAG_SECURE
                        if (call.arguments == true) window.addFlags(flag) else window.clearFlags(flag)
                        result.success(null)
                    }
                    "device" -> {
                        val id = Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID)
                        if (id.isNullOrBlank()) {
                            result.error("device_unavailable", "Không lấy được mã thiết bị.", null)
                        } else {
                            val hash = MessageDigest.getInstance("SHA-256")
                                .digest("vn.atbmtt.exam:$id".toByteArray())
                                .joinToString("") { "%02x".format(it) }
                            result.success(hash)
                        }
                    }
                    "rootSignal" -> result.success(
                        if (listOf("/system/bin/su", "/system/xbin/su", "/sbin/su").any { File(it).exists() })
                            "su_binary" else null
                    )
                    else -> result.notImplemented()
                }
            }
    }
}

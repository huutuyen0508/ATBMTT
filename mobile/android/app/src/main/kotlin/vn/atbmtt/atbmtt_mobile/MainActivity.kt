package vn.atbmtt.atbmtt_mobile

import android.os.Build
import android.os.Debug
import android.provider.Settings
import android.view.WindowManager
import com.google.android.play.core.integrity.IntegrityManagerFactory
import com.google.android.play.core.integrity.StandardIntegrityManager
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.security.MessageDigest

class MainActivity : FlutterActivity() {
    private fun detectRootOrTamperSignal(): String? {
        val suPaths = listOf(
            "/system/bin/su",
            "/system/xbin/su",
            "/sbin/su",
            "/su/bin/su",
            "/data/local/su",
            "/data/local/bin/su",
            "/data/local/xbin/su",
            "/system/sd/xbin/su",
        )
        if (suPaths.any { File(it).exists() }) return "su_binary"

        val magiskPaths = listOf(
            "/sbin/.magisk",
            "/data/adb/magisk",
            "/data/adb/ksu",
            "/system/app/Superuser.apk",
        )
        if (magiskPaths.any { File(it).exists() }) return "magisk_binary"

        val fridaPaths = listOf(
            "/data/local/tmp/frida-server",
            "/data/local/tmp/re.frida.server",
        )
        if (fridaPaths.any { File(it).exists() }) return "frida_server"

        val xposedPaths = listOf(
            "/system/framework/XposedBridge.jar",
            "/data/adb/lspd",
        )
        if (xposedPaths.any { File(it).exists() }) return "xposed_framework"

        try {
            val maps = File("/proc/self/maps").readText()
            if (maps.contains("frida-agent", ignoreCase = true) ||
                maps.contains("frida-gadget", ignoreCase = true)
            ) {
                return "frida_injection"
            }
            if (maps.contains("XposedBridge", ignoreCase = true)) {
                return "xposed_injection"
            }
        } catch (_: Exception) {
            // /proc/self/maps may be restricted on some hardened OEM ROMs.
        }

        if (Build.TAGS?.contains("test-keys") == true) return "test_keys"
        if (Debug.isDebuggerConnected()) return "debugger_attached"
        return null
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "vn.atbmtt/exam")
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "integrityToken" -> {
                        val project = call.argument<Number>("project")!!.toLong()
                        val hash = call.argument<String>("hash")!!
                        val prepare = StandardIntegrityManager.PrepareIntegrityTokenRequest.builder()
                            .setCloudProjectNumber(project).build()
                        val request = StandardIntegrityManager.StandardIntegrityTokenRequest.builder()
                            .setRequestHash(hash).build()
                        IntegrityManagerFactory.createStandard(applicationContext)
                            .prepareIntegrityToken(prepare)
                            .onSuccessTask { provider -> provider.request(request) }
                            .addOnSuccessListener { result.success(it.token()) }
                            .addOnFailureListener { result.error("integrity_failed", it.message, null) }
                    }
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
                    "rootSignal" -> result.success(detectRootOrTamperSignal())
                    else -> result.notImplemented()
                }
            }
    }
}

package com.buddy.android

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Base64
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.content.IntentCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.lang.ref.WeakReference
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.Executors

/**
 * Capacitor bridge exposing Android-only capabilities to Buddy Mobile:
 * - ForegroundService keep-alive (`startKeepAlive` / `stopKeepAlive`)
 * - System Share Intent receiver (`getPendingShare` + `shareReceived` event)
 * - Runtime microphone permission prompt + Android OS SpeechRecognizer streaming
 */
@CapacitorPlugin(
    name = "BuddyNative",
    permissions = [
        Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone")
    ]
)
class BuddyNativePlugin : Plugin() {

    private val mainHandler = Handler(Looper.getMainLooper())
    private var speechRecognizer: SpeechRecognizer? = null
    private val speechGeneration = AtomicInteger(0)
    private val apkDownloadInFlight = AtomicBoolean(false)
    private val apkDownloadCancelled = AtomicBoolean(false)
    @Volatile
    private var pendingInstallApk: ApkUpdateCache.CachedApk? = null
    private lateinit var apkCache: ApkUpdateCache

    override fun load() {
        super.load()
        apkCache = ApkUpdateCache(context)
        apkWorker.execute {
            try {
                apkCache.cleanup()
            } catch (_: Exception) {
                // 缓存清理失败不影响应用启动，下一次更新时再次尝试。
            }
        }
        BuddyConnectionService.ensureChannels(context)
        synchronized(lock) {
            activePlugin = WeakReference(this)
        }
    }

    override fun handleOnDestroy() {
        apkDownloadCancelled.set(true)
        speechGeneration.incrementAndGet()
        mainHandler.post { destroyRecognizerOnMain() }
        synchronized(lock) {
            if (activePlugin?.get() === this) {
                activePlugin = null
            }
        }
        super.handleOnDestroy()
    }

    @PluginMethod
    fun startKeepAlive(call: PluginCall) {
        val hostName = call.getString("hostName") ?: "桌面 Buddy"
        try {
            BuddyConnectionService.start(context.applicationContext, hostName)
            call.resolve(JSObject().put("ok", true))
        } catch (err: Exception) {
            call.resolve(JSObject().put("ok", false).put("error", err.message ?: "start_failed"))
        }
    }

    @PluginMethod
    fun stopKeepAlive(call: PluginCall) {
        try {
            BuddyConnectionService.stop(context.applicationContext)
            call.resolve(JSObject().put("ok", true))
        } catch (err: Exception) {
            call.resolve(JSObject().put("ok", false).put("error", err.message ?: "stop_failed"))
        }
    }

    @PluginMethod
    fun openBatteryOptimizationSettings(call: PluginCall) {
        try {
            val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
            } else {
                Intent(Settings.ACTION_SETTINGS)
            }.apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            (activity ?: context).startActivity(intent)
            call.resolve(JSObject().put("ok", true))
        } catch (_: Exception) {
            try {
                val fallback = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.fromParts("package", context.packageName, null)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(fallback)
                call.resolve(JSObject().put("ok", true))
            } catch (err: Exception) {
                call.resolve(JSObject().put("ok", false).put("error", err.message ?: "open_failed"))
            }
        }
    }

    @PluginMethod
    fun getPendingShare(call: PluginCall) {
        val payload = synchronized(lock) {
            val current = pendingShare
            pendingShare = null
            current
        }
        call.resolve(payload ?: JSObject())
    }

    @PluginMethod
    fun ensureMicrophonePermission(call: PluginCall) {
        if (hasMicrophonePermission()) {
            call.resolve(JSObject().put("granted", true))
            return
        }
        requestPermissionForAlias("microphone", call, "microphonePermissionCallback")
    }

    @PermissionCallback
    private fun microphonePermissionCallback(call: PluginCall) {
        call.resolve(JSObject().put("granted", hasMicrophonePermission()))
    }

    @PluginMethod
    fun isNativeSpeechAvailable(call: PluginCall) {
        mainHandler.post {
            val available = try {
                SpeechRecognizer.isRecognitionAvailable(context)
            } catch (_: Exception) {
                false
            }
            call.resolve(
                JSObject()
                    .put("available", available)
                    .put("permissionGranted", hasMicrophonePermission())
            )
        }
    }

    @PluginMethod
    fun startNativeSpeech(call: PluginCall) {
        if (!hasMicrophonePermission()) {
            requestPermissionForAlias("microphone", call, "startNativeSpeechPermissionCallback")
            return
        }
        beginNativeSpeech(call)
    }

    @PermissionCallback
    private fun startNativeSpeechPermissionCallback(call: PluginCall) {
        if (!hasMicrophonePermission()) {
            call.resolve(
                JSObject()
                    .put("started", false)
                    .put("permissionDenied", true)
                    .put("fallbackRecommended", false)
                    .put("error", "microphone_permission_denied")
            )
            return
        }
        beginNativeSpeech(call)
    }

    @PluginMethod
    fun stopNativeSpeech(call: PluginCall) {
        mainHandler.post {
            try {
                speechRecognizer?.stopListening()
                call.resolve(JSObject().put("ok", true))
            } catch (err: Exception) {
                call.resolve(JSObject().put("ok", false).put("error", err.message ?: "stop_failed"))
            }
        }
    }

    @PluginMethod
    fun cancelNativeSpeech(call: PluginCall) {
        speechGeneration.incrementAndGet()
        mainHandler.post {
            destroyRecognizerOnMain()
            call.resolve(JSObject().put("ok", true))
        }
    }

    @PluginMethod
    fun openExternalUrl(call: PluginCall) {
        val rawUrl = call.getString("url")?.trim()
        if (rawUrl.isNullOrEmpty() || (!rawUrl.startsWith("https://") && !rawUrl.startsWith("http://"))) {
            call.resolve(JSObject().put("ok", false).put("error", "invalid_url"))
            return
        }
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(rawUrl)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            (activity ?: context).startActivity(intent)
            call.resolve(JSObject().put("ok", true))
        } catch (err: Exception) {
            call.resolve(JSObject().put("ok", false).put("error", err.message ?: "open_url_failed"))
        }
    }

    @PluginMethod
    fun canInstallPackages(call: PluginCall) {
        call.resolve(JSObject().put("granted", hasInstallPackagesPermission()))
    }

    @PluginMethod
    fun openUnknownSourcesSettings(call: PluginCall) {
        val opened = launchUnknownSourcesSettings()
        call.resolve(JSObject().put("ok", opened))
    }

    @PluginMethod
    fun cancelApkDownload(call: PluginCall) {
        apkDownloadCancelled.set(true)
        call.resolve(JSObject().put("ok", true))
    }

    @PluginMethod
    fun installDownloadedApk(call: PluginCall) {
        val pending = pendingInstallApk
        val requested = call.getString("filePath")?.trim()
        apkWorker.execute {
            val cached = runCatching {
                if (pending != null && (requested.isNullOrEmpty() || pending.file.absolutePath == requested)) {
                    apkCache.find(pending.file.name, pending.sha256)
                } else null
            }.getOrNull()
            if (cached == null) {
                call.resolve(JSObject().put("ok", false).put("error", "apk_not_found")
                    .put("message", "安装包已失效，请重新下载"))
            } else {
                resolveApkInstall(call, cached)
            }
        }
    }

    @PluginMethod
    fun downloadAndInstallApk(call: PluginCall) {
        val rawUrl = call.getString("url")?.trim()
        if (rawUrl.isNullOrEmpty() || (!rawUrl.startsWith("https://") && !rawUrl.startsWith("http://"))) {
            call.resolve(
                JSObject()
                    .put("ok", false)
                    .put("error", "invalid_url")
                    .put("message", "安装包下载地址无效")
            )
            return
        }
        if (!apkDownloadInFlight.compareAndSet(false, true)) {
            call.resolve(
                JSObject()
                    .put("ok", false)
                    .put("error", "download_in_progress")
                    .put("message", "已有安装包正在下载中")
            )
            return
        }

        val rawName = call.getString("fileName")?.trim().orEmpty()
        val sanitizedName = rawName.replace(Regex("[^A-Za-z0-9._-]"), "_")
            .let { if (it.endsWith(".apk", ignoreCase = true) && it.length > 4) it else "buddy-update.apk" }
        val expectedSha256 = call.getString("expectedSha256")?.trim()?.lowercase(Locale.US).orEmpty()
        apkDownloadCancelled.set(false)

        apkWorker.execute {
            val tempFile = File(apkCache.directory, "$sanitizedName.tmp")
            var ownsTempFile = false
            var conn: HttpURLConnection? = null
            try {
                val cached = apkCache.find(sanitizedName, expectedSha256)
                if (cached != null) {
                    if (apkDownloadCancelled.get()) throw InterruptedException("cancelled")
                    resolveApkInstall(call, cached)
                    return@execute
                }
                pendingInstallApk = null
                val targetFile = apkCache.prepare(sanitizedName)
                check(tempFile.createNewFile()) { "无法创建更新临时文件" }
                ownsTempFile = true

                emitApkProgress(
                    JSObject()
                        .put("phase", "downloading")
                        .put("receivedBytes", 0L)
                        .put("totalBytes", -1L)
                        .put("percent", 0)
                )

                conn = openFollowingRedirects(rawUrl, maxRedirects = 5)
                val status = conn.responseCode
                if (status != HttpURLConnection.HTTP_OK) {
                    throw IllegalStateException("下载服务器返回 HTTP $status")
                }

                val totalBytes = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    conn.contentLengthLong
                } else {
                    conn.contentLength.toLong()
                }
                if (totalBytes > ApkUpdateCache.MAX_APK_BYTES) throw IllegalStateException("安装包体积异常，已中止下载")
                val digest = MessageDigest.getInstance("SHA-256")
                val header = ByteArray(4)
                var headerCount = 0
                var receivedBytes = 0L
                var lastEmitAt = 0L

                conn.inputStream.use { input ->
                    FileOutputStream(tempFile).use { output ->
                        val buffer = ByteArray(16 * 1024)
                        while (true) {
                            if (apkDownloadCancelled.get()) {
                                throw InterruptedException("cancelled")
                            }
                            val read = input.read(buffer)
                            if (read == -1) break
                            if (read == 0) continue
                            output.write(buffer, 0, read)
                            digest.update(buffer, 0, read)
                            if (headerCount < 4) {
                                val take = minOf(4 - headerCount, read)
                                System.arraycopy(buffer, 0, header, headerCount, take)
                                headerCount += take
                            }
                            receivedBytes += read
                            if (receivedBytes > ApkUpdateCache.MAX_APK_BYTES) throw IllegalStateException("安装包体积异常，已中止下载")

                            val now = System.currentTimeMillis()
                            if (now - lastEmitAt >= 120L) {
                                lastEmitAt = now
                                val percent = if (totalBytes > 0L) {
                                    ((receivedBytes * 100L) / totalBytes).toInt().coerceIn(0, 99)
                                } else {
                                    -1
                                }
                                emitApkProgress(
                                    JSObject()
                                        .put("phase", "downloading")
                                        .put("receivedBytes", receivedBytes)
                                        .put("totalBytes", totalBytes)
                                        .put("percent", percent)
                                )
                            }
                        }
                        output.flush()
                    }
                }

                if (apkDownloadCancelled.get()) {
                    throw InterruptedException("cancelled")
                }
                if (totalBytes > 0 && receivedBytes != totalBytes) throw IllegalStateException("安装包下载不完整，请重试")

                emitApkProgress(
                    JSObject()
                        .put("phase", "verifying")
                        .put("receivedBytes", receivedBytes)
                        .put("totalBytes", if (totalBytes > 0L) totalBytes else receivedBytes)
                        .put("percent", 100)
                )

                val isZipApk = headerCount == 4 &&
                    header[0] == 0x50.toByte() &&
                    header[1] == 0x4B.toByte() &&
                    header[2] == 0x03.toByte() &&
                    header[3] == 0x04.toByte()
                if (receivedBytes <= 4L || !isZipApk) {
                    tempFile.delete()
                    emitApkProgress(
                        JSObject()
                            .put("phase", "error")
                            .put("message", "下载的文件不是有效的安卓安装包，请检查网络或改用浏览器下载")
                    )
                    call.resolve(
                        JSObject()
                            .put("ok", false)
                            .put("error", "invalid_apk_file")
                            .put("message", "下载的文件不是有效的安卓安装包，请检查网络或改用浏览器下载")
                    )
                    return@execute
                }

                val computedSha256 = digest.digest().joinToString("") { "%02x".format(Locale.US, it) }
                if (expectedSha256.isNotEmpty() && computedSha256 != expectedSha256) {
                    tempFile.delete()
                    emitApkProgress(
                        JSObject()
                            .put("phase", "error")
                            .put("message", "安装包 SHA-256 完整性校验失败，请重试")
                    )
                    call.resolve(
                        JSObject()
                            .put("ok", false)
                            .put("error", "sha256_mismatch")
                            .put("message", "安装包 SHA-256 完整性校验失败，请重试")
                    )
                    return@execute
                }

                check(tempFile.renameTo(targetFile)) { "无法保存更新安装包" }
                try {
                    apkCache.validate(targetFile)
                } catch (err: Exception) {
                    targetFile.delete()
                    throw err
                }
                if (apkDownloadCancelled.get()) throw InterruptedException("cancelled")
                resolveApkInstall(call, ApkUpdateCache.CachedApk(targetFile, computedSha256))
            } catch (_: InterruptedException) {
                if (ownsTempFile) tempFile.delete()
                emitApkProgress(JSObject().put("phase", "cancelled"))
                call.resolve(
                    JSObject()
                        .put("ok", false)
                        .put("cancelled", true)
                        .put("error", "cancelled")
                )
            } catch (err: Exception) {
                if (ownsTempFile) tempFile.delete()
                val msg = err.message ?: "安装包下载失败"
                emitApkProgress(JSObject().put("phase", "error").put("message", msg))
                call.resolve(
                    JSObject()
                        .put("ok", false)
                        .put("error", "download_failed")
                        .put("message", msg)
                )
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Exception) {
                    // Best-effort cleanup.
                }
                apkDownloadInFlight.set(false)
            }
        }
    }

    private fun resolveApkInstall(call: PluginCall, cached: ApkUpdateCache.CachedApk) {
        val (file, sha256) = cached
        pendingInstallApk = cached
        mainHandler.post {
            try {
                val allowed = hasInstallPackagesPermission()
                if (allowed) launchApkInstaller(file) else launchUnknownSourcesSettings()
                val message = if (allowed) "已拉起系统安装界面" else "请在系统设置中允许 Buddy 安装未知应用，返回后将自动继续安装"
                emitApkProgress(JSObject().put("phase", if (allowed) "installing" else "permission_required")
                    .put("percent", 100).put("receivedBytes", file.length()).put("totalBytes", file.length()).put("message", message))
                call.resolve(JSObject().put("ok", allowed).put("installing", allowed).put("permissionRequired", !allowed)
                    .put("filePath", file.absolutePath).put("sha256", sha256).put("message", message))
            } catch (err: Exception) {
                call.resolve(JSObject().put("ok", false).put("error", "install_launch_failed")
                    .put("filePath", file.absolutePath).put("message", err.message ?: "无法调起系统安装器"))
            }
        }
    }

    private fun openFollowingRedirects(initialUrl: String, maxRedirects: Int): HttpURLConnection {
        var current = URL(initialUrl)
        for (hop in 0..maxRedirects) {
            val conn = (current.openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15_000
                readTimeout = 30_000
                setRequestProperty("User-Agent", "Buddy-Android")
                setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream, */*")
            }
            val code = conn.responseCode
            if (code in listOf(
                    HttpURLConnection.HTTP_MOVED_PERM,
                    HttpURLConnection.HTTP_MOVED_TEMP,
                    HttpURLConnection.HTTP_SEE_OTHER,
                    307,
                    308
                )
            ) {
                val location = conn.getHeaderField("Location")
                conn.disconnect()
                if (location.isNullOrBlank()) {
                    throw IllegalStateException("重定向响应缺少 Location 头（HTTP $code）")
                }
                val nextUrl = URL(current, location)
                if (nextUrl.protocol != "http" && nextUrl.protocol != "https") {
                    throw IllegalStateException("不支持的下载重定向协议（${nextUrl.protocol}）")
                }
                current = nextUrl
                continue
            }
            return conn
        }
        throw IllegalStateException("下载重定向次数过多")
    }

    private fun hasInstallPackagesPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                context.packageManager.canRequestPackageInstalls()
            } catch (_: Exception) {
                false
            }
        } else {
            true
        }
    }

    private fun launchUnknownSourcesSettings(): Boolean {
        return try {
            val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:${context.packageName}")
                )
            } else {
                Intent(Settings.ACTION_SECURITY_SETTINGS)
            }.apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            (activity ?: context).startActivity(intent)
            true
        } catch (_: Exception) {
            try {
                val fallback = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.fromParts("package", context.packageName, null)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(fallback)
                true
            } catch (_: Exception) {
                false
            }
        }
    }

    internal var apkContentUri: (File) -> Uri = { file ->
        FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
    }

    private fun launchApkInstaller(apkFile: File) {
        val apkUri = apkContentUri(apkFile)
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(apkUri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        (activity ?: context).startActivity(intent)
    }

    private fun emitApkProgress(payload: JSObject) {
        mainHandler.post {
            notifyListeners("apkDownloadProgress", payload, false)
        }
    }

    private fun hasMicrophonePermission(): Boolean {
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
    }

    private fun beginNativeSpeech(call: PluginCall) {
        val language = call.getString("language") ?: "auto"
        mainHandler.post {
            val available = try {
                SpeechRecognizer.isRecognitionAvailable(context)
            } catch (_: Exception) {
                false
            }
            if (!available) {
                call.resolve(
                    JSObject()
                        .put("started", false)
                        .put("permissionDenied", false)
                        .put("fallbackRecommended", true)
                        .put("error", "native_speech_unavailable")
                )
                return@post
            }

            destroyRecognizerOnMain()
            val generation = speechGeneration.incrementAndGet()
            var sawBeginningOfSpeech = false
            var hasEmittedText = false
            var lastMeterAt = 0L

            try {
                val recognizer = SpeechRecognizer.createSpeechRecognizer(context)
                speechRecognizer = recognizer
                recognizer.setRecognitionListener(object : RecognitionListener {
                    override fun onReadyForSpeech(params: Bundle?) {
                        if (speechGeneration.get() != generation) return
                        emitNativeSpeech(JSObject().put("type", "ready"))
                    }

                    override fun onBeginningOfSpeech() {
                        if (speechGeneration.get() != generation) return
                        sawBeginningOfSpeech = true
                    }

                    override fun onRmsChanged(rmsdB: Float) {
                        if (speechGeneration.get() != generation) return
                        val now = System.currentTimeMillis()
                        if (now - lastMeterAt < 50L) return
                        lastMeterAt = now
                        val normalized = ((rmsdB + 2f) / 12f).coerceIn(0f, 1f)
                        emitNativeSpeech(JSObject().put("type", "level").put("level", normalized.toDouble()))
                    }

                    override fun onBufferReceived(buffer: ByteArray?) = Unit

                    override fun onEndOfSpeech() = Unit

                    override fun onError(error: Int) {
                        if (speechGeneration.get() != generation) return
                        speechGeneration.incrementAndGet()
                        destroyRecognizerOnMain()

                        if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                            emitNativeSpeech(
                                JSObject()
                                    .put("type", "error")
                                    .put("code", error)
                                    .put("permissionDenied", true)
                                    .put("fallbackRecommended", false)
                                    .put("message", "系统未授予录音权限")
                            )
                            return
                        }

                        if ((error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) &&
                            (sawBeginningOfSpeech || hasEmittedText)
                        ) {
                            emitNativeSpeech(JSObject().put("type", "ended").put("reason", "no_speech"))
                            return
                        }

                        emitNativeSpeech(
                            JSObject()
                                .put("type", "error")
                                .put("code", error)
                                .put("permissionDenied", false)
                                .put("fallbackRecommended", !hasEmittedText)
                                .put("message", speechErrorMessage(error))
                        )
                    }

                    override fun onResults(results: Bundle?) {
                        if (speechGeneration.get() != generation) return
                        val text = extractRecognitionText(results)
                        if (!text.isNullOrEmpty()) {
                            hasEmittedText = true
                            emitNativeSpeech(JSObject().put("type", "final").put("text", text))
                        }
                        speechGeneration.incrementAndGet()
                        destroyRecognizerOnMain()
                        emitNativeSpeech(JSObject().put("type", "ended"))
                    }

                    override fun onPartialResults(partialResults: Bundle?) {
                        if (speechGeneration.get() != generation) return
                        val text = extractRecognitionText(partialResults)
                        if (!text.isNullOrEmpty()) {
                            hasEmittedText = true
                            emitNativeSpeech(JSObject().put("type", "partial").put("text", text))
                        }
                    }

                    override fun onEvent(eventType: Int, params: Bundle?) = Unit
                })

                val langTag = when (language) {
                    "zh" -> "zh-CN"
                    "en" -> "en-US"
                    else -> {
                        val currentTag = Locale.getDefault().toLanguageTag()
                        if (currentTag.isNullOrBlank()) "zh-CN" else currentTag
                    }
                }

                val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE, langTag)
                    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                }

                recognizer.startListening(intent)
                call.resolve(JSObject().put("started", true).put("language", langTag))
            } catch (err: Exception) {
                speechGeneration.incrementAndGet()
                destroyRecognizerOnMain()
                call.resolve(
                    JSObject()
                        .put("started", false)
                        .put("permissionDenied", false)
                        .put("fallbackRecommended", true)
                        .put("error", err.message ?: "native_speech_start_failed")
                )
            }
        }
    }

    private fun destroyRecognizerOnMain() {
        val current = speechRecognizer ?: return
        speechRecognizer = null
        try {
            current.cancel()
        } catch (_: Exception) {
            // Best-effort cancellation.
        }
        try {
            current.destroy()
        } catch (_: Exception) {
            // Best-effort teardown.
        }
    }

    private fun extractRecognitionText(bundle: Bundle?): String? {
        val list = bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) ?: return null
        return list.firstOrNull()?.trim()
    }

    private fun speechErrorMessage(code: Int): String = when (code) {
        SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT ->
            "系统语音识别网络不可用"
        SpeechRecognizer.ERROR_AUDIO ->
            "系统语音采集失败"
        SpeechRecognizer.ERROR_CLIENT ->
            "手机系统语音服务初始化失败"
        SpeechRecognizer.ERROR_SERVER ->
            "手机系统语音服务不可用"
        SpeechRecognizer.ERROR_RECOGNIZER_BUSY ->
            "手机系统语音引擎正忙"
        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT ->
            "未检测到语音内容"
        else ->
            "系统语音识别暂不可用（错误码 $code）"
    }

    private fun emitShare(payload: JSObject) {
        notifyListeners("shareReceived", payload, true)
    }

    private fun emitNativeSpeech(payload: JSObject) {
        notifyListeners("nativeSpeechEvent", payload, false)
    }

    companion object {
        // 串行处理清理、下载与授权后重试，避免 Activity 重建时删除正在写入的文件。
        private val apkWorker = Executors.newSingleThreadExecutor { task ->
            Thread(task, "buddy-apk-update").apply { isDaemon = true }
        }
        private const val MAX_SHARED_FILE_BYTES = 12 * 1024 * 1024
        private val URL_REGEX = Regex("""https?://\S+""")
        private val lock = Any()
        private var activePlugin: WeakReference<BuddyNativePlugin>? = null
        private var pendingShare: JSObject? = null

        fun handleIncomingIntent(context: Context, intent: Intent?) {
            if (intent == null || intent.action != Intent.ACTION_SEND) return

            val payload = JSObject()
            var hasContent = false

            val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim()
            if (!sharedText.isNullOrEmpty()) {
                payload.put("text", sharedText)
                val urlMatch = URL_REGEX.find(sharedText)?.value
                if (!urlMatch.isNullOrEmpty()) {
                    payload.put("url", urlMatch)
                }
                hasContent = true
            }

            val streamUri = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
            if (streamUri != null) {
                val filePayload = readUriAsBase64(context, streamUri, intent.type)
                if (filePayload != null) {
                    payload.put("fileName", filePayload.fileName)
                    payload.put("mimeType", filePayload.mimeType)
                    payload.put("dataBase64", filePayload.dataBase64)
                    hasContent = true
                }
            }

            if (!hasContent) return

            val plugin = synchronized(lock) {
                val current = activePlugin?.get()
                if (current == null) {
                    pendingShare = payload
                }
                current
            }
            plugin?.emitShare(payload)
        }

        private data class SharedFileData(
            val fileName: String,
            val mimeType: String,
            val dataBase64: String
        )

        private fun readUriAsBase64(context: Context, uri: Uri, fallbackMime: String?): SharedFileData? {
            return try {
                val resolver = context.contentResolver
                var fileName = "shared-file"
                resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                    if (cursor.moveToFirst()) {
                        val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (idx >= 0) {
                            cursor.getString(idx)?.takeIf { it.isNotBlank() }?.let { fileName = it }
                        }
                    }
                }
                val mimeType = resolver.getType(uri) ?: fallbackMime ?: "application/octet-stream"
                val bytes = resolver.openInputStream(uri)?.use { input ->
                    val out = ByteArrayOutputStream()
                    val buffer = ByteArray(16 * 1024)
                    var total = 0
                    while (true) {
                        val read = input.read(buffer)
                        if (read <= 0) break
                        total += read
                        if (total > MAX_SHARED_FILE_BYTES) {
                            return null
                        }
                        out.write(buffer, 0, read)
                    }
                    out.toByteArray()
                } ?: return null

                SharedFileData(
                    fileName = fileName,
                    mimeType = mimeType,
                    dataBase64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                )
            } catch (_: Exception) {
                null
            }
        }
    }
}

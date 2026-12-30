package com.buddy.android

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.util.Base64
import android.util.Base64InputStream
import android.webkit.MimeTypeMap
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.ByteArrayInputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean

@CapacitorPlugin(name = "BuddyFileSave")
class BuddyFileSavePlugin : Plugin() {
    private val saving = AtomicBoolean(false)

    @PluginMethod
    fun saveFile(call: PluginCall) {
        val url = call.getString("url")
        val base64 = call.getString("dataBase64")
        if (url != null) {
            val uri = Uri.parse(url)
            if (uri.scheme?.lowercase(Locale.ROOT) !in listOf("http", "https") || uri.host.isNullOrBlank()) {
                call.resolve(JSObject().put("ok", false).put("error", "invalid_url"))
                return
            }
        } else if (base64 == null) {
            call.resolve(JSObject().put("ok", false).put("error", "missing_content"))
            return
        }
        if (!saving.compareAndSet(false, true)) {
            call.resolve(JSObject().put("ok", false).put("error", "save_in_progress"))
            return
        }

        val fileName = (call.getString("fileName") ?: "download")
            .substringAfterLast('/').substringAfterLast('\\')
            .replace(Regex("[\\p{Cntrl}]"), "_").take(240).ifBlank { "download" }
        val extension = fileName.substringAfterLast('.', "").lowercase(Locale.ROOT)
        val mimeType = call.getString("mimeType")?.substringBefore(';')?.trim()
            ?.takeIf { it.contains('/') && it != "application/octet-stream" }
            ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)
            ?: "application/octet-stream"

        // 系统文件选择器授权所选文件，无需申请整个手机存储空间的访问权限。
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mimeType
            putExtra(Intent.EXTRA_TITLE, fileName)
        }
        activity.runOnUiThread {
            try {
                startActivityForResult(call, intent, "fileSaveSelected")
            } catch (err: Exception) {
                saving.set(false)
                call.resolve(JSObject().put("ok", false).put("error", err.message ?: "save_unavailable"))
            }
        }
    }

    @ActivityCallback
    private fun fileSaveSelected(call: PluginCall?, result: ActivityResult) {
        if (call == null) {
            saving.set(false)
            return
        }
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) {
            saving.set(false)
            call.resolve(JSObject().put("ok", false).put("cancelled", true))
            return
        }
        Thread({
            var connection: HttpURLConnection? = null
            try {
                val url = call.getString("url")
                val input = if (url != null) {
                    // HTTP 文件直接流式写入，避免视频经 WebView 转成巨大的 Base64。
                    val http = URL(url).openConnection() as HttpURLConnection
                    connection = http
                    http.connectTimeout = 15_000
                    http.readTimeout = 30_000
                    if (http.responseCode !in 200..299) {
                        throw IllegalStateException("http_${http.responseCode}")
                    }
                    http.inputStream
                } else {
                    val encoded = call.getString("dataBase64") ?: error("missing_content")
                    Base64InputStream(ByteArrayInputStream(encoded.toByteArray(Charsets.US_ASCII)), Base64.DEFAULT)
                }
                input.use { source ->
                    val output = context.contentResolver.openOutputStream(uri, "wt") ?: error("open_failed")
                    output.use { target -> source.copyTo(target) }
                }
                call.resolve(JSObject().put("ok", true))
            } catch (err: Exception) {
                // 创建后写入失败时清理空文件或残缺文件，避免误以为已经成功保存。
                try {
                    DocumentsContract.deleteDocument(context.contentResolver, uri)
                } catch (_: Exception) {
                    // 部分文件提供方不支持删除，仍需向界面返回保存失败。
                }
                call.resolve(JSObject().put("ok", false).put("error", err.message ?: "save_failed"))
            } finally {
                connection?.disconnect()
                saving.set(false)
            }
        }, "buddy-file-save").start()
    }
}

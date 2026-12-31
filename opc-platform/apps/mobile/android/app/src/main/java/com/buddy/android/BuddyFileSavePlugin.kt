package com.buddy.android

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Base64
import android.webkit.MimeTypeMap
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

@CapacitorPlugin(name = "BuddyFileSave")
class BuddyFileSavePlugin : Plugin() {
    private val saving = AtomicBoolean(false)
    private val stagingDir get() = File(context.cacheDir, "pending-downloads")

    private fun stagedFile(id: String): File {
        // 只接受插件生成的标识，不允许网页指定本地文件路径。
        require(UUID.fromString(id).toString() == id)
        return File(stagingDir, id)
    }

    private fun respond(call: PluginCall, result: JSObject) {
        bridge.executeOnMainThread { call.resolve(result) }
    }

    private fun failed(error: String) = JSObject().put("ok", false).put("error", error)

    @PluginMethod
    fun stageChunk(call: PluginCall) {
        // 分块暂存 WebView 独有的文件，避免整份 Base64 穿过桥接层或被写入 Activity 状态。
        try {
            val id = call.getString("fileId")
            val file = if (id == null) {
                val dir = stagingDir
                dir.mkdirs()
                val expired = System.currentTimeMillis() - 24 * 60 * 60 * 1000L
                dir.listFiles()?.filter { it.lastModified() < expired }?.forEach { it.delete() }
                stagedFile(UUID.randomUUID().toString()).also { check(it.createNewFile()) }
            } else {
                stagedFile(id).also { check(it.isFile) }
            }
            try {
                val data = call.getString("dataBase64") ?: error("missing_content")
                check(file.length() == call.getInt("offset")?.toLong())
                file.appendBytes(Base64.decode(data, Base64.DEFAULT))
            } catch (err: Exception) {
                file.delete()
                throw err
            }
            respond(call, JSObject().put("ok", true).put("fileId", file.name))
        } catch (_: Exception) {
            respond(call, failed("stage_failed"))
        }
    }

    @PluginMethod
    fun discardFile(call: PluginCall) {
        try {
            call.getString("fileId")?.let { stagedFile(it).delete() }
        } catch (_: Exception) {
            // 临时文件也会在下次下载时按过期时间清理。
        }
        respond(call, JSObject().put("ok", true))
    }

    @PluginMethod
    fun saveFile(call: PluginCall) {
        val url = call.getString("url")
        if (url != null) {
            val uri = Uri.parse(url)
            if (uri.scheme?.lowercase(Locale.ROOT) !in listOf("http", "https") || uri.host.isNullOrBlank()) {
                respond(call, failed("invalid_url"))
                return
            }
        } else if (call.getString("fileId") == null) {
            respond(call, failed("missing_content"))
            return
        }
        if (!saving.compareAndSet(false, true)) {
            respond(call, failed("save_in_progress"))
            return
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            writeFile(call, null)
            return
        }

        // Android 9 及以下仍用系统授权的单个文件，避免申请整个存储空间的读写权限。
        val (fileName, mimeType) = fileMetadata(call)
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mimeType
            putExtra(Intent.EXTRA_TITLE, fileName)
        }
        activity.runOnUiThread {
            try {
                startActivityForResult(call, intent, "fileSaveSelected")
            } catch (_: Exception) {
                saving.set(false)
                respond(call, failed("save_unavailable"))
            }
        }
    }

    private fun fileMetadata(call: PluginCall): Pair<String, String> {
        val fileName = (call.getString("fileName") ?: "download")
            .substringAfterLast('/').substringAfterLast('\\')
            .replace(Regex("[\\p{Cntrl}]"), "_").take(240).ifBlank { "download" }
        val extension = fileName.substringAfterLast('.', "").lowercase(Locale.ROOT)
        val mimeType = call.getString("mimeType")?.substringBefore(';')?.trim()
            ?.takeIf { it.contains('/') && it != "application/octet-stream" }
            ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)
            ?: "application/octet-stream"
        return fileName to mimeType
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
            respond(call, JSObject().put("ok", false).put("cancelled", true))
            return
        }
        writeFile(call, uri)
    }

    private fun writeFile(call: PluginCall, selected: Uri?) {
        val destination = DownloadDestination(context.applicationContext.contentResolver)
        Thread({
            val result = try {
                val (fileName, mimeType) = fileMetadata(call)
                destination.write(fileName, mimeType, selected) { output ->
                    val url = call.getString("url")
                    if (url != null) {
                        download(url, output)
                    } else {
                        val file = stagedFile(call.getString("fileId") ?: error("missing_content"))
                        file.inputStream().use { it.copyTo(output) }
                    }
                }
                JSObject().put("ok", true).put("destination", if (selected == null) "downloads" else "selected")
            } catch (_: Exception) {
                failed("save_failed")
            } finally {
                saving.set(false)
            }
            respond(call, result)
        }, "buddy-file-save").start()
    }

    private fun download(url: String, output: OutputStream) {
        val http = URL(url).openConnection() as HttpURLConnection
        try {
            http.connectTimeout = 15_000
            http.readTimeout = 30_000
            check(http.responseCode == HttpURLConnection.HTTP_OK) { "http_error" }
            val expected = http.getHeaderField("Content-Length")?.toLongOrNull()
            val copied = http.inputStream.use { it.copyTo(output) }
            check(expected == null || copied == expected) { "incomplete_download" }
        } finally {
            http.disconnect()
        }
    }
}

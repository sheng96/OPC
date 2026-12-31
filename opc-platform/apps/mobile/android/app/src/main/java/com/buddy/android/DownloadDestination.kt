package com.buddy.android

import android.content.ContentResolver
import android.content.ContentValues
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.MediaStore
import androidx.annotation.RequiresApi
import java.io.OutputStream

internal class DownloadDestination(private val resolver: ContentResolver) {
    @RequiresApi(Build.VERSION_CODES.Q)
    private fun createDownload(fileName: String, mimeType: String): Uri {
        val metadata = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, fileName)
            put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/")
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        return resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, metadata)
            ?: error("create_failed")
    }

    fun write(fileName: String, mimeType: String, selected: Uri?, copy: (OutputStream) -> Unit) {
        val uri = selected ?: if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            createDownload(fileName, mimeType)
        } else {
            error("missing_destination")
        }
        try {
            val output = resolver.openOutputStream(uri, if (selected == null) "w" else "wt")
                ?: error("open_failed")
            output.use(copy)
            // 等输出流成功关闭后才让其他应用看到文件，下载失败时只清理本次创建的条目。
            if (selected == null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val published = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
                check(resolver.update(uri, published, null, null) == 1) { "publish_failed" }
            }
        } catch (err: Exception) {
            try {
                if (selected == null) resolver.delete(uri, null, null)
                else DocumentsContract.deleteDocument(resolver, uri)
            } catch (_: Exception) {
                // 部分文件提供方不支持删除，保留原始写入错误。
            }
            throw err
        }
    }
}

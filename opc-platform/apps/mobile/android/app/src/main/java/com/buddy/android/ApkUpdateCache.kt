package com.buddy.android

import android.content.Context
import android.content.pm.PackageInfo
import android.os.Build
import java.io.File
import java.security.MessageDigest
import java.util.Locale

internal class ApkUpdateCache(private val context: Context, private val now: () -> Long = System::currentTimeMillis) {
    val directory = File(context.cacheDir, "updates")

    data class CachedApk(val file: File, val sha256: String)

    private fun checkDirectory() {
        check(directory.canonicalFile == File(context.cacheDir.canonicalFile, "updates")) { "更新缓存目录无效" }
    }

    private fun managed(file: File): Boolean =
        file.isFile && file.canonicalFile.parentFile == directory.canonicalFile && APK_NAME.matches(file.name.removeSuffix(".tmp"))

    private fun versionCode(info: PackageInfo): Long =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else info.versionCode.toLong()

    private fun isPendingUpdate(file: File): Boolean {
        checkDirectory()
        if (!managed(file) || file.length() <= 4L || file.length() > MAX_APK_BYTES ||
            now() - file.lastModified() >= MAX_AGE_MS || file.lastModified() > now()) return false
        val archive = context.packageManager.getPackageArchiveInfo(file.absolutePath, 0) ?: return false
        val namedVersion = Regex("Buddy-(.+)-android\\.apk", RegexOption.IGNORE_CASE).matchEntire(file.name)?.groupValues?.get(1)
        if (namedVersion != null && namedVersion != archive.versionName) return false
        val installed = context.packageManager.getPackageInfo(context.packageName, 0)
        return archive.packageName == context.packageName && versionCode(archive) > versionCode(installed)
    }

    fun cleanup() {
        checkDirectory()
        directory.listFiles()?.forEach { file ->
            // 安装器可能仍在读取新版本，只删除已安装、过期或损坏的缓存。
            if (managed(file) && (file.name.endsWith(".tmp") || !isPendingUpdate(file))) file.delete()
        }
    }

    fun prepare(fileName: String): File {
        checkDirectory()
        require(APK_NAME.matches(fileName)) { "安装包文件名无效" }
        check(directory.isDirectory || directory.mkdirs()) { "无法创建更新缓存目录" }
        directory.listFiles()?.forEach { file ->
            if (managed(file)) file.delete()
        }
        return File(directory, fileName)
    }

    fun find(fileName: String, expectedSha256: String): CachedApk? {
        if (!APK_NAME.matches(fileName)) return null
        val file = File(directory, fileName)
        if (!isPendingUpdate(file)) return null
        val hash = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(16 * 1024)
            while (true) {
                val read = input.read(buffer)
                if (read == -1) break
                hash.update(buffer, 0, read)
            }
        }
        val sha256 = hash.digest().joinToString("") { "%02x".format(Locale.US, it) }
        if (expectedSha256.isNotEmpty() && sha256 != expectedSha256) return null
        return CachedApk(file, sha256)
    }

    fun validate(file: File) {
        check(isPendingUpdate(file)) { "安装包无效或版本不高于当前应用，请重新检查更新" }
    }

    companion object {
        private val APK_NAME = Regex("[A-Za-z0-9][A-Za-z0-9._-]*\\.apk", RegexOption.IGNORE_CASE)
        const val MAX_APK_BYTES = 1_200L * 1_000_000
        const val MAX_AGE_MS = 7L * 24 * 60 * 60 * 1_000
    }
}

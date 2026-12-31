package com.buddy.android

import android.content.pm.PackageInfo
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File
import java.security.MessageDigest

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [29, 35])
class ApkUpdateCacheTest {
    private val context = RuntimeEnvironment.getApplication()
    private val manager = shadowOf(context.packageManager)
    private val installedCode = context.packageManager.getPackageInfo(context.packageName, 0).longVersionCode
    private val cache = ApkUpdateCache(context)
    private val name = "Buddy-0.1.31-android.apk"

    private fun stage(code: Long = installedCode + 1, appId: String = context.packageName): File {
        val file = cache.prepare(name)
        file.writeText("test-apk-bytes")
        manager.setPackageArchiveInfo(file.absolutePath, PackageInfo().apply {
            packageName = appId
            versionName = "0.1.31"
            longVersionCode = code
        })
        return file
    }

    @Test
    fun retainsPendingApkAcrossRestartsAndChecksTheDigest() {
        val file = stage()
        val digest = MessageDigest.getInstance("SHA-256").digest(file.readBytes()).joinToString("") { "%02x".format(it) }
        val restarted = ApkUpdateCache(context)
        restarted.cleanup()
        assertEquals(file, restarted.find(name, digest)?.file)
        assertNull(restarted.find(name, "0".repeat(64)))
        assertNull(restarted.find("../$name", digest))
        assertThrows(IllegalArgumentException::class.java) { cache.prepare("../$name") }
    }

    @Test
    fun cleansInstalledAndInterruptedPackagesWithoutTouchingOtherFiles() {
        val file = stage(installedCode)
        val temp = File(cache.directory, "$name.tmp").apply { writeText("partial") }
        val other = File(context.cacheDir, name).apply { writeText("keep") }
        cache.cleanup()
        assertFalse(file.exists())
        assertFalse(temp.exists())
        assertEquals("keep", other.readText())
    }

    @Test
    fun rejectsOtherAppsAndCleansExpiredPackages() {
        val wrongApp = stage(appId = "com.example.other")
        assertThrows(IllegalStateException::class.java) { cache.validate(wrongApp) }
        cache.cleanup()
        assertFalse(wrongApp.exists())
        val file = stage()
        val expired = ApkUpdateCache(context) { file.lastModified() + ApkUpdateCache.MAX_AGE_MS }
        expired.cleanup()
        assertFalse(file.exists())
    }
}

package com.buddy.android

import android.content.Intent
import android.content.pm.PackageInfo
import android.net.Uri
import android.provider.Settings
import com.getcapacitor.CapConfig
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLooper
import org.robolectric.shadows.ShadowWebView
import org.robolectric.util.ReflectionHelpers
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.security.MessageDigest
import java.util.UUID
import kotlin.concurrent.thread

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [29, 35])
class BuddyApkUpdateTest {
    private val controller = Robolectric.buildActivity(MainActivity::class.java)
    private lateinit var activity: MainActivity
    private lateinit var plugin: BuddyNativePlugin
    private lateinit var target: File
    private val bytes = byteArrayOf(0x50, 0x4B, 0x03, 0x04, 1, 2, 3, 4)
    private val sha256 = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    @Before
    fun setup() {
        ShadowWebView.setCurrentWebViewPackage(PackageInfo().apply {
            packageName = "com.google.android.webview"
            versionName = "130.0"
        })
        val config = CapConfig.Builder(controller.get()).setResolveServiceWorkerRequests(false).create()
        ReflectionHelpers.setField(controller.get(), "config", config)
        activity = controller.setup().get()
        plugin = activity.bridge.getPlugin("BuddyNative").instance as BuddyNativePlugin
        target = File(activity.cacheDir, "updates/Buddy-0.1.31-android.apk")
        // AndroidX 在路径检查中使用 Android 的正斜杠，Windows 上只模拟 URI 映射。
        if (File.separatorChar == '\\') {
            plugin.apkContentUri = { file ->
                check(file == target)
                Uri.parse("content://" + activity.packageName + ".fileprovider/apk_updates/" + file.name)
            }
        }
        val installed = activity.packageManager.getPackageInfo(activity.packageName, 0)
        shadowOf(activity.packageManager).setPackageArchiveInfo(target.absolutePath, PackageInfo().apply {
            packageName = activity.packageName
            versionName = "0.1.31"
            longVersionCode = installed.longVersionCode + 1
        })
    }

    @After
    fun tearDown() {
        controller.pause().stop().destroy()
    }

    private class Call(method: String, data: JSObject) :
        PluginCall(null, "BuddyNative", UUID.randomUUID().toString(), method, data) {
        @Volatile private var reply: JSObject? = null
        override fun resolve(result: JSObject) { reply = result }

        fun await(): JSObject {
            val deadline = System.nanoTime() + 5_000_000_000L
            while (reply == null && System.nanoTime() < deadline) {
                ShadowLooper.idleMainLooper()
                if (reply == null) Thread.sleep(5)
            }
            return checkNotNull(reply) { "未收到更新结果" }
        }
    }

    private fun download(url: String, digest: String): JSObject {
        val call = Call("downloadAndInstallApk", JSObject().put("url", url)
            .put("fileName", target.name).put("expectedSha256", digest))
        plugin.downloadAndInstallApk(call)
        return call.await()
    }

    private fun downloadOnce(digest: String): JSObject {
        ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { server ->
            server.soTimeout = 4000
            val worker = thread(isDaemon = true) {
                server.accept().use { socket ->
                    val reader = socket.getInputStream().bufferedReader()
                    while (!reader.readLine().isNullOrEmpty()) Unit
                    socket.getOutputStream().apply {
                        write(("HTTP/1.1 200 OK\r\nContent-Length: " + bytes.size + "\r\nConnection: close\r\n\r\n").toByteArray())
                        write(bytes)
                    }
                }
            }
            val result = download("http://127.0.0.1:" + server.localPort + "/buddy.apk", digest)
            worker.join(4000)
            return result
        }
    }

    @Test
    fun reusesDownloadAfterPermissionAndCancelledInstall() {
        val manager = shadowOf(activity.packageManager)
        manager.setCanRequestPackageInstalls(false)
        val downloaded = downloadOnce(sha256)
        assertTrue(downloaded.toString(), downloaded.optBoolean("permissionRequired"))
        assertEquals(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, shadowOf(activity).nextStartedActivity.action)
        assertArrayEquals(bytes, target.readBytes())
        manager.setCanRequestPackageInstalls(true)
        val retry = Call("installDownloadedApk", JSObject().put("filePath", target.absolutePath))
        plugin.installDownloadedApk(retry)
        val resumed = retry.await()
        assertTrue(resumed.toString(), resumed.optBoolean("installing"))
        val installer = shadowOf(activity).nextStartedActivity
        assertEquals(Intent.ACTION_VIEW, installer.action)
        assertEquals("content", installer.data?.scheme)
        assertTrue(installer.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0)
        // 模拟取消后再次点击更新，此时已关闭下载服务。
        val reused = download("http://127.0.0.1:1/buddy.apk", sha256)
        assertTrue(reused.toString(), reused.optBoolean("installing"))
        assertEquals(Intent.ACTION_VIEW, shadowOf(activity).nextStartedActivity.action)
        target.writeBytes(bytes.reversedArray())
        val damaged = Call("installDownloadedApk", JSObject())
        plugin.installDownloadedApk(damaged)
        assertFalse(damaged.await().optBoolean("ok"))
        assertNull(shadowOf(activity).nextStartedActivity)
    }

    @Test
    fun rejectsWrongDigestWithoutLeavingTemporaryFiles() {
        assertEquals("sha256_mismatch", downloadOnce("0".repeat(64)).getString("error"))
        assertFalse(target.exists())
        assertFalse(File(target.absolutePath + ".tmp").exists())
        assertNull(shadowOf(activity).nextStartedActivity)
    }
}

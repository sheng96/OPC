package com.buddy.android

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageInfo
import android.net.Uri
import android.os.Bundle
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.webkit.MimeTypeMap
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
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.ServerSocket
import java.util.UUID
import kotlin.concurrent.thread

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [29, 35])
class BuddyFileSavePluginTest {
    private val controller = Robolectric.buildActivity(MainActivity::class.java)
    private lateinit var activity: MainActivity
    private lateinit var plugin: BuddyFileSavePlugin
    private val bytes = ByteArray(256 * 1024 + 5) { it.toByte() }

    @Before
    fun setup() {
        ShadowWebView.setCurrentWebViewPackage(PackageInfo().apply {
            packageName = "com.google.android.webview"
            versionName = "130.0"
        })
        // Robolectric 没有系统 WebView 的 ServiceWorkerController，测试仅关闭这项拦截。
        val config = CapConfig.Builder(controller.get()).setResolveServiceWorkerRequests(false).create()
        ReflectionHelpers.setField(controller.get(), "config", config)
        activity = controller.setup().get()
        shadowOf(MimeTypeMap.getSingleton()).addExtensionMimeTypeMapping("pdf", "application/pdf")
        plugin = activity.bridge.getPlugin("BuddyFileSave").instance as BuddyFileSavePlugin
    }

    @After
    fun tearDown() {
        controller.pause().stop().destroy()
    }

    private class Call(method: String, data: JSObject) :
        PluginCall(null, "BuddyFileSave", UUID.randomUUID().toString(), method, data) {
        private var reply: JSObject? = null

        override fun resolve(result: JSObject) {
            assertSame(Looper.getMainLooper(), Looper.myLooper())
            assertNull(reply)
            reply = result
        }

        fun await(): JSObject {
            val deadline = System.nanoTime() + 5_000_000_000L
            while (reply == null && System.nanoTime() < deadline) {
                ShadowLooper.idleMainLooper()
                if (reply == null) Thread.sleep(5)
            }
            return checkNotNull(reply) { "Missing plugin reply for $methodName" }
        }
    }

    private fun stagedSave(): Call {
        var id: String? = null
        var offset = 0
        while (offset < bytes.size) {
            val size = minOf(bytes.size - offset, 192 * 1024)
            val options = JSObject().put("offset", offset)
                .put("dataBase64", Base64.encodeToString(bytes, offset, size, Base64.NO_WRAP))
            if (id != null) options.put("fileId", id)
            val call = Call("stageChunk", options)
            plugin.stageChunk(call)
            id = checkNotNull(call.await().getString("fileId"))
            offset += size
        }
        return Call("saveFile", JSObject().put("fileId", id).put("fileName", "文件.pdf"))
    }

    @Test
    fun savesToDownloadsWithoutLaunchingPicker() {
        val resolver = shadowOf(activity.contentResolver)
        val uri = Uri.withAppendedPath(MediaStore.Downloads.EXTERNAL_CONTENT_URI, "1")
        val output = ByteArrayOutputStream()
        resolver.registerOutputStream(uri, output)
        val call = stagedSave()
        plugin.saveFile(call)
        assertEquals("downloads", call.await().getString("destination"))
        assertNull(shadowOf(activity).nextStartedActivity)
        assertArrayEquals(bytes, output.toByteArray())
        val insert = resolver.insertStatements.single()
        assertEquals(MediaStore.Downloads.EXTERNAL_CONTENT_URI, insert.uri)
        assertEquals("Download/", insert.contentValues.getAsString(MediaStore.MediaColumns.RELATIVE_PATH))
        assertEquals("文件.pdf", insert.contentValues.getAsString(MediaStore.MediaColumns.DISPLAY_NAME))
        assertEquals("application/pdf", insert.contentValues.getAsString(MediaStore.MediaColumns.MIME_TYPE))
        assertEquals(1, insert.contentValues.getAsInteger(MediaStore.MediaColumns.IS_PENDING))
        val update = resolver.updateStatements.single()
        assertEquals(uri, update.uri)
        assertEquals(0, update.contentValues.getAsInteger(MediaStore.MediaColumns.IS_PENDING))
    }

    @Test
    fun removesIncompleteDownloadAndAllowsRetry() {
        val resolver = shadowOf(activity.contentResolver)
        val uri = Uri.withAppendedPath(MediaStore.Downloads.EXTERNAL_CONTENT_URI, "1")
        resolver.registerOutputStream(uri, object : ByteArrayOutputStream() {
            override fun close() = throw IOException("disk full")
        })
        val call = stagedSave()
        plugin.saveFile(call)
        assertFalse(call.await().getBoolean("ok"))
        assertTrue(resolver.updateStatements.isEmpty())
        assertEquals(uri, resolver.deleteStatements.single().uri)
        val output = ByteArrayOutputStream()
        resolver.registerOutputStream(Uri.withAppendedPath(MediaStore.Downloads.EXTERNAL_CONTENT_URI, "2"), output)
        val retry = stagedSave()
        plugin.saveFile(retry)
        assertTrue(retry.await().getBoolean("ok"))
        assertArrayEquals(bytes, output.toByteArray())
    }

    private fun saveHttp(contentLength: Int): Pair<JSObject, ByteArray> {
        val uri = Uri.withAppendedPath(MediaStore.Downloads.EXTERNAL_CONTENT_URI, "1")
        val output = ByteArrayOutputStream()
        shadowOf(activity.contentResolver).registerOutputStream(uri, output)
        ServerSocket(0, 1, java.net.InetAddress.getByName("127.0.0.1")).use { server ->
            server.soTimeout = 4000
            val worker = thread(isDaemon = true) {
                server.accept().use { socket ->
                    val reader = socket.getInputStream().bufferedReader()
                    while (!reader.readLine().isNullOrEmpty()) Unit
                    socket.getOutputStream().apply {
                        write("HTTP/1.1 200 OK\r\nContent-Length: $contentLength\r\nConnection: close\r\n\r\n".toByteArray())
                        write(bytes)
                    }
                }
            }
            val url = "http://127.0.0.1:${server.localPort}/file"
            val call = Call("saveFile", JSObject().put("url", url).put("fileName", "视频.mp4"))
            plugin.saveFile(call)
            val result = call.await()
            worker.join(4000)
            return result to output.toByteArray()
        }
    }

    @Test
    fun streamsHttpWithoutOpeningPicker() {
        val (result, data) = saveHttp(bytes.size)
        assertEquals("downloads", result.getString("destination"))
        assertNull(shadowOf(activity).nextStartedActivity)
        assertArrayEquals(bytes, data)
    }

    @Test
    fun deletesTruncatedHttpDownloadWithoutPublishing() {
        val (result, _) = saveHttp(bytes.size + 1)
        assertFalse(result.getBoolean("ok"))
        val resolver = shadowOf(activity.contentResolver)
        assertTrue(resolver.updateStatements.isEmpty())
        assertEquals(1, resolver.deleteStatements.size)
    }

    @Test
    @Config(sdk = [28])
    fun legacyPickerKeepsOnlyMetadataAndSupportsCancelAndRetry() {
        val first = stagedSave()
        plugin.saveFile(first)
        val picker = shadowOf(activity).nextStartedActivityForResult.intent
        assertEquals(Intent.ACTION_CREATE_DOCUMENT, picker.action)
        val state = Bundle()
        activity.bridge.saveInstanceState(state)
        assertTrue(state.toString().contains("fileId"))
        assertFalse(state.toString().contains("dataBase64"))
        shadowOf(activity).receiveResult(picker, Activity.RESULT_CANCELED, null)
        assertTrue(first.await().getBoolean("cancelled"))

        val second = stagedSave()
        plugin.saveFile(second)
        val retry = shadowOf(activity).nextStartedActivityForResult.intent
        val uri = Uri.parse("content://test/doc/1")
        val output = ByteArrayOutputStream()
        shadowOf(activity.contentResolver).registerOutputStream(uri, output)
        shadowOf(activity).receiveResult(retry, Activity.RESULT_OK, Intent().setData(uri))
        assertEquals("selected", second.await().getString("destination"))
        assertArrayEquals(bytes, output.toByteArray())
    }
}

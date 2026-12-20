package it.verogaming.stickerit

import android.content.res.AssetManager
import android.net.Uri
import android.util.Base64
import android.webkit.MimeTypeMap
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.BufferedOutputStream
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.io.OutputStream
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

const val PACK_MIME_TYPE = "application/vnd.stickerit+json"
const val PACK_EXTENSION = "stickerit"

private fun notFound() = WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))

/** Serves the web app built into assets/www, with the MIME types WebAssembly and modules need. */
class WebAppPathHandler(private val assets: AssetManager) : WebViewAssetLoader.PathHandler {

    override fun handle(path: String): WebResourceResponse {
        val relative = path.trimStart('/').ifEmpty { "index.html" }
        if (relative.split('/').any { it == ".." }) return notFound()
        return try {
            val stream = assets.open("www/$relative", AssetManager.ACCESS_STREAMING)
            val mime = mimeType(relative)
            val text = mime.startsWith("text/") || mime == "application/json" || mime == "image/svg+xml"
            WebResourceResponse(mime, if (text) "utf-8" else null, 200, "OK", mapOf("Cache-Control" to "no-cache"), stream)
        } catch (error: IOException) {
            notFound()
        }
    }

    private fun mimeType(path: String): String = when (path.substringAfterLast('.', "").lowercase(Locale.ROOT)) {
        "html" -> "text/html"
        "js", "mjs" -> "text/javascript"
        "css" -> "text/css"
        "json", "map" -> "application/json"
        "wasm" -> "application/wasm"
        "svg" -> "image/svg+xml"
        "png" -> "image/png"
        "jpg", "jpeg" -> "image/jpeg"
        "webp" -> "image/webp"
        "ico" -> "image/x-icon"
        "woff2" -> "font/woff2"
        "woff" -> "font/woff"
        "ttf" -> "font/ttf"
        "txt" -> "text/plain"
        else -> "application/octet-stream"
    }
}

/**
 * Files the app hands to the page (files opened with the app, packs from the QR code): the page reads
 * them with fetch() at https://appassets.androidplatform.net/api/files/<token>/<name>.
 */
class ServedFiles(private val root: File) {

    private class Entry(val file: File, val mime: String)

    private val entries = ConcurrentHashMap<String, Entry>()

    init {
        root.deleteRecursively()
        root.mkdirs()
    }

    /** A new empty file in its own folder; publish it once it is written. */
    fun create(name: String): Pair<String, File> {
        val token = UUID.randomUUID().toString()
        val folder = File(root, token)
        folder.mkdirs()
        return token to File(folder, safeFileName(name))
    }

    /** Makes [file] readable by the page; returns `{url, name}` for it. */
    fun publish(token: String, file: File, name: String, mime: String): JSONObject {
        entries[token] = Entry(file, mime)
        return JSONObject()
            .put("url", "https://${WebViewAssetLoader.DEFAULT_DOMAIN}/api/files/$token/${Uri.encode(name)}")
            .put("name", name)
    }

    fun remove(token: String) {
        entries.remove(token)
        File(root, token).deleteRecursively()
    }

    val pathHandler = WebViewAssetLoader.PathHandler { path ->
        val entry = entries[path.substringBefore('/')] ?: return@PathHandler notFound()
        try {
            WebResourceResponse(entry.mime, null, 200, "OK", mapOf("Cache-Control" to "no-store"), FileInputStream(entry.file))
        } catch (error: IOException) {
            notFound()
        }
    }
}

/** Files sent by the page in base64 pieces (stickers for WhatsApp, files to save or share). */
class Uploads(private val root: File) {

    class Upload(val file: File, val name: String, val mime: String) {
        internal var stream: OutputStream? = null
        internal var complete = false
    }

    private val pending = ConcurrentHashMap<String, Upload>()

    init {
        root.deleteRecursively()
        root.mkdirs()
    }

    fun begin(name: String, mime: String): String {
        val token = UUID.randomUUID().toString()
        val upload = Upload(File(root, token), name, mime)
        return try {
            upload.stream = BufferedOutputStream(upload.file.outputStream())
            pending[token] = upload
            token
        } catch (error: IOException) {
            ""
        }
    }

    fun chunk(token: String, base64: String): Boolean {
        val upload = pending[token] ?: return false
        return try {
            synchronized(upload) {
                val stream = upload.stream ?: return false
                stream.write(Base64.decode(base64, Base64.DEFAULT))
            }
            true
        } catch (error: Exception) {
            discard(token)
            false
        }
    }

    fun end(token: String): Boolean {
        val upload = pending[token] ?: return false
        return try {
            synchronized(upload) {
                upload.stream?.close()
                upload.stream = null
                upload.complete = true
            }
            true
        } catch (error: IOException) {
            discard(token)
            false
        }
    }

    /** The finished upload, now owned by the caller (who deletes its file). */
    fun take(token: String): Upload? {
        val upload = pending.remove(token) ?: return null
        synchronized(upload) {
            if (upload.complete) return upload
            closeQuietly(upload)
        }
        upload.file.delete()
        return null
    }

    private fun discard(token: String) {
        val upload = pending.remove(token) ?: return
        synchronized(upload) { closeQuietly(upload) }
        upload.file.delete()
    }

    private fun closeQuietly(upload: Upload) {
        try {
            upload.stream?.close()
        } catch (ignored: Exception) {
            // The file is deleted next anyway.
        }
    }
}

/** A name that is safe as a file name and still readable. */
fun safeFileName(name: String, fallback: String = "file"): String {
    val cleaned = name
        .replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), " ")
        .replace(Regex("\\s+"), " ")
        .trim()
        .trimStart('.')
    if (cleaned.isEmpty()) return fallback
    if (cleaned.length <= 120) return cleaned
    val extension = cleaned.substringAfterLast('.', "")
    return if (extension.isNotEmpty() && extension.length <= 10) {
        cleaned.take(119 - extension.length).trimEnd() + "." + extension
    } else {
        cleaned.take(120).trimEnd()
    }
}

/** The MIME type Android associates with the extension of [name], if any. */
fun mimeTypeOf(name: String): String? {
    val extension = name.substringAfterLast('.', "").lowercase(Locale.ROOT)
    if (extension.isEmpty()) return null
    if (extension == PACK_EXTENSION) return PACK_MIME_TYPE
    return MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)
}

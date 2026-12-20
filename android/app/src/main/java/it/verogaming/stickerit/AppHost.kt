package it.verogaming.stickerit

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.Toast
import androidx.core.content.FileProvider
import androidx.core.content.IntentCompat
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.util.Locale
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/** An error whose message is meant for the person using the app (in Italian). */
class HostException(message: String) : Exception(message)

/** `window.StickerItAndroid` in the page. Calls arrive on a WebView thread. */
class JsBridge(private val host: AppHost) {

    @JavascriptInterface
    fun call(method: String?, payload: String?, callbackId: String?) {
        host.call(method.orEmpty(), payload.orEmpty(), callbackId.orEmpty())
    }

    @JavascriptInterface
    fun uploadBegin(name: String?, mime: String?): String = host.uploads.begin(name.orEmpty(), mime.orEmpty())

    @JavascriptInterface
    fun uploadChunk(token: String?, base64: String?): Boolean = host.uploads.chunk(token.orEmpty(), base64.orEmpty())

    @JavascriptInterface
    fun uploadEnd(token: String?): Boolean = host.uploads.end(token.orEmpty())
}

/**
 * What the page asks of the app (see web/src/platform/host.ts): every call is answered with
 * `__stickerItHost.resolve(id, json)` or `.reject(id, message)`.
 */
class AppHost(private val activity: MainActivity) {

    private val context = activity.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val executor: ExecutorService = Executors.newCachedThreadPool()

    val files = ServedFiles(File(context.cacheDir, "served"))
    val uploads = Uploads(File(context.cacheDir, "uploads"))
    private val links = LinkDownloads(files)
    private val store = StickerStore(context)

    private var webView: WebView? = null
    private var pageReady = false
    private val queuedIncoming = ArrayList<JSONObject>()

    init {
        executor.execute { cleanSharedFiles() }
    }

    fun attach(view: WebView) {
        webView = view
        pageReady = false
    }

    fun detach() {
        webView = null
        pageReady = false
    }

    fun dispose() {
        detach()
        links.shutdown()
        executor.shutdown()
    }

    fun onResume() {
        if (pageReady) emit("resume", null)
    }

    // MARK: - Calls from the page

    fun call(method: String, payload: String, callbackId: String) {
        val reply = Reply(callbackId)
        val args = try {
            if (payload.isBlank()) JSONObject() else JSONObject(payload)
        } catch (error: JSONException) {
            reply.reject("Richiesta non valida.")
            return
        }
        main.post { dispatch(method, args, reply) }
    }

    private fun dispatch(method: String, args: JSONObject, reply: Reply) {
        try {
            when (method) {
                "app.ready" -> {
                    pageReady = true
                    reply.resolve(null)
                    val items = ArrayList(queuedIncoming)
                    queuedIncoming.clear()
                    for (item in items) emit("incoming", item)
                }
                "app.info" -> reply.resolve(JSONObject().put("version", versionName()))
                "app.theme" -> {
                    activity.applyTheme(ThemeColors.parse(args.optBoolean("dark"), args.optString("top"), args.optString("bottom")))
                    reply.resolve(null)
                }
                "app.open" -> {
                    openExternal(Uri.parse(args.getString("url")))
                    reply.resolve(null)
                }
                "link.start" -> {
                    val id = links.start(args.getString("url"), args.optString("mode", "video"))
                    reply.resolve(JSONObject().put("id", id))
                }
                "link.status" -> reply.resolve(links.status(args.getString("id")))
                "link.cancel" -> {
                    links.cancel(args.getString("id"))
                    reply.resolve(null)
                }
                "file.save" -> saveFile(args, reply)
                "file.share" -> shareFile(args, reply)
                "whatsapp.state" -> background(reply) { whatsAppState(args.getString("identifier")) }
                "whatsapp.add" -> addToWhatsApp(args, reply)
                "whatsapp.remove" -> background(reply) {
                    store.delete(args.getString("identifier"))
                    StickerContentProvider.notifyChange(context)
                    null
                }
                else -> reply.reject("Questa funzione non c'è in questa versione dell'app: aggiornala.")
            }
        } catch (error: Exception) {
            reply.reject(describe(error))
        }
    }

    // MARK: - Saving and sharing

    private fun saveFile(args: JSONObject, reply: Reply) {
        val upload = uploads.take(args.getString("token")) ?: throw HostException("Il file da salvare non è arrivato all'app: riprova.")
        val name = safeFileName(args.optString("name").ifBlank { upload.name })
        // The type Android links to the extension, so the file picker keeps the name as it is.
        val mime = mimeTypeOf(name)?.takeIf { it != PACK_MIME_TYPE } ?: "application/octet-stream"
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(mime)
            .putExtra(Intent.EXTRA_TITLE, name)
        val started = activity.launchForResult(intent) { result ->
            val target = result.data?.data
            if (result.resultCode != Activity.RESULT_OK || target == null) {
                upload.file.delete()
                reply.resolve(JSONObject().put("saved", false))
                return@launchForResult
            }
            background(reply) {
                try {
                    val output = context.contentResolver.openOutputStream(target, "w") ?: throw HostException("Non riesco a scrivere il file.")
                    output.use { stream -> upload.file.inputStream().use { it.copyTo(stream) } }
                } finally {
                    upload.file.delete()
                }
                JSONObject().put("saved", true)
            }
        }
        if (!started) {
            upload.file.delete()
            throw HostException("Non trovo un'app per salvare i file.")
        }
    }

    private fun shareFile(args: JSONObject, reply: Reply) {
        val upload = uploads.take(args.getString("token")) ?: throw HostException("Il file da condividere non è arrivato all'app: riprova.")
        val name = safeFileName(args.optString("name").ifBlank { upload.name })
        val title = args.optString("title").ifBlank { activity.getString(R.string.share_title) }
        backgroundThen(reply, {
            val folder = File(File(context.cacheDir, "shared"), System.currentTimeMillis().toString())
            folder.mkdirs()
            val file = File(folder, name)
            if (!upload.file.renameTo(file)) {
                upload.file.copyTo(file, overwrite = true)
                upload.file.delete()
            }
            file
        }) { file ->
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
            val mime = mimeTypeOf(name) ?: args.optString("mime").ifBlank { "application/octet-stream" }
            val send = Intent(Intent.ACTION_SEND)
                .setType(mime)
                .putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            send.clipData = ClipData.newRawUri(name, uri)
            try {
                activity.startActivity(Intent.createChooser(send, title))
                reply.resolve(JSONObject().put("shared", true))
            } catch (error: ActivityNotFoundException) {
                reply.reject("Nessuna app può ricevere questo file.")
            }
        }
    }

    /** Files shared earlier: kept for a while, the receiving app may still be reading them. */
    private fun cleanSharedFiles() {
        val folders = File(context.cacheDir, "shared").listFiles() ?: return
        val limit = System.currentTimeMillis() - 6 * 60 * 60 * 1000L
        for (folder in folders) {
            if (folder.lastModified() < limit) folder.deleteRecursively()
        }
    }

    // MARK: - WhatsApp

    private val authority get() = StickerContentProvider.authority(context)

    private fun whatsAppState(identifier: String): JSONObject {
        val status = WhatsApp.status(context, identifier, authority)
        val stored = store.load(identifier)
        return JSONObject()
            .put("installed", status.installed)
            .put("added", stored != null && status.added)
            .put("syncedVersion", stored?.version ?: JSONObject.NULL)
    }

    private fun addToWhatsApp(args: JSONObject, reply: Reply) {
        val request = PackRequest.parse(args, uploads)
        backgroundThen(reply, {
            val status = try {
                WhatsApp.status(context, request.identifier, authority)
            } catch (error: Exception) {
                request.discard()
                throw error
            }
            if (!status.installed) {
                request.discard()
                throw HostException("WhatsApp non è installato su questo telefono.")
            }
            store.save(request)
            StickerContentProvider.notifyChange(context)
            status
        }) { status ->
            if (status.added) {
                // Already in WhatsApp: the new image_data_version makes it reload the pack.
                reply.resolve(JSONObject().put("result", "updated"))
                return@backgroundThen
            }
            val intent = WhatsApp.addPackIntent(request.identifier, authority, request.name)
            val launch = when {
                status.missingInConsumer && status.missingInBusiness ->
                    Intent.createChooser(intent, activity.getString(R.string.add_to_whatsapp))
                status.missingInConsumer -> intent.setPackage(WhatsApp.CONSUMER)
                else -> intent.setPackage(WhatsApp.BUSINESS)
            }
            val started = activity.launchForResult(launch) { result ->
                if (result.resultCode == Activity.RESULT_OK) {
                    reply.resolve(JSONObject().put("result", "added"))
                    return@launchForResult
                }
                val validationError = result.data?.getStringExtra("validation_error")
                if (validationError != null) {
                    Log.w(TAG, "WhatsApp refused the pack: $validationError")
                    reply.reject("WhatsApp non ha accettato il pacchetto ($validationError).")
                } else {
                    reply.resolve(JSONObject().put("result", "cancelled"))
                }
            }
            if (!started) reply.reject("Non riesco ad aprire WhatsApp: aggiornalo dal Play Store e riprova.")
        }
    }

    // MARK: - Files and links opened with the app

    fun handleIntent(intent: Intent?) {
        intent ?: return
        val streams = ArrayList<Uri>()
        val links = ArrayList<String>()
        when (intent.action) {
            Intent.ACTION_SEND -> {
                IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.let { streams += it }
                if (streams.isEmpty()) intent.getStringExtra(Intent.EXTRA_TEXT)?.let { links += findLinks(it) }
            }
            Intent.ACTION_VIEW -> {
                val data = intent.data ?: return
                when (data.scheme) {
                    "content", "file" -> streams += data
                    "stickerit" -> {
                        importRemotePack(data)
                        return
                    }
                }
            }
            else -> return
        }
        if (streams.isEmpty() && links.isEmpty()) return
        executor.execute {
            val received = JSONArray()
            var failed = false
            for (uri in streams) {
                try {
                    received.put(importUri(uri))
                } catch (error: Exception) {
                    Log.w(TAG, "Cannot read $uri", error)
                    failed = true
                }
            }
            main.post {
                if (failed) toast(R.string.open_failed)
                deliverIncoming(JSONObject().put("files", received).put("links", JSONArray(links)))
            }
        }
    }

    private fun deliverIncoming(items: JSONObject) {
        if ((items.optJSONArray("files")?.length() ?: 0) == 0 && (items.optJSONArray("links")?.length() ?: 0) == 0) return
        if (pageReady) emit("incoming", items) else queuedIncoming += items
    }

    /** Copies a shared file into the app: the permission to read it ends with the sharing app's intent. */
    private fun importUri(uri: Uri): JSONObject {
        if (isOwnPrivateUri(uri)) throw IOException("Refused: $uri points to StickerIt's own data")
        val resolver = context.contentResolver
        var name: String? = null
        if (uri.scheme == "content") {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst() && !cursor.isNull(0)) name = cursor.getString(0)
            }
        }
        val type = resolver.getType(uri)
        var fileName = safeFileName(name ?: uri.lastPathSegment.orEmpty(), "file")
        if (!fileName.contains('.') && type != null) {
            android.webkit.MimeTypeMap.getSingleton().getExtensionFromMimeType(type)?.let { fileName += ".$it" }
        }
        val (token, file) = files.create(fileName)
        try {
            val input = resolver.openInputStream(uri) ?: throw IOException("No stream for $uri")
            input.use { source -> file.outputStream().use { copyLimited(source, it, MAX_INCOMING_BYTES) } }
        } catch (error: Exception) {
            files.remove(token)
            throw error
        }
        val mime = mimeTypeOf(fileName) ?: type ?: "application/octet-stream"
        return files.publish(token, file, fileName, mime)
    }

    /**
     * Another app could hand StickerIt a file:// path inside StickerIt's own data, or a URI of its own
     * providers, to make it read its private files: those are never opened.
     */
    private fun isOwnPrivateUri(uri: Uri): Boolean = when (uri.scheme) {
        "content" -> uri.authority.orEmpty().let { it == context.packageName || it.startsWith("${context.packageName}.") }
        "file" -> {
            val target = try {
                uri.path?.let { File(it).canonicalPath }
            } catch (error: IOException) {
                null
            }
            target == null || listOf(context.dataDir, context.filesDir, context.cacheDir).any { folder ->
                val root = folder.canonicalPath
                target == root || target.startsWith(root + File.separator)
            }
        }
        else -> true
    }

    /**
     * stickerit://import?url=http://192.168.1.20:8787/... : a pack offered by the Windows program on
     * the same Wi-Fi. Any web page can open such a link, so only addresses of the local network are
     * accepted, and nothing is downloaded until the person confirms.
     */
    private fun importRemotePack(link: Uri) {
        val parsed = link.getQueryParameter("url")?.let { Uri.parse(it) }
        val host = parsed?.host
        if (parsed == null || (parsed.scheme != "http" && parsed.scheme != "https") || host == null || !isLocalNetworkHost(host)) {
            toast(R.string.pack_link_invalid)
            return
        }
        AlertDialog.Builder(activity)
            .setTitle(R.string.pack_import_title)
            .setMessage(activity.getString(R.string.pack_import_message, host))
            .setPositiveButton(R.string.pack_import_confirm) { _, _ -> downloadRemotePack(parsed) }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun downloadRemotePack(url: Uri) {
        toast(R.string.pack_downloading)
        executor.execute {
            try {
                val request = Request.Builder().url(url.toString()).header("User-Agent", "StickerIt Android").build()
                // No redirects: the pack has to come from the computer that was confirmed.
                val client = Http.client.newBuilder().followRedirects(false).followSslRedirects(false).build()
                client.newCall(request).execute().use { response ->
                    if (!response.isSuccessful) throw IOException("HTTP ${response.code}")
                    var fileName = safeFileName(Uri.decode(url.lastPathSegment.orEmpty()), "Pacchetto")
                    if (!fileName.endsWith(".$PACK_EXTENSION")) fileName += ".$PACK_EXTENSION"
                    val (token, file) = files.create(fileName)
                    try {
                        file.outputStream().use { output -> copyLimited(response.body.byteStream(), output, MAX_PACK_BYTES) }
                    } catch (error: Exception) {
                        files.remove(token)
                        throw error
                    }
                    val item = files.publish(token, file, fileName, PACK_MIME_TYPE)
                    main.post { deliverIncoming(JSONObject().put("files", JSONArray().put(item)).put("links", JSONArray())) }
                }
            } catch (error: Exception) {
                Log.w(TAG, "Cannot download the pack", error)
                main.post { toast(R.string.pack_download_failed) }
            }
        }
    }

    private fun findLinks(text: String): List<String> =
        Regex("https?://[^\\s<>\"']+").findAll(text).map { it.value.trimEnd('.', ',', ')', ';') }.toList()

    // MARK: - Helpers

    fun openExternal(uri: Uri) {
        if (uri.scheme != "http" && uri.scheme != "https" && uri.scheme != "mailto") return
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
        } catch (error: ActivityNotFoundException) {
            toast(R.string.link_unavailable)
        }
    }

    private fun toast(message: Int) {
        Toast.makeText(activity, message, Toast.LENGTH_LONG).show()
    }

    private fun versionName(): String {
        val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.packageManager.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(0))
        } else {
            @Suppress("DEPRECATION")
            context.packageManager.getPackageInfo(context.packageName, 0)
        }
        return info.versionName ?: "1.0"
    }

    private fun <T> background(reply: Reply, work: () -> T) {
        executor.execute {
            try {
                reply.resolve(work())
            } catch (error: Exception) {
                Log.w(TAG, "Call failed", error)
                reply.reject(describe(error))
            }
        }
    }

    private fun <T> backgroundThen(reply: Reply, work: () -> T, then: (T) -> Unit) {
        executor.execute {
            try {
                val value = work()
                main.post {
                    try {
                        then(value)
                    } catch (error: Exception) {
                        Log.w(TAG, "Call failed", error)
                        reply.reject(describe(error))
                    }
                }
            } catch (error: Exception) {
                Log.w(TAG, "Call failed", error)
                reply.reject(describe(error))
            }
        }
    }

    private fun describe(error: Exception): String = when (error) {
        is HostException -> error.message.orEmpty()
        is JSONException -> "Richiesta non valida."
        is IOException -> "Operazione non riuscita: ${error.message ?: "errore di lettura o scrittura"}."
        else -> "Operazione non riuscita (${error.javaClass.simpleName})."
    }

    private fun emit(type: String, data: JSONObject?) {
        evaluate("window.__stickerItHost&&window.__stickerItHost.emit(${JSONObject.quote(type)},${JSONObject.quote(data?.toString().orEmpty())})")
    }

    private fun evaluate(script: String) {
        main.post { webView?.evaluateJavascript(script, null) }
    }

    inner class Reply(private val id: String) {
        fun resolve(value: Any?) {
            val json = when (value) {
                null, Unit -> ""
                is JSONObject, is JSONArray -> value.toString()
                is String -> JSONObject.quote(value)
                is Boolean, is Number -> value.toString()
                else -> JSONObject.wrap(value)?.toString().orEmpty()
            }
            evaluate("window.__stickerItHost&&window.__stickerItHost.resolve(${JSONObject.quote(id)},${JSONObject.quote(json)})")
        }

        fun reject(message: String) {
            evaluate("window.__stickerItHost&&window.__stickerItHost.reject(${JSONObject.quote(id)},${JSONObject.quote(message)})")
        }
    }

    companion object {
        private const val TAG = "StickerIt"
        private const val MAX_PACK_BYTES = 64L * 1024 * 1024

        /** Files received from other apps: long videos fit, a stream that never ends does not. */
        private const val MAX_INCOMING_BYTES = 2L * 1024 * 1024 * 1024

        private fun copyLimited(input: InputStream, output: OutputStream, limit: Long) {
            val buffer = ByteArray(64 * 1024)
            var total = 0L
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                total += read
                if (total > limit) throw IOException("More than $limit bytes")
                output.write(buffer, 0, read)
            }
        }

        /** Private IPv4 addresses and .local names: where the Windows program serves packs. */
        fun isLocalNetworkHost(host: String): Boolean {
            if (host.endsWith(".local", ignoreCase = true)) return true
            val octets = host.split('.').map { it.toIntOrNull() ?: return false }
            if (octets.size != 4 || octets.any { it !in 0..255 }) return false
            return octets[0] == 10 || (octets[0] == 172 && octets[1] in 16..31) || (octets[0] == 192 && octets[1] == 168)
        }
    }
}

/** Shared files: a .stickerit pack keeps its own type, so StickerIt opens it on the other phone. */
class SharedFilesProvider : FileProvider() {
    override fun getType(uri: Uri): String? {
        if (uri.lastPathSegment?.lowercase(Locale.ROOT)?.endsWith(".$PACK_EXTENSION") == true) return PACK_MIME_TYPE
        return super.getType(uri)
    }
}

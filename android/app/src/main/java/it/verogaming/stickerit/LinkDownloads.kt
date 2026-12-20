package it.verogaming.stickerit

import android.net.Uri
import android.util.Log
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import org.schabi.newpipe.extractor.Image
import org.schabi.newpipe.extractor.MediaFormat
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.downloader.Downloader
import org.schabi.newpipe.extractor.downloader.Request
import org.schabi.newpipe.extractor.downloader.Response
import org.schabi.newpipe.extractor.exceptions.ContentNotAvailableException
import org.schabi.newpipe.extractor.exceptions.ExtractionException
import org.schabi.newpipe.extractor.exceptions.ReCaptchaException
import org.schabi.newpipe.extractor.localization.ContentCountry
import org.schabi.newpipe.extractor.localization.Localization
import org.schabi.newpipe.extractor.services.youtube.YoutubeParsingHelper
import org.schabi.newpipe.extractor.stream.AudioStream
import org.schabi.newpipe.extractor.stream.AudioTrackType
import org.schabi.newpipe.extractor.stream.DeliveryMethod
import org.schabi.newpipe.extractor.stream.StreamInfo
import org.schabi.newpipe.extractor.stream.StreamType
import org.schabi.newpipe.extractor.stream.VideoStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import okhttp3.Request as HttpRequest

object Http {
    /** The browser NewPipe presents itself as. */
    const val USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:153.0) Gecko/20100101 Firefox/153.0"

    val client: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            .build()
    }
}

/** NewPipe Extractor talks to YouTube through this. */
private class NewPipeHttp(private val client: OkHttpClient) : Downloader() {

    override fun execute(request: Request): Response {
        val method = request.httpMethod()
        val data = request.dataToSend()
        val body = when {
            data != null -> data.toRequestBody(null)
            method == "POST" || method == "PUT" -> ByteArray(0).toRequestBody(null)
            else -> null
        }
        val builder = HttpRequest.Builder()
            .url(request.url())
            .method(method, body)
            .header("User-Agent", Http.USER_AGENT)
        for ((name, values) in request.headers()) {
            builder.removeHeader(name)
            for (value in values) builder.addHeader(name, value)
        }
        client.newCall(builder.build()).execute().use { response ->
            if (response.code == 429) throw ReCaptchaException("reCaptcha Challenge requested", request.url())
            val text = response.body.string()
            return Response(response.code, response.message, response.headers.toMultimap(), text, response.request.url.toString())
        }
    }
}

private object NewPipeSetup {
    @Volatile
    private var ready = false

    @Synchronized
    fun ensure() {
        if (ready) return
        val locale = Locale.getDefault()
        val language = locale.language.ifBlank { "it" }
        val country = locale.country.ifBlank { "IT" }
        NewPipe.init(NewPipeHttp(Http.client), Localization(language, country), ContentCountry(country))
        ready = true
    }
}

/** An HTTP answer other than 2xx while downloading. */
private class HttpStatusException(val code: Int) : IOException("HTTP $code")

/** The person cancelled the download. */
private class DownloadCancelled : Exception()

/**
 * Downloads from links (YouTube, SoundCloud and the other sites NewPipe supports): the video
 * (picture only) and the audio separately, or the audio and its cover. The page joins them.
 */
class LinkDownloads(private val files: ServedFiles) {

    private enum class Mode { VIDEO, AUDIO }

    private class Job {
        @Volatile var state = "preparing"
        @Volatile var progress: Double? = null
        @Volatile var message = "Leggo il link…"
        @Volatile var title: String? = null
        @Volatile var results: List<JSONObject> = emptyList()
        @Volatile var call: Call? = null
        val cancelled = AtomicBoolean(false)
        val tokens = ArrayList<String>()

        fun checkCancelled() {
            if (cancelled.get()) throw DownloadCancelled()
        }
    }

    /** One file to download; [urls] are alternatives (thumbnails that may be missing). */
    private class Part(val urls: List<String>, val baseName: String, val suffix: String, val mime: String?, val label: String, val required: Boolean)

    private val jobs = ConcurrentHashMap<String, Job>()
    private val executor = Executors.newFixedThreadPool(2)

    fun start(url: String, mode: String): String {
        val id = UUID.randomUUID().toString()
        val job = Job()
        jobs[id] = job
        executor.execute { run(job, url.trim(), if (mode == "audio") Mode.AUDIO else Mode.VIDEO) }
        return id
    }

    fun status(id: String): JSONObject {
        val job = jobs[id] ?: throw HostException("Questo download non esiste più: riprova.")
        return JSONObject()
            .put("state", job.state)
            .put("progress", job.progress ?: JSONObject.NULL)
            .put("message", job.message)
            .put("title", job.title ?: JSONObject.NULL)
            .put("files", JSONArray(job.results))
    }

    fun cancel(id: String) {
        val job = jobs[id] ?: return
        job.cancelled.set(true)
        job.call?.cancel()
        if (job.state == "preparing" || job.state == "downloading") {
            job.state = "cancelled"
            job.message = "Download annullato."
        }
    }

    fun shutdown() {
        for (job in jobs.values) {
            job.cancelled.set(true)
            job.call?.cancel()
        }
        executor.shutdownNow()
    }

    private fun run(job: Job, url: String, mode: Mode) {
        try {
            NewPipeSetup.ensure()
            val service = try {
                NewPipe.getServiceByUrl(url)
            } catch (error: ExtractionException) {
                throw HostException("Questo link non è supportato: usa un link di YouTube o SoundCloud.")
            }
            val info = StreamInfo.getInfo(service, url)
            job.checkCancelled()
            job.title = info.name
            if (info.streamType == StreamType.LIVE_STREAM || info.streamType == StreamType.AUDIO_LIVE_STREAM) {
                throw HostException("Le dirette non si possono scaricare: riprova quando sono finite.")
            }

            val parts = plan(info, mode)
            val sizes = parts.map { part -> part.urls.firstOrNull()?.let { expectedSize(it) } }
            val total = sizes.filterNotNull().sum()
            var done = 0L
            val results = ArrayList<JSONObject>()
            job.state = "downloading"
            for ((index, part) in parts.withIndex()) {
                job.message = "Scarico ${part.label}…"
                job.progress = if (total > 0) done.toDouble() / total else null
                val saved = try {
                    download(job, part) { bytes ->
                        if (total > 0 && sizes[index] != null) job.progress = ((done + bytes).toDouble() / total).coerceAtMost(1.0)
                    }
                } catch (error: Exception) {
                    if (part.required || error is DownloadCancelled) throw error
                    Log.w(TAG, "Optional ${part.baseName} not downloaded", error)
                    null
                }
                if (saved != null) {
                    results += saved
                    if (sizes[index] != null) done += sizes[index]!!
                }
            }
            job.checkCancelled()
            job.results = results
            job.progress = 1.0
            job.message = "Download completato."
            job.state = "done"
        } catch (error: Exception) {
            for (token in job.tokens) files.remove(token)
            if (job.cancelled.get() || error is DownloadCancelled) {
                job.state = "cancelled"
                job.message = "Download annullato."
            } else {
                Log.w(TAG, "Download failed: $url", error)
                job.message = describe(error)
                job.state = "error"
            }
        }
    }

    // MARK: - Choosing what to download

    private fun plan(info: StreamInfo, mode: Mode): List<Part> {
        val duration = info.duration
        val audio = pickAudio(info.audioStreams)
        val parts = ArrayList<Part>()

        if (mode == Mode.VIDEO) {
            if (duration > 60 * 60) {
                throw HostException("Il video dura più di un'ora: scegli \"Solo audio e copertina\" oppure un video più breve.")
            }
            // Stickers are 512 × 512: a smaller picture is enough for long videos.
            val maxHeight = when {
                duration in 1L..300L -> 720
                duration in 301L..1200L -> 480
                else -> 360
            }
            val videoOnly = pickVideo(info.videoOnlyStreams, maxHeight)
            if (videoOnly != null && audio != null) {
                parts += part(videoOnly.content, "video", videoOnly.format, "il video", true)
                parts += part(audio.content, "audio", audio.format, "l'audio", true)
            } else {
                pickVideo(info.videoStreams, maxHeight)?.let { muxed ->
                    parts += part(muxed.content, "video", muxed.format, "il video", true)
                }
            }
        }

        if (parts.isEmpty()) {
            if (duration > 3 * 60 * 60) throw HostException("Il contenuto dura più di tre ore: scegline uno più breve.")
            if (audio == null) throw HostException("Non trovo un audio scaricabile per questo link.")
            parts += part(audio.content, "audio", audio.format, "l'audio", true)
            val covers = thumbnails(info.thumbnails)
            if (covers.isNotEmpty()) parts += Part(covers, "copertina", "jpg", null, "la copertina", false)
        }
        return parts
    }

    private fun part(url: String, baseName: String, format: MediaFormat?, label: String, required: Boolean) =
        Part(listOf(url), baseName, format?.suffix ?: "bin", format?.mimeType, label, required)

    private fun pickAudio(streams: List<AudioStream>): AudioStream? {
        val usable = streams.filter { it.isUrl && it.deliveryMethod == DeliveryMethod.PROGRESSIVE_HTTP && it.format != null }
        // The original language, not a dubbed or described track.
        val original = usable.filter { it.audioTrackType == null || it.audioTrackType == AudioTrackType.ORIGINAL }.ifEmpty { usable }
        return original.maxWithOrNull(compareBy<AudioStream>({ audioRank(it.format) }, { bitrate(it) }))
    }

    /** Opus is decoded the same way on every phone; AAC and MP3 are fine too. */
    private fun audioRank(format: MediaFormat?): Int = when (format) {
        MediaFormat.WEBMA_OPUS, MediaFormat.WEBMA, MediaFormat.OPUS -> 3
        MediaFormat.M4A, MediaFormat.MP3 -> 2
        MediaFormat.OGG -> 1
        else -> 0
    }

    private fun bitrate(stream: AudioStream): Int = if (stream.averageBitrate > 0) stream.averageBitrate else stream.bitrate

    private fun pickVideo(streams: List<VideoStream>, maxHeight: Int): VideoStream? {
        val usable = streams.filter {
            it.isUrl && it.deliveryMethod == DeliveryMethod.PROGRESSIVE_HTTP &&
                (it.format == MediaFormat.MPEG_4 || it.format == MediaFormat.WEBM)
        }
        if (usable.isEmpty()) return null
        val sized = usable.filter { it.height > 0 }
        if (sized.isEmpty()) return usable.maxByOrNull { videoRank(it) }
        val fitting = sized.filter { it.height <= maxHeight }
        val pool = fitting.ifEmpty {
            val smallest = sized.minOf { it.height }
            sized.filter { it.height == smallest }
        }
        return pool.maxWithOrNull(
            compareBy<VideoStream>(
                { it.height },
                { if (it.fps in 1..30) 1 else 0 },
                { videoRank(it) },
                { -it.bitrate },
            ),
        )
    }

    /** H.264 is the cheapest for the phone to decode; VP9 and AV1 work too. */
    private fun videoRank(stream: VideoStream): Int {
        val codec = stream.codec.orEmpty().lowercase(Locale.ROOT)
        return when {
            codec.startsWith("avc1") -> 4
            codec.startsWith("vp09.02") -> 1
            codec.startsWith("vp9") || codec.startsWith("vp09") -> 3
            codec.startsWith("av01") -> 2
            stream.format == MediaFormat.MPEG_4 -> 3
            else -> 1
        }
    }

    private fun thumbnails(images: List<Image>): List<String> =
        images.filter { it.url.isNotBlank() }
            .sortedByDescending { if (it.height > 0) it.height else 0 }
            .map { it.url }
            .distinct()
            .take(3)

    // MARK: - Downloading

    private fun download(job: Job, part: Part, onBytes: (Long) -> Unit): JSONObject {
        var lastError: Exception? = null
        for (url in part.urls) {
            job.checkCancelled()
            val (token, file) = files.create("${part.baseName}.${part.suffix}")
            synchronized(job.tokens) { job.tokens += token }
            try {
                val contentType = if (isYouTubeMedia(url)) {
                    fetchYouTube(job, url, file, onBytes)
                    null
                } else {
                    fetchPlain(job, url, file, onBytes)
                }
                val mime = part.mime ?: contentType?.substringBefore(';')?.trim()?.ifEmpty { null } ?: "application/octet-stream"
                var name = file.name
                if (part.mime == null) {
                    // Covers: the extension follows what the site sent.
                    val extension = when (mime) {
                        "image/webp" -> "webp"
                        "image/png" -> "png"
                        else -> "jpg"
                    }
                    name = "${part.baseName}.$extension"
                }
                return files.publish(token, file, name, mime)
            } catch (error: Exception) {
                files.remove(token)
                if (error is DownloadCancelled) throw error
                lastError = error
            }
        }
        throw lastError ?: IOException("Nothing to download")
    }

    private fun isYouTubeMedia(url: String): Boolean {
        val uri = Uri.parse(url)
        return uri.host.orEmpty().endsWith("googlevideo.com") && uri.path.orEmpty().contains("/videoplayback")
    }

    private fun expectedSize(url: String): Long? =
        if (isYouTubeMedia(url)) Uri.parse(url).getQueryParameter("clen")?.toLongOrNull() else null

    /**
     * YouTube media, in pieces as YouTube's own player asks for them (as NewPipe's player does):
     * `&range=` and `&rn=` on the address, a POST with a two-byte body.
     */
    private fun fetchYouTube(job: Job, url: String, file: File, onBytes: (Long) -> Unit) {
        val total = expectedSize(url)
        val userAgent = if (YoutubeParsingHelper.isVisionOsStreamingUrl(url)) {
            YoutubeParsingHelper.getVisionOsUserAgent(null)
        } else {
            Http.USER_AGENT
        }
        val web = YoutubeParsingHelper.isWebStreamingUrl(url)
        var offset = 0L
        var requestNumber = 0
        FileOutputStream(file).use { output ->
            while (total == null || offset < total) {
                job.checkCancelled()
                val end = if (total != null) minOf(offset + CHUNK_BYTES, total) - 1 else offset + CHUNK_BYTES - 1
                val builder = HttpRequest.Builder()
                    .url("$url&range=$offset-$end&rn=${requestNumber++}")
                    .post(YOUTUBE_POST_BODY.toRequestBody(null))
                    .header("User-Agent", userAgent)
                if (web) {
                    builder.header("Origin", "https://www.youtube.com")
                        .header("Referer", "https://www.youtube.com/")
                        .header("Sec-Fetch-Dest", "empty")
                        .header("Sec-Fetch-Mode", "cors")
                        .header("Sec-Fetch-Site", "cross-site")
                }
                val read = try {
                    execute(job, builder.build(), output) { onBytes(offset + it) }
                } catch (error: HttpStatusException) {
                    // Plan B: a plain ranged GET, as NewPipe's downloader does.
                    val fallback = HttpRequest.Builder()
                        .url(url)
                        .header("User-Agent", userAgent)
                        .header("Range", "bytes=$offset-$end")
                        .build()
                    execute(job, fallback, output) { onBytes(offset + it) }
                }
                if (read == 0L) break
                offset += read
                if (total == null && read < CHUNK_BYTES) break
            }
        }
        if (total != null && offset < total) throw IOException("Download interrotto")
    }

    private fun fetchPlain(job: Job, url: String, file: File, onBytes: (Long) -> Unit): String? {
        val request = HttpRequest.Builder().url(url).header("User-Agent", Http.USER_AGENT).build()
        FileOutputStream(file).use { output ->
            var contentType: String? = null
            execute(job, request, output, { response -> contentType = response.header("Content-Type") }, onBytes)
            return contentType
        }
    }

    private fun execute(
        job: Job,
        request: HttpRequest,
        output: OutputStream,
        onResponse: (okhttp3.Response) -> Unit = {},
        onBytes: (Long) -> Unit,
    ): Long {
        val call = Http.client.newCall(request)
        job.call = call
        try {
            call.execute().use { response ->
                if (!response.isSuccessful) throw HttpStatusException(response.code)
                onResponse(response)
                return copy(job, response.body.byteStream(), output, onBytes)
            }
        } catch (error: IOException) {
            if (job.cancelled.get()) throw DownloadCancelled()
            throw error
        } finally {
            job.call = null
        }
    }

    private fun copy(job: Job, input: InputStream, output: OutputStream, onBytes: (Long) -> Unit): Long {
        val buffer = ByteArray(64 * 1024)
        var total = 0L
        while (true) {
            job.checkCancelled()
            val read = input.read(buffer)
            if (read < 0) break
            output.write(buffer, 0, read)
            total += read
            onBytes(total)
        }
        return total
    }

    private fun describe(error: Exception): String {
        if (error is HostException) return error.message.orEmpty()
        if (error is ReCaptchaException) return "YouTube ha bloccato per un po' le richieste da questa rete: riprova più tardi o con un'altra connessione."
        if (error is ContentNotAvailableException) {
            return when (error.javaClass.simpleName) {
                "AgeRestrictedContentException" -> "Il video è vietato ai minori: YouTube non lo fa scaricare senza accesso."
                "GeographicRestrictionException" -> "Il contenuto non è disponibile nel tuo paese."
                "PrivateContentException" -> "Il contenuto è privato."
                "PaidContentException", "YoutubeMusicPremiumContentException", "SoundCloudGoPlusContentException" ->
                    "Il contenuto è a pagamento e non si può scaricare."
                "SignInConfirmNotBotException" -> "YouTube chiede di confermare che non sei un bot: riprova più tardi o con un'altra rete."
                else -> "Il contenuto non è disponibile."
            }
        }
        if (error is HttpStatusException) {
            return if (error.code == 403) {
                "Il sito ha rifiutato il download (errore 403): riprova tra qualche minuto."
            } else {
                "Download non riuscito (errore ${error.code})."
            }
        }
        if (error is UnknownHostException || error is SocketTimeoutException) return "Connessione non riuscita: controlla Internet e riprova."
        if (error is ExtractionException) {
            return "Non riesco a leggere questo link: forse il sito è cambiato. Aggiorna l'app o riprova più tardi."
        }
        if (error is IOException) return "Download non riuscito: controlla la connessione e riprova."
        return "Download non riuscito (${error.javaClass.simpleName})."
    }

    companion object {
        private const val TAG = "StickerIt"
        private const val CHUNK_BYTES = 4L * 1024 * 1024
        private val YOUTUBE_POST_BODY = byteArrayOf(0x78, 0x00)
    }
}

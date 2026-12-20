package it.verogaming.stickerit

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.Locale
import java.util.UUID

/** WhatsApp's rules for packs (github.com/WhatsApp/stickers). */
object PackRules {
    const val MIN_STICKERS = 3
    const val MAX_STICKERS = 30
    const val MAX_TEXT = 128
    const val MAX_EMOJIS = 3
    const val MAX_STICKER_BYTES = 500L * 1024
    const val MAX_TRAY_BYTES = 50L * 1024
    const val MAX_SOUND_BYTES = 256L * 1024

    /** WhatsApp wants at least one emoji per sticker: this one stands in when there is none. */
    const val DEFAULT_EMOJI = "😀"

    private val identifierPattern = Regex("[A-Za-z0-9_\\-. ]{1,128}")

    fun validIdentifier(identifier: String) = identifierPattern.matches(identifier) && !identifier.startsWith(".")
}

/** A pack the page sent to add to WhatsApp; its files are uploads owned by this request. */
class PackRequest(
    val identifier: String,
    val name: String,
    val publisher: String,
    val version: String,
    val tray: File,
    val stickers: List<Item>,
) {
    class Item(val image: File, val sound: File?, val emojis: List<String>)

    fun discard() {
        tray.delete()
        for (sticker in stickers) {
            sticker.image.delete()
            sticker.sound?.delete()
        }
    }

    companion object {
        fun parse(args: JSONObject, uploads: Uploads): PackRequest {
            val taken = ArrayList<File>()
            fun take(token: String): File {
                val upload = uploads.take(token)
                if (upload == null) {
                    taken.forEach { it.delete() }
                    throw HostException("I file del pacchetto non sono arrivati all'app: riprova.")
                }
                taken += upload.file
                return upload.file
            }

            val tray = take(args.getString("tray"))
            val list = args.getJSONArray("stickers")
            val stickers = ArrayList<Item>()
            for (index in 0 until list.length()) {
                val sticker = list.getJSONObject(index)
                val image = take(sticker.getString("image"))
                val sound = if (sticker.isNull("sound")) null else take(sticker.getString("sound"))
                val emojiList = sticker.optJSONArray("emojis") ?: JSONArray()
                val emojis = (0 until emojiList.length()).map { emojiList.optString(it).trim() }.filter { it.isNotEmpty() }
                stickers += Item(image, sound, emojis)
            }
            return PackRequest(
                identifier = args.getString("identifier"),
                name = args.optString("name").trim(),
                publisher = args.optString("publisher").trim().ifEmpty { "StickerIt" },
                version = args.optString("version"),
                tray = tray,
                stickers = stickers,
            )
        }
    }
}

/** A pack as WhatsApp reads it through [StickerContentProvider]. */
data class StoredPack(
    val identifier: String,
    val name: String,
    val publisher: String,
    /** The page's version of the pack, to tell whether WhatsApp has the latest one. */
    val version: String,
    /** Grows at every change: WhatsApp reloads the pack when it changes. */
    val imageDataVersion: Int,
    val tray: String,
    val stickers: List<StoredSticker>,
)

data class StoredSticker(val image: String, val sound: String?, val emojis: List<String>)

/** Packs handed to WhatsApp, in files/packs/<identifier>/ with a pack.json. */
class StickerStore(context: Context) {

    private val root = File(context.filesDir, "packs")

    fun all(): List<StoredPack> =
        (root.listFiles() ?: emptyArray())
            .filter { it.isDirectory && !it.name.startsWith(".") }
            .mapNotNull { read(it) }
            .sortedBy { it.name.lowercase(Locale.ROOT) }

    fun load(identifier: String): StoredPack? {
        if (!PackRules.validIdentifier(identifier)) return null
        return read(File(root, identifier))
    }

    /** The file of [pack] called [name], only if the pack lists it. */
    fun file(pack: StoredPack, name: String): File? {
        val listed = name == pack.tray || pack.stickers.any { it.image == name || it.sound == name }
        if (!listed) return null
        return File(File(root, pack.identifier), name).takeIf { it.isFile }
    }

    @Synchronized
    fun save(request: PackRequest): StoredPack {
        try {
            validate(request)
            root.mkdirs()
            val previous = load(request.identifier)
            val staging = File(root, ".staging-${UUID.randomUUID()}")
            staging.mkdirs()
            try {
                request.tray.copyTo(File(staging, TRAY_FILE))
                val stickers = request.stickers.mapIndexed { index, sticker ->
                    val base = String.format(Locale.ROOT, "%02d", index + 1)
                    sticker.image.copyTo(File(staging, "$base.webp"))
                    val sound = sticker.sound?.let {
                        it.copyTo(File(staging, "$base.opus"))
                        "$base.opus"
                    }
                    val emojis = sticker.emojis.take(PackRules.MAX_EMOJIS).ifEmpty { listOf(PackRules.DEFAULT_EMOJI) }
                    StoredSticker("$base.webp", sound, emojis)
                }
                val pack = StoredPack(
                    identifier = request.identifier,
                    name = request.name,
                    publisher = request.publisher.take(PackRules.MAX_TEXT),
                    version = request.version,
                    imageDataVersion = (previous?.imageDataVersion ?: 0) + 1,
                    tray = TRAY_FILE,
                    stickers = stickers,
                )
                File(staging, PACK_FILE).writeText(toJson(pack).toString())
                val target = File(root, request.identifier)
                if (target.exists() && !target.deleteRecursively()) throw IOException("Cannot replace ${target.name}")
                if (!staging.renameTo(target)) throw IOException("Cannot move ${staging.name}")
                return pack
            } catch (error: Exception) {
                staging.deleteRecursively()
                throw error
            }
        } finally {
            request.discard()
        }
    }

    @Synchronized
    fun delete(identifier: String) {
        if (!PackRules.validIdentifier(identifier)) return
        File(root, identifier).deleteRecursively()
    }

    private fun validate(request: PackRequest) {
        if (!PackRules.validIdentifier(request.identifier)) throw HostException("Il pacchetto ha un identificativo non valido.")
        if (request.name.isEmpty() || request.name.length > PackRules.MAX_TEXT) {
            throw HostException("Il nome del pacchetto deve avere da 1 a ${PackRules.MAX_TEXT} caratteri.")
        }
        if (request.stickers.size !in PackRules.MIN_STICKERS..PackRules.MAX_STICKERS) {
            throw HostException("WhatsApp accetta pacchetti da ${PackRules.MIN_STICKERS} a ${PackRules.MAX_STICKERS} sticker.")
        }
        if (!hasSignature(request.tray, PNG) || request.tray.length() > PackRules.MAX_TRAY_BYTES) {
            throw HostException("L'icona del pacchetto non va bene per WhatsApp.")
        }
        for ((index, sticker) in request.stickers.withIndex()) {
            val position = index + 1
            if (!isWebP(sticker.image) || sticker.image.length() > PackRules.MAX_STICKER_BYTES) {
                throw HostException("Lo sticker n. $position non va bene per WhatsApp: rifallo dall'editor.")
            }
            val sound = sticker.sound
            if (sound != null && (!hasSignature(sound, OGG) || sound.length() > PackRules.MAX_SOUND_BYTES)) {
                throw HostException("Il suono dello sticker n. $position non va bene per WhatsApp: rifallo dall'editor.")
            }
        }
    }

    private fun read(folder: File): StoredPack? {
        val file = File(folder, PACK_FILE)
        if (!file.isFile) return null
        return try {
            val json = JSONObject(file.readText())
            val list = json.getJSONArray("stickers")
            val stickers = (0 until list.length()).map { index ->
                val item = list.getJSONObject(index)
                val emojis = item.getJSONArray("emojis")
                StoredSticker(
                    image = item.getString("image"),
                    sound = if (item.isNull("sound")) null else item.getString("sound"),
                    emojis = (0 until emojis.length()).map { emojis.getString(it) },
                )
            }
            StoredPack(
                identifier = json.getString("identifier"),
                name = json.getString("name"),
                publisher = json.getString("publisher"),
                version = json.optString("version"),
                imageDataVersion = json.getInt("imageDataVersion"),
                tray = json.getString("tray"),
                stickers = stickers,
            )
        } catch (error: Exception) {
            null
        }
    }

    private fun toJson(pack: StoredPack): JSONObject {
        val stickers = JSONArray()
        for (sticker in pack.stickers) {
            stickers.put(
                JSONObject()
                    .put("image", sticker.image)
                    .put("sound", sticker.sound ?: JSONObject.NULL)
                    .put("emojis", JSONArray(sticker.emojis)),
            )
        }
        return JSONObject()
            .put("identifier", pack.identifier)
            .put("name", pack.name)
            .put("publisher", pack.publisher)
            .put("version", pack.version)
            .put("imageDataVersion", pack.imageDataVersion)
            .put("tray", pack.tray)
            .put("stickers", stickers)
    }

    private fun isWebP(file: File): Boolean {
        val header = readHeader(file, 12) ?: return false
        return header.copyOfRange(0, 4).contentEquals(RIFF) && header.copyOfRange(8, 12).contentEquals(WEBP)
    }

    private fun hasSignature(file: File, signature: ByteArray): Boolean {
        val header = readHeader(file, signature.size) ?: return false
        return header.contentEquals(signature)
    }

    private fun readHeader(file: File, size: Int): ByteArray? = try {
        file.inputStream().use { input ->
            val bytes = ByteArray(size)
            var read = 0
            while (read < size) {
                val count = input.read(bytes, read, size - read)
                if (count < 0) break
                read += count
            }
            if (read == size) bytes else null
        }
    } catch (error: IOException) {
        null
    }

    companion object {
        private const val PACK_FILE = "pack.json"
        private const val TRAY_FILE = "tray.png"
        private val PNG = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
        private val OGG = "OggS".toByteArray(Charsets.US_ASCII)
        private val RIFF = "RIFF".toByteArray(Charsets.US_ASCII)
        private val WEBP = "WEBP".toByteArray(Charsets.US_ASCII)
    }
}

package it.verogaming.stickerit

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.UriMatcher
import android.content.res.AssetFileDescriptor
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor

/**
 * How WhatsApp reads the packs (github.com/WhatsApp/stickers, "ContentProvider"). The URIs, the
 * column names and their order are WhatsApp's: do not change them.
 */
class StickerContentProvider : ContentProvider() {

    private lateinit var store: StickerStore
    private lateinit var providerAuthority: String
    private val matcher = UriMatcher(UriMatcher.NO_MATCH)

    override fun onCreate(): Boolean {
        val context = context ?: return false
        providerAuthority = authority(context)
        store = StickerStore(context)
        matcher.addURI(providerAuthority, METADATA, CODE_ALL_PACKS)
        matcher.addURI(providerAuthority, "$METADATA/*", CODE_ONE_PACK)
        matcher.addURI(providerAuthority, "$STICKERS/*", CODE_STICKERS)
        matcher.addURI(providerAuthority, "$STICKERS_ASSET/*/*", CODE_ASSET)
        return true
    }

    override fun query(
        uri: Uri,
        projection: Array<out String>?,
        selection: String?,
        selectionArgs: Array<out String>?,
        sortOrder: String?,
    ): Cursor {
        val cursor = when (matcher.match(uri)) {
            CODE_ALL_PACKS -> packCursor(store.all())
            CODE_ONE_PACK -> packCursor(listOfNotNull(store.load(uri.lastPathSegment.orEmpty())))
            CODE_STICKERS -> stickerCursor(store.load(uri.lastPathSegment.orEmpty()))
            else -> throw IllegalArgumentException("Unknown URI: $uri")
        }
        context?.let { cursor.setNotificationUri(it.contentResolver, uri) }
        return cursor
    }

    override fun getType(uri: Uri): String = when (matcher.match(uri)) {
        CODE_ALL_PACKS -> "vnd.android.cursor.dir/vnd.$providerAuthority.$METADATA"
        CODE_ONE_PACK -> "vnd.android.cursor.item/vnd.$providerAuthority.$METADATA"
        CODE_STICKERS -> "vnd.android.cursor.dir/vnd.$providerAuthority.$STICKERS"
        CODE_ASSET -> assetType(uri.lastPathSegment.orEmpty())
        else -> throw IllegalArgumentException("Unknown URI: $uri")
    }

    override fun openAssetFile(uri: Uri, mode: String): AssetFileDescriptor? {
        if (matcher.match(uri) != CODE_ASSET || mode != "r") return null
        val segments = uri.pathSegments
        if (segments.size != 3) return null
        val pack = store.load(segments[1]) ?: return null
        val file = store.file(pack, segments[2]) ?: return null
        return AssetFileDescriptor(
            ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY),
            0,
            AssetFileDescriptor.UNKNOWN_LENGTH,
        )
    }

    private fun packCursor(packs: List<StoredPack>): MatrixCursor {
        val cursor = MatrixCursor(
            arrayOf(
                "sticker_pack_identifier",
                "sticker_pack_name",
                "sticker_pack_publisher",
                "sticker_pack_icon",
                "android_play_store_link",
                "ios_app_download_link",
                "sticker_pack_publisher_email",
                "sticker_pack_publisher_website",
                "sticker_pack_privacy_policy_website",
                "sticker_pack_license_agreement_website",
                "image_data_version",
                "whatsapp_will_not_cache_stickers",
                "animated_sticker_pack",
            ),
        )
        for (pack in packs) {
            cursor.addRow(
                arrayOf<Any?>(
                    pack.identifier,
                    pack.name,
                    pack.publisher,
                    pack.tray,
                    "",
                    "",
                    "",
                    "",
                    "",
                    "",
                    pack.imageDataVersion.toString(),
                    0,
                    1,
                ),
            )
        }
        return cursor
    }

    private fun stickerCursor(pack: StoredPack?): MatrixCursor {
        val cursor = MatrixCursor(
            arrayOf("sticker_file_name", "sticker_emoji", "sticker_accessibility_text", "sticker_sound_file_name"),
        )
        for (sticker in pack?.stickers.orEmpty()) {
            cursor.addRow(arrayOf<Any?>(sticker.image, sticker.emojis.joinToString(","), null, sticker.sound))
        }
        return cursor
    }

    private fun assetType(name: String): String = when {
        name.endsWith(".png") -> "image/png"
        name.endsWith(".webp") -> "image/webp"
        name.endsWith(".m4a") -> "audio/mp4"
        else -> "audio/ogg"
    }

    override fun insert(uri: Uri, values: ContentValues?): Uri? = throw UnsupportedOperationException("Not supported")

    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int =
        throw UnsupportedOperationException("Not supported")

    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int =
        throw UnsupportedOperationException("Not supported")

    companion object {
        private const val METADATA = "metadata"
        private const val STICKERS = "stickers"
        private const val STICKERS_ASSET = "stickers_asset"
        private const val CODE_ALL_PACKS = 1
        private const val CODE_ONE_PACK = 2
        private const val CODE_STICKERS = 3
        private const val CODE_ASSET = 4

        fun authority(context: Context) = "${context.packageName}.stickercontentprovider"

        /** Tells whoever reads the packs (WhatsApp) that they changed. */
        fun notifyChange(context: Context) {
            val uri = Uri.Builder().scheme("content").authority(authority(context)).appendPath(METADATA).build()
            context.contentResolver.notifyChange(uri, null)
        }
    }
}

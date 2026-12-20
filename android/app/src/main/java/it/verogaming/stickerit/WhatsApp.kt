package it.verogaming.stickerit

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri

/** Talking to WhatsApp and WhatsApp Business, as in WhatsApp's sample app (WhitelistCheck). */
object WhatsApp {
    const val CONSUMER = "com.whatsapp"
    const val BUSINESS = "com.whatsapp.w4b"

    class Status(
        val consumerInstalled: Boolean,
        val businessInstalled: Boolean,
        private val inConsumer: Boolean,
        private val inBusiness: Boolean,
    ) {
        val installed get() = consumerInstalled || businessInstalled
        val missingInConsumer get() = consumerInstalled && !inConsumer
        val missingInBusiness get() = businessInstalled && !inBusiness

        /** The pack is in every WhatsApp installed on the phone. */
        val added get() = installed && !missingInConsumer && !missingInBusiness
    }

    fun status(context: Context, identifier: String, authority: String): Status {
        val packageManager = context.packageManager
        val consumer = isInstalled(packageManager, CONSUMER)
        val business = isInstalled(packageManager, BUSINESS)
        return Status(
            consumerInstalled = consumer,
            businessInstalled = business,
            inConsumer = consumer && hasPack(context, CONSUMER, identifier, authority),
            inBusiness = business && hasPack(context, BUSINESS, identifier, authority),
        )
    }

    /** Opens WhatsApp's "Add sticker pack" screen. */
    fun addPackIntent(identifier: String, authority: String, name: String): Intent =
        Intent("com.whatsapp.intent.action.ENABLE_STICKER_PACK")
            .putExtra("sticker_pack_id", identifier)
            .putExtra("sticker_pack_authority", authority)
            .putExtra("sticker_pack_name", name)

    @Suppress("DEPRECATION")
    private fun isInstalled(packageManager: PackageManager, packageName: String): Boolean = try {
        packageManager.getApplicationInfo(packageName, 0).enabled
    } catch (error: PackageManager.NameNotFoundException) {
        false
    }

    @Suppress("DEPRECATION")
    private fun hasPack(context: Context, packageName: String, identifier: String, authority: String): Boolean {
        val providerAuthority = "$packageName.provider.sticker_whitelist_check"
        // Old WhatsApp versions do not have this provider.
        context.packageManager.resolveContentProvider(providerAuthority, PackageManager.GET_META_DATA) ?: return false
        val uri = Uri.Builder()
            .scheme("content")
            .authority(providerAuthority)
            .appendPath("is_whitelisted")
            .appendQueryParameter("authority", authority)
            .appendQueryParameter("identifier", identifier)
            .build()
        return try {
            context.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
                cursor.moveToFirst() && cursor.getInt(cursor.getColumnIndexOrThrow("result")) == 1
            } ?: false
        } catch (error: Exception) {
            false
        }
    }
}

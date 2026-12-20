package it.verogaming.stickerit

import android.content.Context
import android.graphics.Color

/** Colours of the page behind the status bar (top) and the navigation bar (bottom). */
data class ThemeColors(val dark: Boolean, val top: Int, val bottom: Int) {

    fun save(context: Context) {
        context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).edit()
            .putBoolean("dark", dark)
            .putInt("top", top)
            .putInt("bottom", bottom)
            .apply()
    }

    companion object {
        private const val PREFERENCES = "theme"

        private val LIGHT = ThemeColors(false, Color.rgb(0xF5, 0xF5, 0xF3), Color.WHITE)
        private val DARK = ThemeColors(true, Color.rgb(0x16, 0x16, 0x16), Color.rgb(0x1C, 0x1C, 0x1C))

        fun system(dark: Boolean): ThemeColors = if (dark) DARK else LIGHT

        /** The last theme the page asked for, so the bars are right before it loads. */
        fun load(context: Context): ThemeColors? {
            val preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
            if (!preferences.contains("top")) return null
            return ThemeColors(
                preferences.getBoolean("dark", false),
                preferences.getInt("top", LIGHT.top),
                preferences.getInt("bottom", LIGHT.bottom),
            )
        }

        /** From the page: CSS colours such as "#f5f5f3". */
        fun parse(dark: Boolean, top: String?, bottom: String?): ThemeColors {
            val fallback = system(dark)
            return ThemeColors(dark, parseColor(top) ?: fallback.top, parseColor(bottom) ?: fallback.bottom)
        }

        private fun parseColor(value: String?): Int? {
            val text = value?.trim().orEmpty()
            if (text.isEmpty()) return null
            return try {
                Color.parseColor(text)
            } catch (error: IllegalArgumentException) {
                null
            }
        }
    }
}

buildscript {
    repositories {
        google()
        mavenCentral()
    }
    dependencies {
        // AGP 9.5 brings Kotlin 2.2 for its built-in Kotlin support; the libraries (NewPipe
        // Extractor, kotlin-stdlib) are built with Kotlin 2.5, which an older compiler cannot read.
        classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:2.5.0")
    }
}

plugins {
    id("com.android.application") version "9.5.3" apply false
}

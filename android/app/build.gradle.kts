plugins {
    id("com.android.application")
}

// Release signing comes from the environment (GitHub Actions secrets); without it the
// release build is signed with the debug key, which is fine for local tests.
val keystorePath: String? = System.getenv("STICKERIT_KEYSTORE")

android {
    namespace = "it.verogaming.stickerit"
    compileSdk = 37

    defaultConfig {
        applicationId = "it.verogaming.stickerit"
        minSdk = 26
        targetSdk = 36
        versionCode = (System.getenv("STICKERIT_VERSION_CODE") ?: "1").toInt()
        versionName = System.getenv("STICKERIT_VERSION_NAME") ?: "1.0.0"
    }

    signingConfigs {
        create("release") {
            if (keystorePath != null) {
                storeFile = file(keystorePath)
                storePassword = System.getenv("STICKERIT_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("STICKERIT_KEY_ALIAS")
                keyPassword = System.getenv("STICKERIT_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName(if (keystorePath != null) "release" else "debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
        // NewPipe Extractor uses java.nio APIs that need desugaring below Android 13.
        isCoreLibraryDesugaringEnabled = true
    }

    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }

    packaging {
        resources {
            excludes += setOf(
                "META-INF/DEPENDENCIES",
                "META-INF/LICENSE",
                "META-INF/LICENSE.txt",
                "META-INF/LICENSE.md",
                "META-INF/NOTICE",
                "META-INF/NOTICE.txt",
                "META-INF/NOTICE.md",
                "META-INF/INDEX.LIST",
                "META-INF/versions/9/OSGI-INF/MANIFEST.MF",
            )
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.20.0")
    implementation("androidx.activity:activity-ktx:1.13.1")
    implementation("androidx.webkit:webkit:1.18.0")
    implementation("com.squareup.okhttp3:okhttp:5.5.1")
    implementation("com.github.teamnewpipe:NewPipeExtractor:v0.27.2")
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs_nio:2.1.5")
}

// The interface comes from the web app: `npm run build:android` in web/ puts it in assets/www.
val checkWebApp = tasks.register("checkWebApp") {
    val index = layout.projectDirectory.file("src/main/assets/www/index.html")
    doLast {
        if (!index.asFile.isFile) {
            throw GradleException("Manca l'interfaccia: esegui 'npm ci' e 'npm run build:android' nella cartella web.")
        }
    }
}

tasks.matching { it.name == "preBuild" }.configureEach { dependsOn(checkWebApp) }

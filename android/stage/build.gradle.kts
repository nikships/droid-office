plugins {
    alias(libs.plugins.kotlin.multiplatform)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.compose.compiler)
}

// Runs what moves the Thread (ThreadStage) in a real list, frame by frame and without a phone.
// Nothing ships from here: the phone's own sources are compiled again for this computer.
val os = System.getProperty("os.name").lowercase()
val arch = if (System.getProperty("os.arch") in setOf("aarch64", "arm64")) "arm64" else "x64"
val host = "${if ("mac" in os) "macos" else if ("win" in os) "windows" else "linux"}-$arch"

kotlin {
    jvmToolchain(21)
    jvm()
    sourceSets {
        commonMain {
            kotlin.srcDir("../core/src/commonMain/kotlin")
            dependencies {
                api(libs.kotlinx.coroutines.core)
                api(libs.kotlinx.serialization.json)
            }
        }
        jvmMain {
            kotlin.srcDir("../core/src/androidMain/kotlin")
            kotlin.source(objects.sourceDirectorySet("stage", "The Thread's motion").apply {
                srcDir("../app/src/main/java")
                include("**/ui/worker/ThreadStage.kt", "**/ui/worker/ThreadLines.kt", "**/ui/worker/LiveWords.kt")
            })
            dependencies {
                implementation(libs.mobile.ui)
                implementation(libs.mobile.foundation)
            }
        }
        jvmTest.dependencies {
            implementation(libs.kotlin.test)
            runtimeOnly("org.jetbrains.skiko:skiko-awt-runtime-$host")
        }
    }
}
tasks.withType<Test>().configureEach {
    systemProperty("java.awt.headless", "true")
    maxHeapSize = "512m"
}

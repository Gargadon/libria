import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("rust")
}

val packageManifest = groovy.json.JsonSlurper().parseText(providers.fileContents(rootProject.layout.projectDirectory.file("../../../package.json")).asText.get()) as Map<*, *>
val libriaVersion = packageManifest["version"] as String
// Increment bundle.android.versionCode for each Play release, independently of versionName.
val androidConfig = groovy.json.JsonSlurper().parseText(providers.fileContents(rootProject.layout.projectDirectory.file("../../tauri.android.conf.json")).asText.get()) as Map<*, *>
val androidBundle = (androidConfig["bundle"] as Map<*, *>)["android"] as Map<*, *>

val admobAppId = providers.gradleProperty("libriaAdmobAppId").orElse("").get()
val admobBannerId = providers.gradleProperty("libriaAdmobBannerId").orElse("").get()
require(admobAppId.isEmpty() == admobBannerId.isEmpty()) {
    "Configura libriaAdmobAppId y libriaAdmobBannerId juntos."
}
require(admobAppId.isEmpty() || (
    admobAppId.matches(Regex("ca-app-pub-[0-9]+~[0-9]+")) &&
    admobBannerId.matches(Regex("ca-app-pub-[0-9]+/[0-9]+"))
)) { "Identificadores AdMob inválidos." }
val testAppId = "ca-app-pub-3940256099942544~3347511713"
val testBannerId = "ca-app-pub-3940256099942544/9214589741"

val dictationAssets = layout.buildDirectory.dir("generated/dictationAssets")
val prepareDictationAssets = tasks.register<Sync>("prepareDictationAssets") {
    from(rootProject.file("../../src/speech/models.json"))
    into(dictationAssets.map { it.dir("dictation") })
}
tasks.named("preBuild") { dependsOn(prepareDictationAssets) }

android {
    sourceSets.getByName("main").assets.srcDir(dictationAssets.get().asFile)
    compileSdk = 37
    ndkVersion = "27.1.12297006"
    namespace = "com.bi.libria"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        manifestPlaceholders["admobAppId"] = admobAppId.ifEmpty { testAppId }
        buildConfigField("String", "ADMOB_BANNER_ID", "\"$admobBannerId\"")
        applicationId = "com.bi.libria"
        minSdk = 26
        targetSdk = 37
        versionCode = androidBundle["versionCode"] as Int
        versionName = libriaVersion
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            manifestPlaceholders["admobAppId"] = testAppId
            buildConfigField("String", "ADMOB_BANNER_ID", "\"$testBannerId\"")
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
        }
        getByName("release") {
            optimization {
               enable = true
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        buildConfig = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_17
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("com.alphacephei:vosk-android:0.3.75")
    implementation("com.google.android.gms:play-services-ads:25.5.0")
    implementation("com.google.android.ump:user-messaging-platform:4.0.0")
    implementation("com.google.android.gms:play-services-auth:21.1.1")
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))

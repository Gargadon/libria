package com.bi.libria

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.net.URL
import java.security.DigestInputStream
import java.security.MessageDigest
import java.util.zip.ZipInputStream
import javax.net.ssl.HttpsURLConnection

internal class DictationModels(private val context: Context) {
    private val catalog by lazy {
        context.assets.open("dictation/models.json").bufferedReader().use { JSONObject(it.readText()) }
    }

    fun supports(language: String) = catalog.has(language)

    fun prepare(language: String, cancelled: () -> Boolean, progress: (Int) -> Unit): File {
        val entry = catalog.getJSONObject(language)
        val name = entry.getString("name")
        val sha = entry.getString("sha256")
        val size = entry.getLong("size")
        val root = File(context.noBackupFilesDir, "vosk").apply { mkdirs() }
        val target = File(root, "$name-$sha")
        if (ready(target)) return target
        val stage = java.nio.file.Files.createTempDirectory(root.toPath(), ".download-").toFile()
        try {
            val archive = File(stage, "model.zip")
            download(name, size, sha, archive, cancelled, progress)
            val model = File(stage, name)
            unpack(archive, stage, model, cancelled)
            check(ready(model))
            check(!cancelled())
            if (target.exists()) check(target.deleteRecursively())
            check(model.renameTo(target))
            return target
        } finally {
            stage.deleteRecursively()
        }
    }

    private fun ready(dir: File): Boolean =
        (File(dir, "am/final.mdl").isFile || File(dir, "final.mdl").isFile) &&
            (File(dir, "conf/mfcc.conf").isFile || File(dir, "mfcc.conf").isFile)

    private fun download(name: String, size: Long, sha: String, archive: File,
                         cancelled: () -> Boolean, progress: (Int) -> Unit) {
        val connection = URL("https://alphacephei.com/vosk/models/$name.zip").openConnection() as HttpsURLConnection
        val digest = MessageDigest.getInstance("SHA-256")
        connection.connectTimeout = 15_000
        connection.readTimeout = 15_000
        connection.instanceFollowRedirects = false
        try {
            check(connection.responseCode == 200)
            DigestInputStream(connection.inputStream, digest).buffered().use { input ->
                archive.outputStream().buffered().use { output ->
                    val buffer = ByteArray(64 * 1024)
                    var read = 0L
                    var lastPercent = -1
                    while (true) {
                        check(!cancelled())
                        val count = input.read(buffer)
                        if (count < 0) break
                        read += count
                        check(read <= size)
                        output.write(buffer, 0, count)
                        val percent = (read * 100 / size).toInt()
                        if (percent != lastPercent) {
                            lastPercent = percent
                            progress(percent)
                        }
                    }
                    check(read == size)
                }
            }
            check(digest.digest().joinToString("") { "%02x".format(it.toInt() and 255) } == sha)
        } finally {
            connection.disconnect()
        }
    }

    private fun unpack(archive: File, stage: File, model: File, cancelled: () -> Boolean) {
        ZipInputStream(archive.inputStream().buffered()).use { input ->
            val buffer = ByteArray(64 * 1024)
            var total = 0L
            var entries = 0
            while (true) {
                check(!cancelled())
                val entry = input.nextEntry ?: break
                check(++entries <= 4096)
                val file = File(stage, entry.name).canonicalFile
                check(file.toPath().startsWith(model.canonicalFile.toPath()))
                if (entry.isDirectory) {
                    file.mkdirs()
                } else {
                    file.parentFile?.mkdirs()
                    file.outputStream().buffered().use { output ->
                        while (true) {
                            check(!cancelled())
                            val count = input.read(buffer)
                            if (count < 0) break
                            total += count
                            check(total <= 300L * 1024 * 1024)
                            output.write(buffer, 0, count)
                        }
                    }
                }
                input.closeEntry()
            }
        }
    }
}

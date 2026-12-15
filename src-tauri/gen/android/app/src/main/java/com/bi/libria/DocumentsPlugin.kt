package com.bi.libria

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.print.PrintAttributes
import android.print.PrintManager
import android.util.Base64
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.result.ActivityResult
import androidx.activity.result.IntentSenderRequest
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import java.util.concurrent.Executors

/** Storage Access Framework only. A recent entry is usable only while Android grants access. */
@TauriPlugin
class DocumentsPlugin(private val activity: Activity) : Plugin(activity) {
    private val resolver = activity.contentResolver
    private companion object {
        // Tauri can retain the plugin across Activity recreation. Serialize I/O for the process.
        val worker = Executors.newSingleThreadExecutor()
    }
    private val revisions = mutableMapOf<Uri, ByteArray>()
    private val maxBytes = 100 * 1024 * 1024
    private var printView: WebView? = null

    private val drivePreferences = activity.getSharedPreferences("libria_drive", Activity.MODE_PRIVATE)
    private val driveScope = "https://www.googleapis.com/auth/drive.file"

    @Command
    fun showWritingKeyboard(invoke: Invoke) {
        activity.runOnUiThread {
            val view = activity.currentFocus
            if (view is WebView) {
                androidx.core.view.WindowInsetsControllerCompat(activity.window, view)
                    .show(androidx.core.view.WindowInsetsCompat.Type.ime())
            }
            invoke.resolve(JSObject())
        }
    }

    @Command
    fun showWelcomeAds(invoke: Invoke) {
        val visible = invoke.getArgs().optBoolean("visible")
        activity.runOnUiThread {
            (activity as? MainActivity)?.setWelcomeAdsVisible(visible)
            invoke.resolve(JSObject())
        }
    }

    @Command
    fun authorizeDrive(invoke: Invoke) {
        val op = invoke.getArgs().getString("op")
        when (op) {
            "disconnect", "remember" -> {
                drivePreferences.edit().putBoolean("enabled", op == "remember").apply()
                invoke.resolve(JSObject())
                return
            }
            "restore" -> if (!drivePreferences.getBoolean("enabled", false)) {
                invoke.reject("Conecta Google Drive")
                return
            }
            "connect" -> Unit
            else -> {
                invoke.reject("Operación de Google Drive inválida")
                return
            }
        }
        activity.runOnUiThread {
            val client = Identity.getAuthorizationClient(activity)
            val request = AuthorizationRequest.builder().setRequestedScopes(listOf(Scope(driveScope))).build()
            client.authorize(request).addOnSuccessListener { result ->
                val pending = result.pendingIntent
                if (result.hasResolution() && pending != null) {
                    if (op == "connect") {
                        startIntentSenderForResult(invoke, IntentSenderRequest.Builder(pending).build(), "driveAuthorized")
                    } else {
                        invoke.reject("Vuelve a conectar Google Drive")
                    }
                } else {
                    resolveDrive(invoke, result)
                }
            }.addOnFailureListener {
                invoke.reject("Google Play Services no pudo autorizar Drive (código " +
                    ((it as? com.google.android.gms.common.api.ApiException)?.statusCode ?: "desconocido") + ")")
            }
        }
    }

    @ActivityCallback
    fun driveAuthorized(invoke: Invoke, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK) {
            invoke.reject("Autorización de Google Drive cancelada")
            return
        }
        try {
            resolveDrive(invoke, Identity.getAuthorizationClient(activity).getAuthorizationResultFromIntent(result.data))
        } catch (_: com.google.android.gms.common.api.ApiException) {
            invoke.reject("Google no confirmó la autorización de Drive")
        }
    }

    private fun resolveDrive(invoke: Invoke, result: AuthorizationResult) {
        val token = result.accessToken
        if (token.isNullOrEmpty()) {
            invoke.reject("Google no devolvió un token de acceso")
        } else {
            invoke.resolve(JSObject().apply { put("accessToken", token) })
        }
    }

    @Command
    fun document(invoke: Invoke) {
        val args = invoke.getArgs()
        val op = args.getString("op")
        val path = args.optString("path")
        if (op == "print") {
            activity.runOnUiThread { printDocument(invoke, args) }
            return
        }
        if (op !in listOf("open", "save", "export")) {
            invoke.reject("Operación desconocida")
            return
        }
        if (path.isNotEmpty()) {
            val uri = Uri.parse(path)
            if (op == "export" || !resolver.persistedUriPermissions.any { it.uri == uri && it.isReadPermission }) {
                invoke.reject("Vuelve a abrir el archivo para autorizar el acceso.")
                return
            }
            transfer(invoke, uri, false)
            return
        }
        val open = op == "open"
        val intent = Intent(if (open) Intent.ACTION_OPEN_DOCUMENT else Intent.ACTION_CREATE_DOCUMENT)
        intent.addCategory(Intent.CATEGORY_OPENABLE)
        intent.type = when (args.optString("name").substringAfterLast('.')) {
            "epub" -> "application/epub+zip"
            "docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            "odt" -> "application/vnd.oasis.opendocument.text"
            else -> if (open) "*/*" else "application/octet-stream"
        }
        if (open) {
            intent.putExtra(Intent.EXTRA_MIME_TYPES, arrayOf(
                "application/json", "application/octet-stream", "application/x-libria", "text/plain"
            ))
        } else {
            intent.putExtra(Intent.EXTRA_TITLE, args.getString("name").substringAfterLast('/'))
        }
        try {
            startActivityForResult(invoke, intent, "picked")
        } catch (e: Exception) {
            invoke.reject(e.message)
        }
    }

    @ActivityCallback
    fun picked(invoke: Invoke, result: ActivityResult) {
        val data = result.data
        val uri = data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) {
            invoke.resolve(JSObject().apply { put("cancelled", true) })
            return
        }
        if (uri.scheme != "content") {
            invoke.reject("El proveedor no entregó un documento válido.")
            return
        }
        val flags = data.flags and (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        transfer(invoke, uri, true, flags)
    }

    private fun read(uri: Uri): ByteArray {
        val bytes = ByteArrayOutputStream()
        requireNotNull(resolver.openInputStream(uri)).use { stream ->
            val buffer = ByteArray(65536)
            while (true) {
                val count = stream.read(buffer)
                if (count < 0) break
                require(bytes.size() + count <= maxBytes) { "El proyecto supera 100 MB." }
                bytes.write(buffer, 0, count)
            }
        }
        return bytes.toByteArray()
    }

    private fun requireProjectExtension(uri: Uri) {
        val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) cursor.getString(0) else null
        }
        require(name != null && (name.endsWith(".libria", ignoreCase = true) ||
            name.endsWith(".json", ignoreCase = true))) {
            "Solo se pueden abrir proyectos con extensión .libria o .json."
        }
    }

    private fun transfer(invoke: Invoke, uri: Uri, picked: Boolean, flags: Int = 0) {
        worker.execute {
            try {
                val args = invoke.getArgs()
                val op = args.getString("op")
                if (op == "open") requireProjectExtension(uri)
                if (picked && op != "export") {
                    try {
                        resolver.takePersistableUriPermission(uri, flags)
                    } catch (_: SecurityException) {
                        // Some providers only grant one-time access.
                    }
                }
                val result = JSObject()
                val digest = MessageDigest.getInstance("SHA-256")
                if (op == "open") {
                    val bytes = read(uri)
                    revisions[uri] = digest.digest(bytes)
                    result.put("text", bytes.decodeToString(throwOnInvalidSequence = true))
                } else {
                    val bytes = if (op == "export") Base64.decode(args.getString("data"), Base64.DEFAULT)
                        else args.getString("text").toByteArray()
                    require(bytes.size <= maxBytes) { "El archivo supera 100 MB." }
                    val old = if (picked) null else read(uri)
                    if (old != null) {
                        check(revisions[uri]?.contentEquals(digest.digest(old)) == true) {
                            "El archivo cambió fuera de Libria. Guarda una copia."
                        }
                    }
                    try {
                        write(uri, bytes)
                    } catch (e: Exception) {
                        if (old != null) runCatching { write(uri, old) }
                        throw e
                    }
                    if (op == "save") revisions[uri] = digest.digest(bytes)
                }
                val grant = resolver.persistedUriPermissions.find { it.uri == uri && it.isReadPermission }
                if (grant != null) {
                    result.put("path", uri.toString())
                    result.put("writable", grant.isWritePermission)
                }
                invoke.resolve(result)
            } catch (e: Exception) {
                invoke.reject(e.message ?: "Error de acceso al documento")
            }
        }
    }

    private fun write(uri: Uri, bytes: ByteArray) {
        requireNotNull(resolver.openOutputStream(uri, "wt")).use { it.write(bytes) }
    }

    private fun printDocument(invoke: Invoke, args: JSObject) {
        try {
            val name = args.getString("name")
            val view = WebView(activity)
            printView = view
            view.settings.apply {
                javaScriptEnabled = false
                allowFileAccess = false
                allowContentAccess = false
                blockNetworkLoads = true
            }
            view.webViewClient = object : WebViewClient() {
                override fun onPageFinished(webView: WebView, url: String) {
                    val service = activity.getSystemService(PrintManager::class.java)
                    service.print(name, webView.createPrintDocumentAdapter(name), PrintAttributes.Builder().build())
                    invoke.resolve(JSObject())
                }
            }
            view.loadDataWithBaseURL(null, args.getString("text"), "text/html", "UTF-8", null)
        } catch (e: Exception) {
            invoke.reject(e.message)
        }
    }

    override fun onDestroy(activity: androidx.appcompat.app.AppCompatActivity) {
        printView?.destroy()
        printView = null
    }
}

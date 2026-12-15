package com.bi.libria

import android.Manifest
import android.app.Activity
import androidx.appcompat.app.AppCompatActivity
import app.tauri.PermissionState
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject
import org.vosk.Model
import org.vosk.Recognizer
import org.vosk.android.RecognitionListener
import org.vosk.android.SpeechService
import java.util.Locale
import java.util.concurrent.Executors

@InvokeArg
class DictationStartArgs {
    lateinit var id: String
    lateinit var lang: String
    lateinit var events: Channel
}

@TauriPlugin(permissions = [Permission(alias = "microphone", strings = [Manifest.permission.RECORD_AUDIO])])
class DictationPlugin(private val activity: Activity) : Plugin(activity) {
    private class Session(val id: String, val language: String, val events: Channel) {
        @Volatile var cancelled = false
        var service: SpeechService? = null
        var recognizer: Recognizer? = null
        var model: Model? = null

        fun emit(type: String, text: String? = null, code: String? = null, progress: Int? = null) {
            events.send(JSObject().apply {
                put("type", type)
                text?.let { put("text", it) }
                code?.let { put("code", it) }
                progress?.let { put("progress", it) }
            })
        }
    }

    private companion object {
        val worker = Executors.newSingleThreadExecutor()
        const val SAMPLE_RATE = 16000f
    }

    private val models = DictationModels(activity.applicationContext)
    private var active: Session? = null

    @Command
    fun speechStart(invoke: Invoke) {
        val args = invoke.parseArgs(DictationStartArgs::class.java)
        activity.runOnUiThread {
            val language = args.lang.substringBefore('-').substringBefore('_').lowercase(Locale.ROOT)
            if (active != null) {
                invoke.reject("busy")
            } else if (!models.supports(language)) {
                invoke.reject("language")
            } else {
                val session = Session(args.id, language, args.events)
                active = session
                if (getPermissionState("microphone") == PermissionState.GRANTED) {
                    invoke.resolve(JSObject())
                    prepare(session)
                } else {
                    requestPermissionForAlias("microphone", invoke, "microphonePermission")
                }
            }
        }
    }

    @PermissionCallback
    fun microphonePermission(invoke: Invoke) {
        val id = invoke.getArgs().getString("id")
        val session = active?.takeIf { it.id == id }
        invoke.resolve(JSObject())
        if (session == null) return
        if (getPermissionState("microphone") == PermissionState.GRANTED) prepare(session)
        else finish(session, "permission")
    }

    private fun prepare(session: Session) {
        session.emit("loading")
        worker.execute {
            if (session.cancelled) return@execute
            var error = "download"
            try {
                val path = models.prepare(session.language, { session.cancelled }) { percent ->
                    if (!session.cancelled) session.emit("downloading", progress = percent)
                }
                if (session.cancelled) return@execute
                session.emit("loading")
                error = "model"
                val model = Model(path.absolutePath)
                activity.runOnUiThread {
                    if (active !== session) model.close()
                    else beginRecognition(session, model)
                }
            } catch (_: Exception) {
                activity.runOnUiThread { finish(session, error) }
            } catch (_: LinkageError) {
                activity.runOnUiThread { finish(session, "runtime") }
            }
        }
    }

    private fun beginRecognition(session: Session, model: Model) {
        session.model = model
        try {
            val recognizer = Recognizer(model, SAMPLE_RATE)
            session.recognizer = recognizer
            val service = SpeechService(recognizer, SAMPLE_RATE)
            session.service = service
            check(service.startListening(object : RecognitionListener {
                override fun onPartialResult(value: String?) = result("partial", "partial", value)
                override fun onResult(value: String?) = result("final", "text", value)
                override fun onFinalResult(value: String?) {
                    result("final", "text", value)
                    finish(session)
                }
                override fun onError(error: Exception?) = finish(session, "microphone")
                override fun onTimeout() = finish(session)
                private fun result(type: String, key: String, value: String?) {
                    if (active !== session) return
                    val text = runCatching { JSONObject(value.orEmpty()).optString(key) }.getOrDefault("")
                    session.emit(type, text)
                }
            }))
            session.emit("listening")
        } catch (_: Exception) {
            finish(session, "microphone")
        } catch (_: LinkageError) {
            finish(session, "runtime")
        }
    }

    @Command
    fun speechStop(invoke: Invoke) {
        val args = invoke.getArgs()
        activity.runOnUiThread {
            active?.takeIf { it.id == args.getString("id") }?.let { session ->
                if (args.optBoolean("abort") || session.service?.stop() != true) finish(session)
            }
            invoke.resolve(JSObject())
        }
    }

    private fun finish(session: Session, error: String? = null) {
        if (active !== session) return
        active = null
        session.cancelled = true
        session.service?.cancel()
        session.service?.shutdown()
        session.recognizer?.close()
        session.model?.close()
        if (error != null) session.emit("error", code = error)
        else session.emit("ended")
    }

    override fun onPause(activity: AppCompatActivity) {
        // The native microphone permission dialog can pause before recording starts.
        active?.takeIf { it.service != null }?.let { finish(it) }
    }

    override fun onStop(activity: AppCompatActivity) {
        active?.let { finish(it) }
    }

    override fun onDestroy(activity: AppCompatActivity) {
        active?.let { finish(it) }
    }
}

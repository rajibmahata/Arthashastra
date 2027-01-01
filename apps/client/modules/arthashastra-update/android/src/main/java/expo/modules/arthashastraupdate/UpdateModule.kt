package expo.modules.arthashastraupdate

import android.content.Context
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Tells the app about its own versions. It reads nothing else on the phone and sends nothing about the person. */
class UpdateModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("ArthashastraUpdate")

    Function("start") { siteUrl: String -> UpdateWorker.start(context, siteUrl) }

    Function("installed") {
      val info = Versions.installed(context)
      mapOf(
        "versionCode" to info.longVersionCodeCompat().toDouble(),
        "versionName" to (info.versionName ?: ""),
        "updated" to (info.lastUpdateTime > info.firstInstallTime),
      )
    }

    // Waits for the network, so not on the queue that all modules of the app share.
    AsyncFunction("available") Coroutine { siteUrl: String ->
      val found = withContext(Dispatchers.IO) { Versions.available(context, siteUrl) }
      found?.let {
        mapOf(
          "versionCode" to it.versionCode.toDouble(),
          "version" to it.note?.version,
          "note" to it.note?.text,
          "from" to if (it.fromPlay) "play" else "site",
        )
      }
    }
  }
}

package expo.modules.arthashastraupdate

import android.content.Context
import android.content.pm.PackageInfo
import android.os.Build
import com.google.android.gms.tasks.Tasks
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.install.model.UpdateAvailability
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit

data class Note(val version: String, val text: String)

data class Available(val versionCode: Long, val note: Note?, val fromPlay: Boolean)

@Suppress("DEPRECATION")
fun PackageInfo.longVersionCodeCompat(): Long =
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) longVersionCode else versionCode.toLong()

/** Which version is on the phone, which one it can get, and what is new in it. */
object Versions {
  private const val PLAY = "com.android.vending"
  private const val NOTES = "arthashastra-release-notes.json"
  private const val WAIT_SECONDS = 20L
  private const val TIMEOUT_MS = 10_000
  private const val MOST_CHARS = 64 * 1024
  private val BUILD = Regex("\\(build (\\d+)\\)")

  fun installed(context: Context): PackageInfo = context.packageManager.getPackageInfo(context.packageName, 0)

  /**
   * The newer version this phone can install now, or null, also when that cannot be known. Waits for the network.
   * Google Play answers for the account on this phone, so a version still in review is never announced.
   * An app from the file on our site cannot be updated by Google Play (another signing key), so it asks our site.
   */
  fun available(context: Context, siteUrl: String): Available? {
    val fromPlay = installer(context) == PLAY
    val newest = (if (fromPlay) onPlay(context) else onSite(siteUrl)) ?: return null
    if (newest <= installed(context).longVersionCodeCompat()) return null
    return Available(newest, read("$siteUrl/release-notes/$NOTES")?.let { note(it, newest) }, fromPlay)
  }

  /** What is new in the version on this phone. It comes with the app, so it needs no network. */
  fun ownNote(context: Context): Note? = runCatching {
    val json = context.assets.open(NOTES).bufferedReader().use { it.readText() }
    note(json, installed(context).longVersionCodeCompat())
  }.getOrNull()

  private fun onPlay(context: Context): Long? = runCatching {
    val info = Tasks.await(AppUpdateManagerFactory.create(context).appUpdateInfo, WAIT_SECONDS, TimeUnit.SECONDS)
    if (info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE) info.availableVersionCode().toLong() else null
  }.getOrNull()

  /** The line next to the file on our site, such as "1.5.0 (build 11)". */
  private fun onSite(siteUrl: String): Long? =
    read("$siteUrl/downloads/arthashastra.apk.version")?.let { BUILD.find(it)?.groupValues?.get(1)?.toLongOrNull() }

  private fun note(json: String, versionCode: Long): Note? = runCatching {
    val entry = JSONObject(json).getJSONObject(versionCode.toString())
    Note(entry.getString("version"), entry.getString("note"))
  }.getOrNull()

  /** A small public text file from our own site. Nothing about the person or the phone is sent with it. */
  private fun read(url: String): String? = runCatching {
    val connection = URL(url).openConnection() as HttpURLConnection
    try {
      connection.connectTimeout = TIMEOUT_MS
      connection.readTimeout = TIMEOUT_MS
      if (connection.responseCode != HttpURLConnection.HTTP_OK) return null
      val text = connection.inputStream.bufferedReader().use { reader ->
        val buffer = CharArray(MOST_CHARS)
        var size = 0
        while (size < MOST_CHARS) {
          val n = reader.read(buffer, size, MOST_CHARS - size)
          if (n < 0) break
          size += n
        }
        String(buffer, 0, size)
      }
      text
    } finally {
      connection.disconnect()
    }
  }.getOrNull()

  @Suppress("DEPRECATION")
  private fun installer(context: Context): String? = runCatching {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      context.packageManager.getInstallSourceInfo(context.packageName).installingPackageName
    } else {
      context.packageManager.getInstallerPackageName(context.packageName)
    }
  }.getOrNull()
}

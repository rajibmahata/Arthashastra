package expo.modules.arthashastraupdate

import android.content.Context
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/**
 * Looks for a new version twice a day and tells about each one once. It is a job of its own, not part of the alerts job:
 * that one needs the data key and is off unless the person turns it on, and expo-background-task has one pace for all
 * its tasks. This one never opens the database or starts the JavaScript side.
 */
class UpdateWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  override fun doWork(): Result {
    val prefs = prefs(applicationContext)
    val site = prefs.getString(KEY_SITE, null) ?: return Result.success()
    val update = Versions.available(applicationContext, site) ?: return Result.success()
    if (update.versionCode > prefs.getLong(KEY_TOLD, 0L) && UpdateNotices.ready(applicationContext, update, site)) {
      prefs.edit().putLong(KEY_TOLD, update.versionCode).apply()
    }
    return Result.success()
  }

  companion object {
    private const val NAME = "arthashastra-update-check"
    private const val KEY_SITE = "site"
    private const val KEY_TOLD = "told_version"
    private const val EVERY_HOURS = 12L

    private fun prefs(context: Context) = context.getSharedPreferences("arthashastra_update", Context.MODE_PRIVATE)

    fun start(context: Context, siteUrl: String) {
      prefs(context).edit().putString(KEY_SITE, siteUrl).apply()
      val request = PeriodicWorkRequestBuilder<UpdateWorker>(EVERY_HOURS, TimeUnit.HOURS)
        .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).setRequiresBatteryNotLow(true).build())
        .build()
      WorkManager.getInstance(context).enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.KEEP, request)
    }
  }
}

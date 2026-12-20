package expo.modules.arthashastrasms

import android.content.Context
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.ListenableWorker
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.WorkInfo
import androidx.work.WorkManager
import java.util.concurrent.TimeUnit

/**
 * Decides when a bank message should wake the app, and does it with almost no battery cost.
 *
 * - Nothing runs until a text arrives. The receiver is started by Android only for that.
 * - Only a bank sender counts (the same header list and pattern as the app filter, copied here by the app
 *   each time it opens). A personal number, a promotion or an unknown sender does nothing.
 * - It never reads the message text. The app reads and filters the inbox itself later.
 * - It does not start a second job. The app already has one repeating background job (expo-background-task,
 *   only when the owner turned on background checks). This brings the next run forward to a couple of
 *   minutes from now, and the job then carries on at its normal pace.
 * - Texts that arrive within the next couple of minutes join that same run.
 * - At most one such run every ten minutes, whatever arrives.
 * - The run waits for a network connection and for the battery not to be low. Android may delay it more
 *   in battery saver or Doze mode, which is fine.
 */
object SmsSyncScheduler {
  private const val PREFS = "arthashastra_sms"
  private const val KEY_HEADERS = "bank_headers"
  private const val KEY_LAST = "last_run_requested_ms"

  /** The unique name expo-background-task gives its repeating job. */
  private const val CHAIN = "EXPO_BACKGROUND_WORKER"
  private const val WORKER = "expo.modules.backgroundtask.BackgroundTaskWork"

  const val DELAY_MINUTES = 2L
  const val MIN_GAP_MS = 10L * 60L * 1000L

  /** Same pattern as SENDER in packages/core/src/agents/sms-filter.ts (a test keeps them equal). */
  val SENDER = Regex("^(?:[A-Z]{2}-)?([A-Z0-9]{6})(?:-[STG])?$")

  fun saveHeaders(context: Context, headers: List<String>) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
      .putStringSet(KEY_HEADERS, headers.map { it.uppercase() }.toSet())
      .apply()
  }

  /** False until the app has copied the list over, so an app that was never opened wakes for nothing. */
  fun isBankSender(context: Context, sender: String?): Boolean {
    val headers = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getStringSet(KEY_HEADERS, null) ?: return false
    return matchesHeader(sender, headers)
  }

  /** True if the sender is a bank header on the list (upper case codes). Shared with the inbox reader. */
  fun matchesHeader(sender: String?, headers: Set<String>): Boolean {
    val match = SENDER.matchEntire((sender ?: return false).uppercase()) ?: return false
    return match.groupValues[1] in headers
  }

  /** True if a run was brought forward. Runs on a background thread: it waits for WorkManager. */
  fun schedule(context: Context, nowMs: Long = System.currentTimeMillis()): Boolean {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    if (nowMs - prefs.getLong(KEY_LAST, 0L) < MIN_GAP_MS) return false

    val manager = WorkManager.getInstance(context)
    // Only when the repeating job is waiting. If it does not exist, the owner has not turned on background
    // checks, so there is nothing to wake. If it is running right now it reads the new text anyway.
    val waiting = manager.getWorkInfosForUniqueWork(CHAIN).get().firstOrNull { it.state == WorkInfo.State.ENQUEUED } ?: return false
    if (waiting.nextScheduleTimeMillis - nowMs <= TimeUnit.MINUTES.toMillis(DELAY_MINUTES)) return false

    val worker = Class.forName(WORKER).asSubclass(ListenableWorker::class.java)
    val request = OneTimeWorkRequest.Builder(worker)
      .setInputData(Data.Builder().putString("appScopeKey", context.packageName).build())
      .setInitialDelay(DELAY_MINUTES, TimeUnit.MINUTES)
      .setConstraints(
        Constraints.Builder()
          .setRequiredNetworkType(NetworkType.CONNECTED)
          .setRequiresBatteryNotLow(true)
          .build(),
      )
      .build()
    manager.enqueueUniqueWork(CHAIN, ExistingWorkPolicy.REPLACE, request).result.get()
    prefs.edit().putLong(KEY_LAST, nowMs).apply()
    return true
  }
}

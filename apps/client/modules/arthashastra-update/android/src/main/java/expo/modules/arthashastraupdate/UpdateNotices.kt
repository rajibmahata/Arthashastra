package expo.modules.arthashastraupdate

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/** The two phone notifications about versions. They hold no money details, so a locked phone may show them. */
object UpdateNotices {
  /** Its own channel, so a person can switch these off in the phone settings and keep the money alerts. */
  private const val CHANNEL = "app-updates"
  /** One id for both: "is updated" takes the place of "is ready". */
  private const val ID = 7301
  private const val TEAL = 0xFF003A3E.toInt()

  fun ready(context: Context, update: Available, siteUrl: String): Boolean {
    val open = if (update.fromPlay) {
      Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=${context.packageName}")).setPackage("com.android.vending")
    } else {
      Intent(Intent.ACTION_VIEW, Uri.parse("$siteUrl/android-install"))
    }
    val title = update.note?.let { "Arthashastra ${it.version} is ready" } ?: "A new version of Arthashastra is ready"
    return show(context, title, listOfNotNull(update.note?.text, "Tap to update.").joinToString("\n"), open)
  }

  fun updated(context: Context): Boolean {
    val open = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return false
    val note = Versions.ownNote(context)?.text ?: "You have the newest version."
    return show(context, "Arthashastra is updated to ${Versions.installed(context).versionName}", note, open)
  }

  /** False when the person does not allow notifications. */
  @SuppressLint("MissingPermission") // areNotificationsEnabled covers the permission of Android 13
  private fun show(context: Context, title: String, text: String, open: Intent): Boolean {
    val manager = NotificationManagerCompat.from(context)
    if (!manager.areNotificationsEnabled()) return false
    manager.createNotificationChannel(NotificationChannel(CHANNEL, "App updates", NotificationManager.IMPORTANCE_DEFAULT))
    val tap = PendingIntent.getActivity(
      context, ID, open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    manager.notify(
      ID,
      NotificationCompat.Builder(context, CHANNEL)
        .setSmallIcon(R.drawable.arthashastra_update)
        .setColor(TEAL)
        .setContentTitle(title)
        .setContentText(text)
        .setStyle(NotificationCompat.BigTextStyle().bigText(text))
        .setContentIntent(tap)
        .setAutoCancel(true)
        .build(),
    )
    return true
  }
}

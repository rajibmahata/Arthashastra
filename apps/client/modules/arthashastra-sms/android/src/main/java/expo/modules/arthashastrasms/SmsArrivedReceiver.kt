package expo.modules.arthashastrasms

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony

/**
 * Started by Android when a text arrives. It looks at the sender only, never the text, and does a few
 * milliseconds of work. See SmsSyncScheduler for what happens next and why it costs almost no battery.
 */
class SmsArrivedReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
    val sender = Telephony.Sms.Intents.getMessagesFromIntent(intent)?.firstOrNull()?.originatingAddress
    if (!SmsSyncScheduler.isBankSender(context, sender)) return
    val pending = goAsync()
    Thread {
      try {
        SmsSyncScheduler.schedule(context.applicationContext)
      } catch (_: Exception) {
        // The repeating job still reads the text at its next run.
      } finally {
        pending.finish()
      }
    }.start()
  }
}

package expo.modules.arthashastraupdate

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Google Play often updates apps by itself at night. This says that it happened and what is new. */
class UpdatedReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) UpdateNotices.updated(context)
  }
}

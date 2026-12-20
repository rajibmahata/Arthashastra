package expo.modules.arthashastrasms

import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import androidx.core.content.ContextCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Reads the SMS inbox, read only. Only messages from the bank senders the app passes in leave this module:
 * personal texts are skipped here, so their text never reaches the app at all. The app then drops one time
 * codes before anything is stored or sent (packages/core agents/sms-filter.ts). Nothing is written to SMS.
 */
class SmsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ArthashastraSms")

    Function("hasPermission") {
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      ContextCompat.checkSelfPermission(context, Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED
    }

    /** The bank sender codes the receiver may wake for. Copied from the app list each time the app opens. */
    Function("setBankHeaders") { headers: List<String> ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      SmsSyncScheduler.saveHeaders(context, headers)
    }

    /**
     * Bank messages received after sinceMs (epoch milliseconds), oldest first, at most limit of them.
     * bankHeaders: the 6 character bank sender codes. A message from any other sender is never returned.
     */
    AsyncFunction("readInbox") { sinceMs: Double, limit: Int, bankHeaders: List<String> ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      if (ContextCompat.checkSelfPermission(context, Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) {
        throw SmsPermissionException()
      }
      val headers = bankHeaders.map { it.uppercase() }.toSet()
      val out = ArrayList<Map<String, Any>>()
      val cursor = context.contentResolver.query(
        Uri.parse("content://sms/inbox"),
        arrayOf("address", "body", "date"),
        "date > ?",
        arrayOf(sinceMs.toLong().toString()),
        "date ASC",
      )
      cursor?.use {
        val address = it.getColumnIndexOrThrow("address")
        val body = it.getColumnIndexOrThrow("body")
        val date = it.getColumnIndexOrThrow("date")
        while (it.moveToNext() && out.size < limit) {
          val sender = it.getString(address) ?: ""
          if (!SmsSyncScheduler.matchesHeader(sender, headers)) continue
          out.add(
            mapOf(
              "sender" to sender,
              "body" to (it.getString(body) ?: ""),
              "receivedAtMs" to it.getLong(date).toDouble(),
            ),
          )
        }
      }
      out
    }
  }
}

class SmsPermissionException : expo.modules.kotlin.exception.CodedException("READ_SMS permission is not granted")

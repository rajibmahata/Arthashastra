package expo.modules.arthashastrasms

import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import androidx.core.content.ContextCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Reads the SMS inbox, read only. It hands the messages to the app, which keeps only bank senders and drops
 * one time codes before anything is stored or sent (packages/core agents/sms-filter.ts). Nothing is written to SMS.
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

    /** Messages received after sinceMs (epoch milliseconds), oldest first, at most limit of them. */
    AsyncFunction("readInbox") { sinceMs: Double, limit: Int ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      if (ContextCompat.checkSelfPermission(context, Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) {
        throw SmsPermissionException()
      }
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
          out.add(
            mapOf(
              "sender" to (it.getString(address) ?: ""),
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

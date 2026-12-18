package com.seizeguard.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class SeizeGuardActionReceiver : BroadcastReceiver() {
    companion object {
        const val ACTION_IM_OKAY = "com.seizeguard.app.ACTION_IM_OKAY"
    }

    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action == ACTION_IM_OKAY) {
            val cancelIntent = Intent(context, SeizeGuardService::class.java).apply {
                action = SeizeGuardService.ACTION_CANCEL_ALERT
            }
            context.startService(cancelIntent)
        }
    }
}

package com.claritypledge.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/**
 * P1738 Part B: two actions that need no screen.
 * - Decline from the ringing notification: stops the ring here, then posts the ring token's "decline" (no session).
 * - The deadline (an alarm set when the ring started): if no stop message came, the ring gives way to "Missed call".
 * Not exported: only this app's own pending intents reach it.
 */
public class CallActionReceiver extends BroadcastReceiver {
    static final String ACTION_DECLINE = "com.claritypledge.app.DECLINE";
    static final String ACTION_DEADLINE = "com.claritypledge.app.DEADLINE";

    @Override
    public void onReceive(Context context, Intent intent) {
        CallRing.Ring r = CallRing.Ring.from(intent);
        if (r == null) return;
        Context c = context.getApplicationContext();
        if (ACTION_DECLINE.equals(intent.getAction())) {
            // The process may be stopped once onReceive returns: keep it until the post is done.
            PendingResult pending = goAsync();
            decline(c, r, pending::finish);
            return;
        }
        if (ACTION_DEADLINE.equals(intent.getAction())) {
            if (CallRing.isStopped(c, r.callId)) return;
            Log.i(CallRing.TAG, "deadline: call=" + r.callId);
            CallRing.stopRinging(c, r.callId);
            if (r.forUser.equals(CallRing.account(c))) CallRing.postNotice(c, r.callId, Words.of(c, R.string.missed_from, Words.caller(c, r.caller)), r.conv);
        }
    }

    /** Shared with the call screen's Decline button. */
    static void decline(Context c, CallRing.Ring r, Runnable done) {
        Log.i(CallRing.TAG, "decline: call=" + r.callId);
        CallRing.markDeclinedHere(c, r.callId);
        CallRing.stopRinging(c, r.callId);
        new Thread(() -> {
            try {
                CallRing.postToken(c, r.callId, r.token, "decline");
            } finally {
                if (done != null) done.run();
            }
        }, "p1738-decline").start();
    }
}

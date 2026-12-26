package com.claritypledge.app;

import android.util.Log;
import androidx.annotation.NonNull;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

/**
 * P1738 Part B: the Firebase receiver. A data message runs this code even when the app is closed.
 *
 * "ring": the phone-side checks come before anything shows (Solution 5): "receive calls" is on, the ring is addressed
 * to the account signed in here now, it has not already stopped, and its deadline has not passed (the deadline is
 * measured from Firebase's own send time, so a late delivery rings only for what is left). With the app open on screen
 * the page's own card rings instead, so there is one ring and one Accept. Otherwise the ringtone and the full call
 * screen, and the phone reports `ringing` once with the ring token.
 *
 * "message" (P1930): the notification of a chat message (MessageNotice).
 *
 * "stop": the ring gives way to a visible notice: "Missed call from {name}", "Answered on another device", or nothing
 * after this phone's own Decline. Only for a call this phone rang itself.
 */
public class CallPushService extends FirebaseMessagingService {

    @Override
    public void onNewToken(@NonNull String token) {
        // The page registers the token at its next open (push-registration.ts asks the app for it every time).
        Log.i(CallRing.TAG, "new push token");
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> d = message.getData();
        String type = d.get("type");
        if ("ring".equals(type)) onRing(message, d);
        else if ("stop".equals(type)) onStop(d);
        else if ("message".equals(type)) onMessage(d);
    }

    private void onMessage(Map<String, String> d) {
        MessageNotice m = MessageNotice.from(d);
        if (m == null) { Log.i(CallRing.TAG, "message ignored: malformed"); return; }
        MessageNotice.post(this, m);
    }

    private void onRing(RemoteMessage message, Map<String, String> d) {
        long until = parse(d.get("until"));
        long serverNow = parse(d.get("now"));
        long left = until - serverNow;
        long now = System.currentTimeMillis();
        long sent = message.getSentTime() > 0 ? message.getSentTime() : now;
        // The earlier of: what was left when Firebase sent it, counted from then, and counted from now.
        long deadline = Math.min(sent + left, now + left);
        CallRing.Ring r = CallRing.Ring.valid(d.get("call"), d.get("conv"), d.get("for"), d.get("caller"), d.get("photo"),
            "1".equals(d.get("video")), deadline, d.get("token"));
        if (r == null || left <= 0) { Log.i(CallRing.TAG, "ring ignored: malformed"); return; }
        if (!CallRing.receiveCalls(this)) { Log.i(CallRing.TAG, "ring ignored: receive calls is off"); return; }
        // Notifications turned off in Android since the phone registered: nothing would show, so the caller is not
        // told it rings (review round 4); the next open unregisters the phone.
        if (!CallRing.canRing(this)) { Log.i(CallRing.TAG, "ring ignored: the phone cannot ring"); return; }
        if (!r.forUser.equals(CallRing.account(this))) { Log.i(CallRing.TAG, "ring ignored: another account"); return; }
        if (CallRing.isStopped(this, r.callId)) { Log.i(CallRing.TAG, "ring ignored: already stopped"); return; }
        if (deadline <= now + 1000) { Log.i(CallRing.TAG, "ring ignored: past its deadline"); return; }
        if (MainActivity.isOnScreen() && !CallRing.phoneLocked(this)) {
            Log.i(CallRing.TAG, "ring left to the page: the app is open");
            CallRing.deferRing(r);
            return;
        }
        CallRing.postRing(this, r);
        Log.i(CallRing.TAG, "ringing: call=" + r.callId + " notifications=" + CallRing.notificationsEnabled(this)
            + " fullScreen=" + CallRing.fullScreenAllowed(this) + " left=" + (deadline - now));
        // The caller's screen moves to "Ringing…". This runs on Firebase's worker thread, which may block briefly.
        CallRing.postToken(this, r.callId, r.token, "ringing");
    }

    private void onStop(Map<String, String> d) {
        String call = d.get("call");
        String conv = d.get("conv");
        if (call == null || !CallRing.UUID.matcher(call).matches() || conv == null || !CallRing.UUID.matcher(conv).matches()) return;
        boolean rang = CallRing.rangHere(this, call);
        boolean wasStopped = CallRing.isStopped(this, call);
        CallRing.stopRinging(this, call);
        // Notices only for a ring this phone showed, once, and only for the account signed in here now.
        // Not after this phone's own Accept or Decline: the stop is the server agreeing with what happened here.
        if (!rang || wasStopped || CallRing.answeredHere(this, call) || CallRing.declinedHere(this, call)
            || d.get("for") == null || !d.get("for").equals(CallRing.account(this))) return;
        String reason = d.get("reason");
        String caller = d.get("caller") == null || d.get("caller").trim().isEmpty() ? "Someone" : d.get("caller").trim();
        if (caller.length() > 60) caller = caller.substring(0, 60);
        if ("answered".equals(reason)) {
            CallRing.postNotice(this, call, getString(R.string.answered_elsewhere), conv);
        } else if ("missed".equals(reason)) {
            CallRing.postNotice(this, call, getString(R.string.missed_from, caller), conv);
        }
        // "declined": nothing (this phone's own Decline, or the person declined on another device).
        Log.i(CallRing.TAG, "stopped: call=" + call + " reason=" + reason);
    }

    private static long parse(String s) {
        try {
            return s == null ? 0 : Long.parseLong(s);
        } catch (NumberFormatException e) {
            return 0;
        }
    }
}

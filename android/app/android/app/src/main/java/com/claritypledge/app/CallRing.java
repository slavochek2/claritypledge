package com.claritypledge.app;

import android.app.AlarmManager;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.regex.Pattern;
import org.json.JSONObject;

/**
 * P1738 Part B: what the push receiver, the call screen and the plugin share. The phone keeps, in its own storage:
 * who is signed in now (set by the trusted page; a ring for anyone else shows nothing), whether "receive calls" is on,
 * the anon key the page uses (to post the ring token), and the calls that stopped or were declined here.
 */
final class CallRing {
    static final String TAG = "P1738";
    static final Pattern UUID = Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");
    static final Pattern RING_TOKEN = Pattern.compile("[A-Za-z0-9_-]{43}");
    static final String CHANNEL_RING = "calls_ring";
    static final String CHANNEL_NOTICE = "calls_notice";
    static final String CHANNEL_ONGOING = "calls_ongoing";
    static final String ACTION_STOPPED = "com.claritypledge.app.CALL_STOPPED";
    static final String EXTRA_CALL = "call";

    private static final String PREFS = "p1738_calls";
    private static final String P_ACCOUNT = "account";
    private static final String P_ANON = "anon";
    private static final String P_RECEIVE = "receive";
    private static final String P_STOPPED = "stopped";
    private static final String P_DECLINED = "declined";
    private static final String P_RANG = "rang";
    private static final String P_ANSWERED = "answered";
    private static final String P_PENDING = "pending_answer";
    private static final long PENDING_MS = 120_000;
    private static final int KEEP = 30;

    private CallRing() {}

    /** A ring left to the page because the app was on screen (review round 1, GLM): if the person then locks the
     *  phone or leaves the app before answering, the phone rings it natively for what is left. */
    private static volatile Ring deferred;

    static void deferRing(Ring r) { deferred = r; }

    static void clearDeferred() { deferred = null; }

    /** From MainActivity.onPause: ring the deferred call now, unless it stopped, was answered here or ran out. */
    static void ringDeferred(Context c) {
        Ring r = deferred;
        deferred = null;
        if (r == null || isStopped(c, r.callId) || answeredHere(c, r.callId) || !receiveCalls(c)
            || !r.forUser.equals(account(c)) || System.currentTimeMillis() + 1000 >= r.deadline) return;
        postRing(c, r);
        // The page may not have reported it yet: the caller's screen moves to "Ringing…" (review round 3).
        new Thread(() -> postToken(c, r.callId, r.token, "ringing"), "p1738-ringing").start();
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    // ── The account and settings, written only by the plugin (the trusted page) ──

    static void setAccount(Context c, String userId, String anonKey) {
        SharedPreferences.Editor e = prefs(c).edit();
        if (userId == null) e.remove(P_ACCOUNT); else e.putString(P_ACCOUNT, userId);
        if (anonKey != null) e.putString(P_ANON, anonKey);
        e.apply();
    }

    static String account(Context c) { return prefs(c).getString(P_ACCOUNT, null); }
    static String anonKey(Context c) { return prefs(c).getString(P_ANON, null); }
    static boolean receiveCalls(Context c) { return prefs(c).getBoolean(P_RECEIVE, false); }
    static void setReceiveCalls(Context c, boolean on) { prefs(c).edit().putBoolean(P_RECEIVE, on).apply(); }

    static boolean notificationsEnabled(Context c) {
        return NotificationManagerCompat.from(c).areNotificationsEnabled();
    }

    /** Android 14+ may withhold the full-screen alert from a Play install; below that it is granted with the manifest. */
    static boolean fullScreenAllowed(Context c) {
        if (Build.VERSION.SDK_INT < 34) return true;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        return nm != null && nm.canUseFullScreenIntent();
    }

    /** All three on: the phone can ring. The page shows "calls cannot ring" otherwise. */
    static boolean canRing(Context c) {
        return receiveCalls(c) && notificationsEnabled(c) && fullScreenAllowed(c);
    }

    // ── Small per-call memories (the last KEEP calls) ──

    private static synchronized void remember(Context c, String key, String callId) {
        Set<String> s = new HashSet<>(prefs(c).getStringSet(key, new HashSet<>()));
        s.removeIf(x -> x.endsWith(":" + callId)); // one entry per call
        // Entries are "<epoch ms>:<call id>"; the oldest drop out.
        s.add(System.currentTimeMillis() + ":" + callId);
        while (s.size() > KEEP) {
            String oldest = null;
            for (String x : s) if (oldest == null || stamp(x) < stamp(oldest)) oldest = x;
            s.remove(oldest);
        }
        prefs(c).edit().putStringSet(key, s).apply();
    }

    private static long stamp(String entry) {
        try {
            return Long.parseLong(entry.substring(0, entry.indexOf(':')));
        } catch (RuntimeException e) {
            return 0;
        }
    }

    private static boolean recalls(Context c, String key, String callId) {
        for (String x : prefs(c).getStringSet(key, new HashSet<>())) if (x.endsWith(":" + callId)) return true;
        return false;
    }

    static void markStopped(Context c, String callId) { remember(c, P_STOPPED, callId); }
    static boolean isStopped(Context c, String callId) { return recalls(c, P_STOPPED, callId); }
    static void markDeclinedHere(Context c, String callId) { remember(c, P_DECLINED, callId); }
    static boolean declinedHere(Context c, String callId) { return recalls(c, P_DECLINED, callId); }
    static void markRangHere(Context c, String callId) { remember(c, P_RANG, callId); }
    static boolean rangHere(Context c, String callId) { return recalls(c, P_RANG, callId); }
    static void markAnsweredHere(Context c, String callId) { remember(c, P_ANSWERED, callId); }
    static boolean answeredHere(Context c, String callId) { return recalls(c, P_ANSWERED, callId); }

    static boolean phoneLocked(Context c) {
        KeyguardManager km = c.getSystemService(KeyguardManager.class);
        return km != null && km.isKeyguardLocked();
    }

    // ── Notifications ──

    static void ensureChannels(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        NotificationChannel ring = new NotificationChannel(CHANNEL_RING, c.getString(R.string.channel_calls), NotificationManager.IMPORTANCE_HIGH);
        ring.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build());
        ring.enableVibration(true);
        ring.setVibrationPattern(new long[] {0, 800, 600, 800, 600});
        nm.createNotificationChannel(ring);
        nm.createNotificationChannel(new NotificationChannel(CHANNEL_NOTICE, c.getString(R.string.channel_missed), NotificationManager.IMPORTANCE_DEFAULT));
        nm.createNotificationChannel(new NotificationChannel(CHANNEL_ONGOING, c.getString(R.string.channel_ongoing), NotificationManager.IMPORTANCE_LOW));
    }

    /** One notification id per call: the ring and the notice that replaces it share it. */
    static int notificationId(String callId) {
        return 0x17380000 ^ callId.hashCode();
    }

    static PendingIntent screenIntent(Context c, Ring r, String action, int requestCode) {
        Intent i = new Intent(c, IncomingCallActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION);
        r.putInto(i);
        if (action != null) i.setAction(action);
        return PendingIntent.getActivity(c, requestCode ^ r.callId.hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void postRing(Context c, Ring r) {
        ensureChannels(c);
        PendingIntent screen = screenIntent(c, r, null, 1);
        PendingIntent answer = screenIntent(c, r, IncomingCallActivity.ACTION_ANSWER, 2);
        Intent declineI = new Intent(c, CallActionReceiver.class).setAction(CallActionReceiver.ACTION_DECLINE);
        r.putInto(declineI);
        PendingIntent decline = PendingIntent.getBroadcast(c, 3 ^ r.callId.hashCode(), declineI, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Person person = new Person.Builder().setName(r.caller).setImportant(true).build();
        long left = Math.max(1000, r.deadline - System.currentTimeMillis());
        Notification n = new NotificationCompat.Builder(c, CHANNEL_RING)
            .setSmallIcon(R.drawable.ic_call)
            .setContentTitle(r.caller)
            .setContentText(c.getString(r.video ? R.string.incoming_video : R.string.incoming_voice))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setTimeoutAfter(left)
            .setContentIntent(screen)
            .setFullScreenIntent(screen, true)
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(person, decline, answer))
            .build();
        // Ring until answered, declined, stopped or past the deadline, not once.
        n.flags |= Notification.FLAG_INSISTENT;
        c.getSystemService(NotificationManager.class).notify(notificationId(r.callId), n);
        markRangHere(c, r.callId);
        scheduleDeadline(c, r);
    }

    /** The backstop for a lost stop message: at the deadline the ring gives way to "Missed call". */
    private static void scheduleDeadline(Context c, Ring r) {
        Intent i = new Intent(c, CallActionReceiver.class).setAction(CallActionReceiver.ACTION_DEADLINE);
        r.putInto(i);
        PendingIntent p = PendingIntent.getBroadcast(c, 4 ^ r.callId.hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        AlarmManager am = c.getSystemService(AlarmManager.class);
        if (am != null) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, r.deadline, p);
    }

    /** The deadline alarm of a call that stopped or was answered here: it must not later post "Missed call". */
    private static void cancelDeadline(Context c, String callId) {
        Intent i = new Intent(c, CallActionReceiver.class).setAction(CallActionReceiver.ACTION_DEADLINE);
        PendingIntent p = PendingIntent.getBroadcast(c, 4 ^ callId.hashCode(), i, PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
        AlarmManager am = c.getSystemService(AlarmManager.class);
        if (p != null && am != null) am.cancel(p);
    }

    /**
     * The Accept the app has just handed to the page by `#answer=`. The page answers only if this confirms it, so a
     * link carrying the marker (sent in a chat, say) answers nothing (security review). Kept in prefs, not memory, so
     * the page of an app Android restarted in between can still confirm it; valid for the page's own marker wait.
     */
    private static final String P_PAGE_ANSWER = "page_answer";
    private static final long PAGE_ANSWER_MS = 30_000;
    private static volatile long answerHandedAt;

    /**
     * P1930: the page was handed an Accept moments ago. Until the call connects no service runs, so a page load asked for by
     * something else (a message notification tapped) would drop the call without a trace.
     */
    static boolean answerJustHanded() { return justHanded(answerHandedAt, System.currentTimeMillis()); }
    static boolean justHanded(long at, long now) { return at > 0 && now >= at && now - at < PAGE_ANSWER_MS; }

    static synchronized void offerPageAnswer(Context c, String callId) {
        answerHandedAt = System.currentTimeMillis();
        prefs(c).edit().putString(P_PAGE_ANSWER, System.currentTimeMillis() + ":" + callId).commit(); // on disk before the page loads
    }

    /** True once, for the call the app handed over in the last 30 seconds. */
    static synchronized boolean confirmPageAnswer(Context c, String callId) {
        String v = prefs(c).getString(P_PAGE_ANSWER, null);
        int i = v == null ? -1 : v.indexOf(':');
        if (i < 0 || callId == null || !v.substring(i + 1).equals(callId)) return false;
        prefs(c).edit().remove(P_PAGE_ANSWER).apply();
        try {
            long at = Long.parseLong(v.substring(0, i)), now = System.currentTimeMillis();
            return now >= at && now - at < PAGE_ANSWER_MS;
        } catch (NumberFormatException e) {
            return false;
        }
    }

    /**
     * MainActivity is exported, so any app could send it an Accept. It acts only on the Accept this app's own call
     * screen recorded here moments before, once (review round 1, Opus).
     */
    static synchronized boolean takePendingAnswer(Context c, String callId) {
        String v = prefs(c).getString(P_PENDING, null);
        if (v == null || callId == null) return false;
        int i = v.indexOf(':');
        if (i < 0 || !v.substring(i + 1).equals(callId)) return false;
        prefs(c).edit().remove(P_PENDING).apply(); // used once, and only by its own call
        try {
            long at = Long.parseLong(v.substring(0, i));
            long now = System.currentTimeMillis();
            return now >= at && now - at < PENDING_MS;
        } catch (NumberFormatException e) {
            return false;
        }
    }

    /** Accept on this phone: the ring ends here and no notice follows (the page now answers the call). */
    static void answeredHere(Context c, Ring r) {
        prefs(c).edit().putString(P_PENDING, System.currentTimeMillis() + ":" + r.callId).commit();
        markAnsweredHere(c, r.callId);
        stopRinging(c, r.callId);
    }

    /** Ends the ring here: the notification goes, the call screen closes, the call is remembered as stopped. */
    static void stopRinging(Context c, String callId) {
        Ring d = deferred;
        if (d != null && d.callId.equals(callId)) deferred = null;
        markStopped(c, callId);
        cancelDeadline(c, callId);
        c.getSystemService(NotificationManager.class).cancel(notificationId(callId));
        c.sendBroadcast(new Intent(ACTION_STOPPED).setPackage(c.getPackageName()).putExtra(EXTRA_CALL, callId));
    }

    /** The visible notice that replaces a ring: never a silent end. */
    static void postNotice(Context c, String callId, String title, String conv) {
        ensureChannels(c);
        Intent open = new Intent(c, MainActivity.class)
            .setAction(MainActivity.ACTION_OPEN_CHAT)
            .putExtra(MainActivity.EXTRA_CONV, conv)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent p = PendingIntent.getActivity(c, 5 ^ callId.hashCode(), open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new NotificationCompat.Builder(c, CHANNEL_NOTICE)
            .setSmallIcon(R.drawable.ic_call_missed)
            .setContentTitle(title)
            .setCategory(NotificationCompat.CATEGORY_MISSED_CALL)
            .setAutoCancel(true)
            .setContentIntent(p)
            .build();
        c.getSystemService(NotificationManager.class).notify(notificationId(callId), n);
    }

    // ── The ring token, posted to the database without a session (Solution 5) ──

    /** "ringing" or "decline". Blocking: call off the main thread. Returns the status, or null on any failure. */
    static String postToken(Context c, String callId, String token, String action) {
        String anon = anonKey(c);
        if (anon == null || !UUID.matcher(callId).matches() || !RING_TOKEN.matcher(token).matches()) return null;
        HttpURLConnection http = null;
        try {
            http = (HttpURLConnection) new URL(BuildConfig.API_ORIGIN + "/rest/v1/rpc/chat_call_ring_token_act").openConnection();
            http.setRequestMethod("POST");
            // Both within the ~10 s a broadcast receiver may run (the Decline holds goAsync for this post).
            http.setConnectTimeout(4000);
            http.setReadTimeout(4000);
            http.setDoOutput(true);
            http.setRequestProperty("Content-Type", "application/json");
            http.setRequestProperty("apikey", anon);
            http.setRequestProperty("Authorization", "Bearer " + anon);
            JSONObject body = new JSONObject().put("p_call", callId).put("p_token", token).put("p_action", action);
            try (OutputStream out = http.getOutputStream()) {
                out.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int code = http.getResponseCode();
            if (code / 100 != 2) {
                Log.i(TAG, "token " + action + ": http " + code);
                return null;
            }
            byte[] buf = http.getInputStream().readAllBytes();
            String status = new JSONObject(new String(buf, StandardCharsets.UTF_8)).optString("status", null);
            Log.i(TAG, "token " + action + ": " + status);
            return status;
        } catch (Exception e) {
            Log.i(TAG, "token " + action + ": " + e.getClass().getSimpleName());
            return null;
        } finally {
            if (http != null) http.disconnect();
        }
    }

    /** A ring, as received and checked. Passed between the receiver, the notification and the call screen. */
    static final class Ring {
        final String callId;
        final String conv;
        final String forUser;
        final String caller;
        final String photo;
        final boolean video;
        final long deadline;
        final String token;

        Ring(String callId, String conv, String forUser, String caller, String photo, boolean video, long deadline, String token) {
            this.callId = callId;
            this.conv = conv;
            this.forUser = forUser;
            this.caller = caller;
            this.photo = photo;
            this.video = video;
            this.deadline = deadline;
            this.token = token;
        }

        void putInto(Intent i) {
            i.putExtra("call", callId).putExtra("conv", conv).putExtra("for", forUser).putExtra("caller", caller)
                .putExtra("photo", photo).putExtra("video", video).putExtra("deadline", deadline).putExtra("token", token);
        }

        /** Null unless every field is well formed. */
        static Ring from(Intent i) {
            if (i == null) return null;
            return valid(i.getStringExtra("call"), i.getStringExtra("conv"), i.getStringExtra("for"), i.getStringExtra("caller"),
                i.getStringExtra("photo"), i.getBooleanExtra("video", false), i.getLongExtra("deadline", 0), i.getStringExtra("token"));
        }

        /**
         * The same sources the push function allows (handler.ts photoSourceAllowed): Google sign-in, our public media
         * bucket, and this app's own server's avatars bucket. The phone fetches the photo unasked, so nothing broader
         * (security review).
         */
        static boolean photoAllowed(String photo) {
            if (photo == null || photo.length() > 500) return false;
            try {
                // Normalised first: "/bucket/../other" must not pass as "/bucket/" (security review round 1).
                java.net.URI u = new java.net.URI(photo).normalize();
                String h = u.getHost(), path = u.getRawPath();
                if (path != null && (path.contains("/../") || path.contains("%2e") || path.contains("%2E"))) return false;
                if (!"https".equals(u.getScheme()) || u.getUserInfo() != null || u.getPort() != -1 || h == null || path == null) return false;
                if (h.equals("lh3.googleusercontent.com")) return true;
                if (h.equals("storage.googleapis.com")) return path.startsWith("/claritypledge-story-images/");
                java.net.URI own = new java.net.URI(BuildConfig.API_ORIGIN);
                return h.equals(own.getHost()) && own.getPort() == -1 && path.startsWith("/storage/v1/object/public/avatars/");
            } catch (java.net.URISyntaxException e) {
                return false;
            }
        }

        static Ring valid(String call, String conv, String forUser, String caller, String photo, boolean video, long deadline, String token) {
            if (call == null || !UUID.matcher(call).matches()) return null;
            if (conv == null || !UUID.matcher(conv).matches()) return null;
            if (forUser == null || !UUID.matcher(forUser).matches()) return null;
            if (token == null || !RING_TOKEN.matcher(token).matches()) return null;
            if (deadline <= 0) return null;
            String name = caller == null ? "" : caller.trim();
            if (name.isEmpty()) name = "Someone";
            if (name.length() > 60) name = name.substring(0, 60);
            String pic = photoAllowed(photo) ? photo : null;
            return new Ring(call, conv, forUser, name, pic, video, deadline, token);
        }
    }
}

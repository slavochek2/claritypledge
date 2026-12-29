package com.claritypledge.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.RingtoneManager;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;
import androidx.core.app.NotificationCompat;

/**
 * P1965: "Are you still there?" while the person is not looking at the call. The page asks for it (StoreShell.setStillThere)
 * and takes it away; it alerts again, on the same notification, when 30 seconds are left. It also goes without the page:
 * with the call or its page (CallView.forget, MainActivity.onDestroy), with the account, and at the end of the answer time.
 * The phone is kept awake until then, screen off: asleep, neither the second alert nor the page's countdown would run.
 *
 * It has its own tag, so it can never touch a call's or a message's notification.
 */
final class StillThereNotice {
    static final String CHANNEL = "still_there";
    private static final String TAG = "still-there";
    private static final int ID = 0x1965;
    static final int MAX_SECONDS = 600;
    static final int SECOND_ALERT_SECONDS = 30;

    /** Made on first use: the class is also read where there is no looper (plain JUnit). */
    private static Handler main;
    /** Counts every show and clear: a second alert scheduled before the latest one does nothing. */
    private static int generation;
    private static PowerManager.WakeLock awake;

    private StillThereNotice() {}

    static boolean validSeconds(Integer secondsLeft) {
        return secondsLeft != null && secondsLeft >= 1 && secondsLeft <= MAX_SECONDS;
    }

    /** How long until the second alert; -1 when the first one is already inside the last 30 seconds. */
    static long secondAlertDelayMs(int secondsLeft) {
        return secondsLeft > SECOND_ALERT_SECONDS ? (secondsLeft - SECOND_ALERT_SECONDS) * 1000L : -1;
    }

    /** During a call Android plays a short tone of its own in place of the channel's sound, and does not vibrate. */
    static boolean duringCall(int audioMode) {
        return audioMode == AudioManager.MODE_IN_CALL || audioMode == AudioManager.MODE_IN_COMMUNICATION;
    }

    static boolean sounds(boolean duringCall, int importance, boolean hasSound) {
        return !duringCall && importance >= NotificationManager.IMPORTANCE_DEFAULT && hasSound;
    }

    static void ensureChannel(Context c) {
        NotificationChannel ch = new NotificationChannel(CHANNEL, Words.of(c, R.string.channel_still_there), NotificationManager.IMPORTANCE_HIGH);
        ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION), new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build());
        c.getSystemService(NotificationManager.class).createNotificationChannel(ch);
    }

    /** What became of it: whether it was posted, and whether Android gives it the channel's sound. */
    static final class Result {
        final boolean shown;
        final boolean sound;

        Result(boolean shown, boolean sound) {
            this.shown = shown;
            this.sound = sound;
        }
    }

    /**
     * Shows or replaces the notification and its second alert. `secondsLeft` has passed validSeconds. `quiet`: the first alert was
     * heard already (the person looked at the question and left again), so only the second one sounds. When Android would not give
     * it the channel's sound, both are silent and the answer says so: the page then plays its own.
     */
    static synchronized Result show(Context context, int secondsLeft, boolean quiet) {
        Context c = context.getApplicationContext();
        clear(c);
        stayAwake(c, secondsLeft * 1000L);
        ensureChannel(c);
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        NotificationChannel ch = nm.getNotificationChannel(CHANNEL);
        if (!CallRing.notificationsEnabled(c) || ch == null || ch.getImportance() == NotificationManager.IMPORTANCE_NONE) {
            return new Result(false, false);
        }
        long left = secondsLeft * 1000L;
        boolean sound = sounds(duringCall(c.getSystemService(AudioManager.class).getMode()), ch.getImportance(), ch.getSound() != null);
        nm.notify(TAG, ID, build(c, left, quiet || !sound));
        Log.i(CallRing.TAG, "still there shown");
        long delay = secondAlertDelayMs(secondsLeft);
        if (delay >= 0) {
            int mine = generation;
            // This clock also counts any sleep, so an alert that comes late never outlives the question.
            long endsAt = SystemClock.elapsedRealtime() + left;
            main().postDelayed(() -> alertAgain(c, mine, endsAt, sound), delay);
        }
        return new Result(true, sound);
    }

    private static synchronized void alertAgain(Context c, int mine, long endsAt, boolean sound) {
        long left = endsAt - SystemClock.elapsedRealtime();
        if (mine != generation || left <= 0) return;
        c.getSystemService(NotificationManager.class).notify(TAG, ID, build(c, left, !sound));
    }

    private static synchronized Handler main() {
        if (main == null) main = new Handler(Looper.getMainLooper());
        return main;
    }

    /** Ends by itself after `ms`, whatever becomes of the page. */
    private static void stayAwake(Context c, long ms) {
        PowerManager pm = c.getSystemService(PowerManager.class);
        if (pm == null) return;
        awake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "claritypledge:still-there");
        awake.setReferenceCounted(false);
        awake.acquire(ms);
    }

    static synchronized void clear(Context c) {
        generation++;
        if (awake != null) awake.release(); // not counted: safe after it ended by itself
        awake = null;
        main().removeCallbacksAndMessages(null);
        c.getSystemService(NotificationManager.class).cancel(TAG, ID);
    }

    private static Notification build(Context c, long leftMs, boolean quiet) {
        // Only brings the app back. Not ACTION_OPEN_CHAT: without the call service that loads a page and drops the call.
        Intent open = new Intent(c, MainActivity.class)
            .setAction(Intent.ACTION_MAIN)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent back = PendingIntent.getActivity(c, ID, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_call)
            .setContentTitle(Words.of(c, R.string.still_there_title))
            .setContentText(Words.of(c, R.string.still_there_body))
            .setStyle(new NotificationCompat.BigTextStyle().bigText(Words.of(c, R.string.still_there_body)))
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            // It names nobody, so it may be read on a locked phone.
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(false)
            .setSilent(quiet)
            .setAutoCancel(true)
            .setTimeoutAfter(leftMs)
            .setContentIntent(back)
            .build();
    }
}

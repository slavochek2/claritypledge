package com.claritypledge.app.proof.twa;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

/**
 * P1738 Part 0 proof (criterion 5): receives a Firebase data message of type "ring" and rings the
 * phone natively with an incoming-call notification that opens a full-screen call screen. A data
 * message runs this code even when the app is closed; a console test message would not.
 * The same file, with its package line changed, is in the Capacitor shell.
 */
public class ProofPushService extends FirebaseMessagingService {
    static final String TAG = "P1738";
    static final int NOTIFICATION_ID = 1738;
    // How long a call rings; the call screen closes at the same moment (IncomingCallActivity).
    static final long CALL_TIMEOUT_MS = 45_000;
    private static final String CHANNEL = "p1738_calls";
    private static final String PREFS = "p1738";
    private static final String PREF_TOKEN = "fcm_token";

    @Override
    public void onNewToken(@NonNull String token) {
        saveToken(this, token);
        Log.i(TAG, "new push token");
    }

    static void saveToken(Context context, String token) {
        context.getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(PREF_TOKEN, token).apply();
    }

    static String savedToken(Context context) {
        return context.getSharedPreferences(PREFS, MODE_PRIVATE).getString(PREF_TOKEN, null);
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> data = message.getData();
        Log.i(TAG, "message received: type=" + data.get("type") + " priority=" + message.getPriority()
            + " originalPriority=" + message.getOriginalPriority());
        if (!"ring".equals(data.get("type"))) return;
        String caller = data.get("caller");
        if (caller == null || caller.trim().isEmpty()) caller = "Clarity Pledge call";
        if (caller.length() > 40) caller = caller.substring(0, 40);
        // The sender's id for this call, handed back to the page on Accept so the page can show which
        // ring it was opened from. Anything not shaped like an id is dropped, not passed on.
        String callId = data.get("call");
        if (callId != null && !callId.matches("[A-Za-z0-9-]{8,64}")) callId = null;
        // The TEST user the ring is meant for; the page passes only if that user is signed in.
        String forUser = data.get("for");
        if (forUser != null && !forUser.matches("[0-9a-f-]{36}")) forUser = null;
        Log.i(TAG, "ring: call=" + callId + " for=" + forUser);
        ring(this, caller, callId, forUser);
    }

    static void ring(Context context, String caller, String callId, String forUser) {
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "Calls", NotificationManager.IMPORTANCE_HIGH);
            channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build());
            nm.createNotificationChannel(channel);
        }
        // The settings the record must name: notifications allowed, full-screen allowed, channel level.
        String fullScreen = Build.VERSION.SDK_INT >= 34 ? String.valueOf(nm.canUseFullScreenIntent()) : "not asked below Android 14";
        String importance = Build.VERSION.SDK_INT >= 26 ? String.valueOf(nm.getNotificationChannel(CHANNEL).getImportance()) : "n/a";

        // One deadline per call, shared by the notification and the call screen.
        long deadline = System.currentTimeMillis() + CALL_TIMEOUT_MS;
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent screen = PendingIntent.getActivity(context, 0, callIntent(context, null, callId, forUser, deadline).putExtra(IncomingCallActivity.EXTRA_CALLER, caller), flags);
        PendingIntent answer = PendingIntent.getActivity(context, 1, callIntent(context, IncomingCallActivity.ACTION_ANSWER, callId, forUser, deadline), flags);
        PendingIntent decline = PendingIntent.getActivity(context, 2, callIntent(context, IncomingCallActivity.ACTION_DECLINE, callId, forUser, deadline), flags);
        Person person = new Person.Builder().setName(caller).setImportant(true).build();
        Notification notification = new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle(caller)
            .setContentText("Incoming call (P1738 proof)")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setOngoing(true)
            .setAutoCancel(false)
            .setTimeoutAfter(CALL_TIMEOUT_MS)
            .setContentIntent(screen)
            .setFullScreenIntent(screen, true)
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(person, decline, answer))
            .build();
        // Ring until answered, declined or timed out, not once.
        notification.flags |= Notification.FLAG_INSISTENT;
        nm.notify(NOTIFICATION_ID, notification);
        // Logged after posting, with the settings the record must name. These show the ring was
        // allowed to sound; whether it was heard is recorded separately by a person.
        Log.i(TAG, "ringing: posted; notificationsEnabled=" + nm.areNotificationsEnabled() + " fullScreenAllowed=" + fullScreen
            + " channelImportance=" + importance + " android=" + Build.VERSION.RELEASE);
    }

    private static Intent callIntent(Context context, String action, String callId, String forUser, long deadline) {
        Intent intent = new Intent(context, IncomingCallActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION)
            .putExtra(IncomingCallActivity.EXTRA_CALL, callId)
            .putExtra(IncomingCallActivity.EXTRA_FOR, forUser)
            .putExtra(IncomingCallActivity.EXTRA_DEADLINE, deadline);
        if (action != null) intent.setAction(action);
        return intent;
    }
}

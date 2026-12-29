package com.claritypledge.app;

import android.Manifest;
import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.net.Uri;
import android.os.Bundle;
import android.os.IBinder;
import android.telecom.PhoneAccount;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;

/**
 * P1738 Solution 6: while a Clarity call runs, a foreground call service with an ongoing-call notification keeps the
 * app's process, and so the page and its microphone, alive with the screen locked. Started by the page (through the
 * plugin) once the call connects, which is from the foreground after Accept: Android refuses a microphone service
 * started from the background. The native part never opens the microphone; the page does (one opening per tab).
 *
 * It also places the call in Android's self-managed calling framework (Telecom), so a phone call is handled the way
 * calls handle each other: answering it puts the Clarity call on hold, ending it resumes (CallConnection).
 */
public class OngoingCallService extends Service {
    private static final int NOTIFICATION_ID = 0x1738;
    private static final String EXTRA_CONV = "conv";
    private static volatile boolean running;
    /** The chat whose call the service is for: a late "ended" of the previous call does not stop the next one. */
    private static volatile String currentConv;

    static void start(Context c, String conv) {
        currentConv = conv;
        CallSound.callStarted(c); // P1942
        Intent i = new Intent(c, OngoingCallService.class).putExtra(EXTRA_CONV, conv);
        try {
            c.startForegroundService(i);
        } catch (RuntimeException e) {
            // Android 12+ refuses it from the background (the call connected while the app was put away): the call
            // goes on as a page, without the service (review round 1).
            Log.i(CallRing.TAG, "call service not started: " + e.getClass().getSimpleName());
        }
    }

    static void stop(Context c, String conv) {
        if (conv != null && currentConv != null && !conv.equals(currentConv)) return; // another call's late end
        currentConv = null;
        CallSound.callStopped();
        CallView.callStopped(); // P1910: no call, so nothing floats and the status bar is back
        CallConnection.endCurrent();
        c.stopService(new Intent(c, OngoingCallService.class));
    }

    static boolean isRunning() { return running; }

    static PhoneAccountHandle account(Context c) {
        return new PhoneAccountHandle(new ComponentName(c, CallConnectionService.class), "clarity");
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        CallRing.ensureChannels(this);
        String conv = intent == null ? null : intent.getStringExtra(EXTRA_CONV);
        Intent open = new Intent(this, MainActivity.class)
            .setAction(MainActivity.ACTION_OPEN_CHAT)
            .putExtra(MainActivity.EXTRA_CONV, conv)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent back = PendingIntent.getActivity(this, 0x1738, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new NotificationCompat.Builder(this, CallRing.CHANNEL_ONGOING)
            .setSmallIcon(R.drawable.ic_call)
            .setContentTitle(Words.of(this, R.string.ongoing_call))
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setContentIntent(back)
            .build();
        // The microphone type needs the microphone granted (Android 14 refuses it otherwise); a listen-only call keeps
        // the phone-call type alone, so startForeground still happens and the system never kills the app for it.
        boolean mic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        int types = ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL | (mic ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE : 0);
        try {
            ServiceCompat.startForeground(this, NOTIFICATION_ID, n, types);
        } catch (RuntimeException e) {
            // Started from the background, or the microphone was not granted: no service, the call goes on as a page.
            Log.i(CallRing.TAG, "call service refused: " + e.getClass().getSimpleName());
            stopSelf();
            return START_NOT_STICKY;
        }
        running = true;
        if (!CallSound.isSplit()) placeInTelecom(this); // P1942: a split call stays out of it
        Log.i(CallRing.TAG, "call service in foreground");
        return START_NOT_STICKY;
    }

    static void placeInTelecom(Context c) {
        if (CallConnection.current() != null) return;
        try {
            TelecomManager tm = c.getSystemService(TelecomManager.class);
            PhoneAccountHandle handle = account(c);
            tm.registerPhoneAccount(PhoneAccount.builder(handle, "ClarityPledge")
                .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
                .build());
            Bundle extras = new Bundle();
            extras.putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, handle);
            extras.putBoolean(TelecomManager.EXTRA_START_CALL_WITH_SPEAKERPHONE, false);
            // An outgoing self-managed call that becomes active at once: the call is already connected in the page.
            tm.placeCall(Uri.fromParts("clarity", "call", null), extras);
        } catch (SecurityException | IllegalArgumentException | UnsupportedOperationException e) {
            Log.i(CallRing.TAG, "telecom unavailable: " + e.getClass().getSimpleName());
        }
    }

    @Override
    public void onDestroy() {
        running = false;
        CallConnection.endCurrent();
        if (currentConv == null) CallView.callStopped(); // not when the next call has begun meanwhile
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}

package com.claritypledge.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.util.TypedValue;
import android.view.WindowManager;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * P1738 Part B: the full call screen over the lock screen (D6: the caller's name and photo, and that it is a Clarity
 * call). One screen per call: it closes when that call stops (any device, any reason) or at its deadline.
 * Accept asks Android to unlock, then opens the app in that chat, where the page runs P1711's own Accept (microphone
 * first, then accept). Decline posts the ring token, with no session. The page address is built here from the call's
 * chat id, never taken whole from the push message.
 * P1943: what it looks like is CallScreen's, the twin of the page's own call screen.
 */
public class IncomingCallActivity extends Activity {
    static final String ACTION_ANSWER = "com.claritypledge.app.ANSWER";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private CallRing.Ring ring;
    private boolean answering;
    private CallScreen screen;

    private final Runnable expire = () -> {
        if (answering || ring == null) return;
        Log.i(CallRing.TAG, "call screen: deadline");
        finish();
    };

    private final BroadcastReceiver stopped = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) {
            if (ring != null && ring.callId.equals(i.getStringExtra(CallRing.EXTRA_CALL)) && !answering) finish();
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setShowWhenLocked(true);
        setTurnScreenOn(true);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        drawBehindTheBars();
        ContextCompat.registerReceiver(this, stopped, new IntentFilter(CallRing.ACTION_STOPPED), ContextCompat.RECEIVER_NOT_EXPORTED);
        handle(getIntent());
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(expire);
        unregisterReceiver(stopped);
        super.onDestroy();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handle(intent);
    }

    private void handle(Intent intent) {
        CallRing.Ring r = CallRing.Ring.from(intent);
        if (r == null) { finish(); return; }
        // While one call is being answered, another ring does not take this screen over.
        if (answering && ring != null && !ring.callId.equals(r.callId)) return;
        if (CallRing.isStopped(this, r.callId) || System.currentTimeMillis() >= r.deadline
            || !r.forUser.equals(CallRing.account(this))) {
            finish();
            return;
        }
        boolean newCall = ring == null || !ring.callId.equals(r.callId);
        ring = r;
        handler.removeCallbacks(expire);
        handler.postDelayed(expire, Math.max(0, r.deadline - System.currentTimeMillis()));
        if (newCall) show(); // also behind the unlock question, when Accept was pressed on the notification
        if (ACTION_ANSWER.equals(intent.getAction())) answer();
    }

    private int dp(int v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics());
    }

    /** The screen's ground reaches every edge; the phone's bars are see-through over it, with white icons. */
    @SuppressWarnings("deprecation") // the bar colours: from Android 15 on the bars are always see-through
    private void drawBehindTheBars() {
        getWindow().getDecorView(); // makes the window read its theme now, which would otherwise undo what follows
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 29) getWindow().setNavigationBarContrastEnforced(false);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.setAppearanceLightStatusBars(false); // "light bars" have dark icons
        bars.setAppearanceLightNavigationBars(false);
    }

    private void show() {
        String caller = Words.caller(this, ring.caller);
        setTitle(Words.of(this, R.string.incoming_from, caller)); // what a screen reader says as the screen opens
        screen = new CallScreen(this, caller, ring.video, this::decline, this::answer);
        setContentView(screen);
        loadPhoto(ring.photo, ring.callId, screen);
    }

    private void decline() {
        // Through the receiver, which holds the process (goAsync) until the Decline reaches the server (review round 1).
        Intent d = new Intent(this, CallActionReceiver.class).setAction(CallActionReceiver.ACTION_DECLINE);
        ring.putInto(d);
        sendBroadcast(d);
        finish();
    }

    /** The caller's photo, https only, at most 2 MB, scaled down; nothing on any failure (the initials stay). */
    private void loadPhoto(String url, String forCall, CallScreen target) {
        if (url == null) return;
        new Thread(() -> {
            HttpURLConnection http = null;
            try {
                http = (HttpURLConnection) new URL(url).openConnection();
                http.setConnectTimeout(4000);
                http.setReadTimeout(4000);
                http.setInstanceFollowRedirects(false);
                if (http.getResponseCode() != 200 || http.getContentLengthLong() > 2_000_000) return;
                byte[] bytes;
                try (InputStream in = http.getInputStream()) {
                    bytes = in.readNBytes(2_000_001);
                }
                if (bytes.length > 2_000_000) return;
                // Sized from the image's own dimensions to about the 96 dp circle: a small file can hold a huge image.
                BitmapFactory.Options o = new BitmapFactory.Options();
                o.inJustDecodeBounds = true;
                BitmapFactory.decodeByteArray(bytes, 0, bytes.length, o);
                int side = dp(96), sample = 1;
                while (o.outWidth / (sample * 2) >= side && o.outHeight / (sample * 2) >= side) sample *= 2;
                o.inJustDecodeBounds = false;
                o.inSampleSize = sample;
                Bitmap bmp = o.outWidth > 0 && (long) o.outWidth * o.outHeight / ((long) sample * sample) <= 4_000_000
                    ? BitmapFactory.decodeByteArray(bytes, 0, bytes.length, o) : null;
                if (bmp != null) runOnUiThread(() -> {
                    // A later call may have taken this screen over meanwhile: its photo is not this one.
                    if (!isFinishing() && ring != null && forCall.equals(ring.callId)) target.setPhoto(bmp);
                });
            } catch (Exception ignored) {
                // the initials stay
            } finally {
                if (http != null) http.disconnect();
            }
        }, "p1738-photo").start();
    }

    private void answer() {
        if (answering || ring == null) return;
        if (System.currentTimeMillis() >= ring.deadline || CallRing.isStopped(this, ring.callId)) { finish(); return; }
        answering = true;
        if (screen != null) screen.stopRings();
        Log.i(CallRing.TAG, "accept: call=" + ring.callId);
        // The ringtone goes quiet during the unlock; the call is marked answered only once the unlock succeeds, so a
        // cancelled unlock rings again for what is left (review round 2).
        getSystemService(android.app.NotificationManager.class).cancel(CallRing.notificationId(ring.callId));
        KeyguardManager km = getSystemService(KeyguardManager.class);
        if (km != null && km.isKeyguardLocked()) {
            km.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
                @Override public void onDismissSucceeded() { openChat(); }
                @Override public void onDismissCancelled() { unlockFailed("cancelled"); }
                @Override public void onDismissError() { unlockFailed("failed"); }
            });
        } else {
            openChat();
        }
    }

    private void unlockFailed(String why) {
        answering = false;
        Log.i(CallRing.TAG, "accept: unlock " + why);
        if (ring != null && CallRing.receiveCalls(this) && ring.forUser.equals(CallRing.account(this))
            && !CallRing.isStopped(this, ring.callId)
            && System.currentTimeMillis() + 1000 < ring.deadline) {
            CallRing.postRing(getApplicationContext(), ring);
        }
        finish();
    }

    private void openChat() {
        // The ring and the deadline stop here, and the server's stop that follows shows no notice on this phone.
        CallRing.answeredHere(getApplicationContext(), ring);
        // The unlock can outlast the ring: the page's own Accept then sees the call is over and says so.
        startActivity(new Intent(this, MainActivity.class)
            .setAction(MainActivity.ACTION_ANSWER)
            .putExtra(MainActivity.EXTRA_CONV, ring.conv)
            .putExtra(MainActivity.EXTRA_CALL, ring.callId)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP));
        finish();
    }
}

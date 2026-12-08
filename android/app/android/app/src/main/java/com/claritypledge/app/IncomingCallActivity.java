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
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.core.content.ContextCompat;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * P1738 Part B: the full call screen over the lock screen (D6: the caller's name and photo, and that it is a Clarity
 * call). One screen per call: it closes when that call stops (any device, any reason) or at its deadline.
 * Accept asks Android to unlock, then opens the app in that chat, where the page runs P1711's own Accept (microphone
 * first, then accept). Decline posts the ring token, with no session. The page address is built here from the call's
 * chat id, never taken whole from the push message.
 */
public class IncomingCallActivity extends Activity {
    static final String ACTION_ANSWER = "com.claritypledge.app.ANSWER";
    private static final int BLUE = Color.rgb(0x25, 0x63, 0xeb);   // the site's one interactive blue (design system)
    private static final int RED = Color.rgb(0xdc, 0x26, 0x26);    // destructive red
    private final Handler handler = new Handler(Looper.getMainLooper());
    private CallRing.Ring ring;
    private boolean answering;
    private ImageView photo;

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
        if (ACTION_ANSWER.equals(intent.getAction())) {
            answer();
        } else if (newCall) {
            show();
        }
    }

    private int dp(int v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics());
    }

    private void show() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        root.setBackgroundColor(Color.rgb(17, 24, 39));
        root.setPadding(dp(24), dp(72), dp(24), dp(48));

        root.addView(text("Clarity Pledge", 14, Color.rgb(156, 163, 175)));

        photo = new ImageView(this);
        GradientDrawable circle = new GradientDrawable();
        circle.setShape(GradientDrawable.OVAL);
        circle.setColor(Color.rgb(55, 65, 81));
        photo.setBackground(circle);
        photo.setClipToOutline(true);
        photo.setScaleType(ImageView.ScaleType.CENTER_CROP);
        LinearLayout.LayoutParams plp = new LinearLayout.LayoutParams(dp(120), dp(120));
        plp.setMargins(0, dp(40), 0, dp(24));
        root.addView(photo, plp);
        loadPhoto(ring.photo, ring.callId, photo);

        TextView name = text(ring.caller, 30, Color.WHITE);
        name.setContentDescription("Incoming call from " + ring.caller);
        root.addView(name);
        root.addView(text(getString(ring.video ? R.string.incoming_video : R.string.incoming_voice), 17, Color.rgb(209, 213, 219)));

        View spacer = new View(this);
        root.addView(spacer, new LinearLayout.LayoutParams(1, 0, 1f));

        root.addView(button(getString(R.string.accept), BLUE, v -> answer()));
        root.addView(button(getString(R.string.decline), RED, v -> {
            // Through the receiver, which holds the process (goAsync) until the Decline reaches the server (review round 1).
            Intent d = new Intent(this, CallActionReceiver.class).setAction(CallActionReceiver.ACTION_DECLINE);
            ring.putInto(d);
            sendBroadcast(d);
            finish();
        }));
        setContentView(root);
    }

    private TextView text(String s, int sp, int color) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextColor(color);
        t.setTextSize(sp);
        t.setGravity(Gravity.CENTER);
        t.setMaxLines(2);
        return t;
    }

    private Button button(String label, int color, View.OnClickListener onClick) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextColor(Color.WHITE);
        b.setTextSize(20);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(color);
        bg.setCornerRadius(dp(14));
        b.setBackground(bg);
        b.setMinHeight(dp(64));
        b.setOnClickListener(onClick);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.setMargins(0, dp(12), 0, 0);
        b.setLayoutParams(lp);
        return b;
    }

    /** The caller's photo, https only, at most 2 MB, scaled down; nothing on any failure (the grey circle stays). */
    private void loadPhoto(String url, String forCall, ImageView target) {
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
                // Sized from the image's own dimensions to about the 120 dp circle: a small file can hold a huge image.
                BitmapFactory.Options o = new BitmapFactory.Options();
                o.inJustDecodeBounds = true;
                BitmapFactory.decodeByteArray(bytes, 0, bytes.length, o);
                int side = dp(120), sample = 1;
                while (o.outWidth / (sample * 2) >= side && o.outHeight / (sample * 2) >= side) sample *= 2;
                o.inJustDecodeBounds = false;
                o.inSampleSize = sample;
                Bitmap bmp = o.outWidth > 0 && (long) o.outWidth * o.outHeight / ((long) sample * sample) <= 4_000_000
                    ? BitmapFactory.decodeByteArray(bytes, 0, bytes.length, o) : null;
                if (bmp != null) runOnUiThread(() -> {
                    // A later call may have taken this screen over meanwhile: its photo is not this one.
                    if (!isFinishing() && ring != null && forCall.equals(ring.callId)) target.setImageBitmap(bmp);
                });
            } catch (Exception ignored) {
                // the grey circle stays
            } finally {
                if (http != null) http.disconnect();
            }
        }, "p1738-photo").start();
    }

    private void answer() {
        if (answering || ring == null) return;
        if (System.currentTimeMillis() >= ring.deadline || CallRing.isStopped(this, ring.callId)) { finish(); return; }
        answering = true;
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

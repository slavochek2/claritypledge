package com.claritypledge.app.proof.twa;

import android.app.Activity;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * P1738 Part 0 proof (criterion 5): the full-screen incoming-call screen. It shows over the lock
 * screen; Accept asks Android to unlock, then opens this app at the proof page; Decline stops the
 * ring. The address opened is fixed here, never taken from the push message.
 * The same file, with its package line changed, is in the Capacitor shell.
 */
public class IncomingCallActivity extends Activity {
    static final String ACTION_ANSWER = "com.claritypledge.app.proof.ANSWER";
    static final String ACTION_DECLINE = "com.claritypledge.app.proof.DECLINE";
    static final String EXTRA_CALLER = "caller";
    static final String EXTRA_CALL = "call";
    static final String EXTRA_FOR = "for";
    static final String EXTRA_DEADLINE = "deadline";
    private static final String ANSWER_URL = "https://app-test.claritypledge.com/proof-push.html?answered=1";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private String callId;
    private String forUser;
    private long deadline;
    private boolean answering;
    // The ring stops at the call's deadline (the notification's timeout), so the screen does too:
    // an Accept after that would open the app for a call that is over.
    private final Runnable expire = () -> {
        if (answering) return;
        Log.i(ProofPushService.TAG, "call screen expired");
        finish();
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        handle(getIntent());
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(expire);
        super.onDestroy();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handle(intent);
    }

    private void handle(Intent intent) {
        // While a call is being answered, a new ring must not replace its id, user or deadline.
        if (answering) { Log.i(ProofPushService.TAG, "ring ignored: a call is being answered"); return; }
        String action = intent == null ? null : intent.getAction();
        String id = intent == null ? null : intent.getStringExtra(EXTRA_CALL);
        if (id != null && id.matches("[A-Za-z0-9-]{8,64}")) callId = id;
        String user = intent == null ? null : intent.getStringExtra(EXTRA_FOR);
        if (user != null && user.matches("[0-9a-f-]{36}")) forUser = user;
        long until = intent == null ? 0 : intent.getLongExtra(EXTRA_DEADLINE, 0);
        if (until > 0) {
            deadline = until;
            handler.removeCallbacks(expire);
            handler.postDelayed(expire, Math.max(0, deadline - System.currentTimeMillis()));
        }
        if (ACTION_ANSWER.equals(action)) {
            answer();
        } else if (ACTION_DECLINE.equals(action)) {
            Log.i(ProofPushService.TAG, "decline pressed");
            stopRinging();
            finish();
        } else {
            String caller = intent == null ? null : intent.getStringExtra(EXTRA_CALLER);
            Log.i(ProofPushService.TAG, "call screen shown");
            showScreen(caller == null ? "Clarity Pledge call" : caller);
        }
    }

    private void showScreen(String caller) {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setBackgroundColor(Color.rgb(17, 24, 39));
        root.setPadding(48, 48, 48, 48);

        TextView name = new TextView(this);
        name.setText(caller);
        name.setTextColor(Color.WHITE);
        name.setTextSize(30);
        name.setGravity(Gravity.CENTER);
        root.addView(name);

        TextView sub = new TextView(this);
        sub.setText("Incoming call (P1738 proof)");
        sub.setTextColor(Color.LTGRAY);
        sub.setTextSize(16);
        sub.setGravity(Gravity.CENTER);
        sub.setPadding(0, 16, 0, 96);
        root.addView(sub);

        root.addView(button("Accept", Color.rgb(22, 163, 74), v -> answer()));
        root.addView(button("Decline", Color.rgb(220, 38, 38), v -> {
            Log.i(ProofPushService.TAG, "decline pressed");
            stopRinging();
            finish();
        }));
        setContentView(root);
    }

    private Button button(String label, int color, android.view.View.OnClickListener onClick) {
        Button b = new Button(this);
        b.setText(label);
        b.setTextColor(Color.WHITE);
        b.setTextSize(20);
        b.setBackgroundColor(color);
        b.setMinHeight(160);
        b.setOnClickListener(onClick);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.setMargins(0, 24, 0, 0);
        b.setLayoutParams(lp);
        return b;
    }

    private void answer() {
        if (answering) return; // a second tap while the unlock is pending opens nothing more
        Log.i(ProofPushService.TAG, "accept pressed: call=" + callId);
        if (deadline == 0 || System.currentTimeMillis() > deadline) {
            Log.i(ProofPushService.TAG, "accept refused: the call is over");
            stopRinging();
            finish();
            return;
        }
        answering = true;
        stopRinging();
        KeyguardManager km = getSystemService(KeyguardManager.class);
        if (Build.VERSION.SDK_INT >= 26 && km != null && km.isKeyguardLocked()) {
            km.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
                @Override public void onDismissSucceeded() {
                    // The unlock can outlast the call: the deadline is checked again here.
                    if (System.currentTimeMillis() > deadline) {
                        Log.i(ProofPushService.TAG, "accept refused: the call ended during the unlock");
                        finish();
                        return;
                    }
                    openApp();
                }
                @Override public void onDismissCancelled() { Log.i(ProofPushService.TAG, "unlock cancelled"); finish(); }
                @Override public void onDismissError() { Log.i(ProofPushService.TAG, "unlock failed"); finish(); }
            });
        } else {
            openApp();
        }
    }

    private void openApp() {
        // Scoped to this app's own package: only its App Link activity can receive it.
        String url = ANSWER_URL + (callId == null ? "" : "&call=" + callId) + (forUser == null ? "" : "&for=" + forUser);
        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))
            .setPackage(getPackageName())
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        Log.i(ProofPushService.TAG, "opened app at the proof page");
        finish();
    }

    private void stopRinging() {
        getSystemService(NotificationManager.class).cancel(ProofPushService.NOTIFICATION_ID);
    }
}

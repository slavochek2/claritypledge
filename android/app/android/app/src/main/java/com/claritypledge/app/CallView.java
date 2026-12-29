package com.claritypledge.app;

import android.app.PictureInPictureParams;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;
import android.util.Rational;
import android.view.WindowManager;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

/**
 * P1910: what a call may do to the app's main screen, asked for by the page ahead of time (StoreShellPlugin, trusted page
 * only): shrink to Android's own floating window when the person leaves the app, and hide the phone's status bar while the
 * call's controls are hidden. Both are forgotten here, without the page, when the call service stops, a page loads or the
 * "can't reach Clarity" screen shows, so nothing but a running call is ever shrunk. Everything runs on the main thread.
 *
 * The page draws the small window itself (one picture); this class only opens and closes it. A page that never asks, as
 * every page before P1910, leaves the app as it was.
 */
final class CallView {
    private static volatile CallView live;

    private final MainActivity activity;
    private boolean mayFloat;
    private boolean wide;
    private boolean barHidden;
    /** How the window treated the camera hole before the bar was hidden; -1 while it is not hidden. */
    private int cutoutBefore = -1;
    /** The app itself opened another screen for an answer (the photo picker): that is not leaving. */
    private boolean asking;
    private final OnBackPressedCallback back = new OnBackPressedCallback(false) {
        @Override
        public void handleOnBackPressed() {
            onBack();
        }
    };

    CallView(MainActivity activity) {
        this.activity = activity;
        live = this;
        activity.getOnBackPressedDispatcher().addCallback(activity, back);
    }

    void destroyed() {
        if (live == this) live = null;
    }

    static CallView current() { return live; }

    /** Android 12 and newer open the window by themselves on the way out; older ones are left as they are. */
    static boolean versionFloats(int sdk) { return sdk >= Build.VERSION_CODES.S; }

    boolean canFloat() {
        return versionFloats(Build.VERSION.SDK_INT)
            && activity.getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
    }

    /** `wide`: the picture is a shared screen, not a person. */
    void setMayFloat(boolean on, boolean wide) {
        mayFloat = on;
        this.wide = wide;
        apply();
        if (!on) closeFloating();
    }

    void setStatusBarHidden(boolean hidden) {
        if (barHidden == hidden) return;
        barHidden = hidden;
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(activity.getWindow(), activity.getWindow().getDecorView());
        if (hidden) {
            useCameraStrip(true);
            bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            bars.hide(WindowInsetsCompat.Type.statusBars());
        } else {
            bars.show(WindowInsetsCompat.Type.statusBars());
            useCameraStrip(false);
        }
        back.setEnabled(barHidden || floatsOnBack());
        if (activity.getBridge() != null && activity.getBridge().getWebView() != null) ViewCompat.requestApplyInsets(activity.getBridge().getWebView());
    }

    /** Before Android 15 a window keeps clear of the camera hole by itself once the bar is hidden. */
    private void useCameraStrip(boolean use) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P || (!use && cutoutBefore < 0)) return;
        WindowManager.LayoutParams lp = activity.getWindow().getAttributes();
        int next = use ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES : cutoutBefore;
        cutoutBefore = use ? lp.layoutInDisplayCutoutMode : -1;
        lp.layoutInDisplayCutoutMode = next;
        activity.getWindow().setAttributes(lp);
    }

    /**
     * What the page keeps clear of. With the status bar hidden the call runs up to the top edge, beside the camera hole.
     * The top is dropped here and not read per bar: Capacitor's own listener folds the camera strip into every bar's size.
     */
    Insets keepClear(Insets bars) {
        return barHidden ? Insets.of(bars.left, 0, bars.right, bars.bottom) : bars;
    }

    /** The call is over or its page is gone, whatever the page last asked. */
    void forget() {
        setMayFloat(false, false);
        setStatusBarHidden(false);
        StillThereNotice.clear(activity); // P1965: nobody is left to ask
    }

    /** From the call service, which runs on the main thread too. */
    static void callStopped() {
        CallView v = live;
        if (v != null) v.forget();
    }

    void askingOutside() {
        asking = true;
        apply();
    }

    /** That screen could not be opened, so there is no coming back from it. */
    void notAskingAfterAll() {
        asking = false;
        apply();
    }

    void onResume() {
        if (asking) notAskingAfterAll();
    }

    private boolean floats() { return mayFloat && !asking && canFloat(); }

    private boolean floatsOnBack() { return mayFloat && canFloat(); }

    private void apply() {
        back.setEnabled(barHidden || floatsOnBack());
        if (!canFloat()) return;
        try {
            activity.setPictureInPictureParams(params());
        } catch (RuntimeException e) {
            // A phone that says it can and then refuses: leaving the app stays as it was.
            Log.i(CallRing.TAG, "floating window refused: " + e.getClass().getSimpleName());
        }
    }

    private PictureInPictureParams params() {
        PictureInPictureParams.Builder b = new PictureInPictureParams.Builder().setAspectRatio(wide ? new Rational(16, 9) : new Rational(9, 16));
        if (versionFloats(Build.VERSION.SDK_INT)) b.setAutoEnterEnabled(floats()).setSeamlessResizeEnabled(false);
        return b.build();
    }

    /** Back brings hidden controls back first; otherwise it leaves the app, and a call that may float does. */
    private void onBack() {
        if (barHidden) {
            setStatusBarHidden(false);
            StoreShellPlugin.emitCallBack();
            return;
        }
        try {
            if (floats() && activity.enterPictureInPictureMode(params())) return;
        } catch (RuntimeException e) {
            Log.i(CallRing.TAG, "floating window refused: " + e.getClass().getSimpleName());
        }
        activity.moveTaskToBack(true);
    }

    /** The call ended while floating: the window goes, the page stays alive in the background with its end message. */
    private void closeFloating() {
        if (versionFloats(Build.VERSION.SDK_INT) && activity.isInPictureInPictureMode()) activity.moveTaskToBack(true);
    }
}

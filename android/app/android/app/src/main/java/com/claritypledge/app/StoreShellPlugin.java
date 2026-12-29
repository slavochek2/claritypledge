package com.claritypledge.app;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.webkit.WebView;
import androidx.core.app.NotificationManagerCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PermissionState;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.firebase.messaging.FirebaseMessaging;
import java.util.Objects;

/**
 * Lets the page learn that it runs inside the store app, the app's version and its push token.
 * The method list is kept to the minimum (P1738 Solution 9). Every method first refuses unless the
 * WebView is at the top-level origin https://BuildConfig.TRUSTED_HOST. Capacitor's own message
 * listener already drops calls from frames (MessageHandler, WebMessageListener with isMainFrame);
 * this check adds the origin test at call time, on the WebView's current address.
 */
@CapacitorPlugin(
    name = "StoreShell",
    permissions = @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
)
public class StoreShellPlugin extends Plugin {
    /** The plugin of the page showing now, for events from the call service (hold, resume, ended by the system). */
    private static volatile StoreShellPlugin live;

    @Override
    public void load() {
        live = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (live == this) live = null;
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getInfo(PluginCall call) {
        whenTrusted(call, () -> readInfo(call));
    }

    /** P1945: the language the page shows, for the app's own words (a ring on the lock screen). The channels are named again in it. */
    @PluginMethod
    public void setLanguage(PluginCall call) {
        whenTrusted(call, () -> {
            String tag = call.getString("tag");
            if (!Words.isTag(tag)) { call.reject("tag"); return; }
            if (Words.setLanguage(getContext(), tag)) {
                CallRing.ensureChannels(getContext());
                MessageNotice.ensureChannel(getContext());
                StillThereNotice.ensureChannel(getContext());
            }
            call.resolve();
        });
    }

    /**
     * P1738 Part B: who is signed in on this page now (null when signed out), and the anon key the page uses. A ring is
     * shown only for this account (Solution 5), and the key lets the lock-screen Decline post the ring token.
     */
    @PluginMethod
    public void setAccount(PluginCall call) {
        whenTrusted(call, () -> {
            String user = call.getString("userId");
            String anon = call.getString("anonKey");
            if (user != null && !CallRing.UUID.matcher(user).matches()) { call.reject("userId"); return; }
            if (anon != null && (anon.length() < 20 || anon.length() > 2048 || !anon.matches("[A-Za-z0-9._-]+"))) { call.reject("anonKey"); return; }
            // P1965: the question was asked of the previous person.
            if (!Objects.equals(user, CallRing.account(getContext()))) StillThereNotice.clear(getContext());
            MessageNotice.changeAccount(getContext(), user, anon);
            call.resolve(callSettings());
        });
    }

    /** "Receive calls" on this phone. Turning it on asks for notification permission (Android 13+), never at install. */
    @PluginMethod
    public void setReceiveCalls(PluginCall call) {
        whenTrusted(call, () -> {
            boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
            if (on && Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
                requestPermissionForAlias("notifications", call, "afterNotificationPermission");
                return;
            }
            CallRing.setReceiveCalls(getContext(), on);
            call.resolve(callSettings());
        });
    }

    @PermissionCallback
    private void afterNotificationPermission(PluginCall call) {
        // On only if the person allowed it; a refusal leaves it off, and the page says calls cannot ring.
        CallRing.setReceiveCalls(getContext(), getPermissionState("notifications") == PermissionState.GRANTED);
        call.resolve(callSettings());
    }

    /** Opens Android's own setting for what stops calls ringing: notifications, or the full-screen alert. */
    @PluginMethod
    public void openCallSetting(PluginCall call) {
        whenTrusted(call, () -> {
            String which = call.getString("which", "");
            Intent i;
            if ("fullScreen".equals(which) && Build.VERSION.SDK_INT >= 34) {
                i = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + getContext().getPackageName()));
            } else if ("notifications".equals(which) || "fullScreen".equals(which)) {
                i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            } else {
                call.reject("which");
                return;
            }
            try {
                getActivity().startActivity(i);
                call.resolve();
            } catch (Exception e) {
                call.reject("unavailable");
            }
        });
    }

    /**
     * P1965: the page's "Are you still there?" as a notification, `secondsLeft` to answer; `on` false takes it away.
     * The page plays its own sound unless the answer says the notification was shown with one.
     */
    @PluginMethod
    public void setStillThere(PluginCall call) {
        whenTrusted(call, () -> {
            StillThereNotice.Result result = new StillThereNotice.Result(false, false);
            if (Boolean.TRUE.equals(call.getBoolean("on", false))) {
                Integer secondsLeft = call.getInt("secondsLeft");
                if (!StillThereNotice.validSeconds(secondsLeft)) { call.reject("secondsLeft"); return; }
                result = StillThereNotice.show(getContext(), secondsLeft, Boolean.TRUE.equals(call.getBoolean("quiet", false)));
            } else {
                StillThereNotice.clear(getContext());
            }
            JSObject r = new JSObject();
            r.put("shown", result.shown);
            r.put("sound", result.sound);
            call.resolve(r);
        });
    }

    /** P1930: this chat was read in the page, so its message notification goes. */
    @PluginMethod
    public void clearChat(PluginCall call) {
        whenTrusted(call, () -> {
            String conv = call.getString("conversationId");
            if (conv == null || !CallRing.UUID.matcher(conv).matches()) { call.reject("conversationId"); return; }
            MessageNotice.clear(getContext(), conv);
            call.resolve();
        });
    }

    /**
     * P1930: the chat now in view in the page (the chat or a thread of it), or null. Its notification goes, and its
     * messages show none while it stays in view.
     */
    @PluginMethod
    public void setChatInView(PluginCall call) {
        whenTrusted(call, () -> {
            String conv = call.getString("conversationId");
            if (conv != null && !CallRing.UUID.matcher(conv).matches()) { call.reject("conversationId"); return; }
            MessageNotice.inView(getContext(), conv);
            call.resolve();
        });
    }

    /** P1930: a message notification was tapped. True when the page is listening: it goes to the chat, or stays. */
    static boolean emitOpenChat(String conv) {
        StoreShellPlugin p = live;
        if (p == null || !p.hasListeners("openChat")) return false;
        JSObject o = new JSObject();
        o.put("conversationId", conv);
        p.notifyListeners("openChat", o);
        return true;
    }

    /** Whether the `#answer=` marker the page read is the Accept the app just handed over (security review). */
    @PluginMethod
    public void confirmAnswer(PluginCall call) {
        whenTrusted(call, () -> {
            String id = call.getString("callId");
            JSObject r = new JSObject();
            r.put("ok", id != null && CallRing.UUID.matcher(id).matches() && CallRing.confirmPageAnswer(getContext(), id));
            call.resolve(r);
        });
    }

    /** The page's call connected or ended: start or stop the ongoing-call service (Solution 6). */
    @PluginMethod
    public void callState(PluginCall call) {
        whenTrusted(call, () -> {
            String state = call.getString("state", "");
            String conv = call.getString("conversationId");
            if ("connected".equals(state)) {
                CallRing.clearDeferred(); // answered on the page: nothing left to ring
                if (conv == null || !CallRing.UUID.matcher(conv).matches()) { call.reject("conversationId"); return; }
                OngoingCallService.start(getContext(), conv);
            } else if ("ringDone".equals(state)) {
                CallRing.clearDeferred(); // the page answered or declined its ring: nothing left to ring natively
            } else if ("ended".equals(state)) {
                OngoingCallService.stop(getContext(), conv != null && CallRing.UUID.matcher(conv).matches() ? conv : null);
            } else {
                call.reject("state");
                return;
            }
            call.resolve();
        });
    }

    /**
     * P1910: whether leaving the app now shrinks the call to Android's floating window, told ahead of time and at every
     * change. `wide`: the picture is a shared screen. Answers whether this phone can do it at all.
     */
    @PluginMethod
    public void setCallFloat(PluginCall call) {
        whenTrusted(call, () -> {
            CallView v = CallView.current();
            if (v == null) { call.reject("closing"); return; }
            v.setMayFloat(Boolean.TRUE.equals(call.getBoolean("on", false)), Boolean.TRUE.equals(call.getBoolean("wide", false)));
            JSObject r = new JSObject();
            r.put("canFloat", v.canFloat());
            call.resolve(r);
        });
    }

    /** P1942: the running call's sound and microphone as Android reports them; `available` false when there is nothing to choose. */
    @PluginMethod
    public void getCallSound(PluginCall call) {
        whenTrusted(call, () -> {
            CallSound s = CallSound.current();
            JSObject r = s == null ? new JSObject() : s.state();
            r.put("available", s != null);
            call.resolve(r);
        });
    }

    /** P1942: a person picked where the call sounds. `split`: the headset's sound with another microphone, `mic` (CallSound). */
    @PluginMethod
    public void setCallSound(PluginCall call) {
        whenTrusted(call, () -> {
            CallSound s = CallSound.current();
            String output = call.getString("output", "");
            if (s == null || Build.VERSION.SDK_INT < 31) { call.reject("unavailable"); return; }
            s.choose(output, Boolean.TRUE.equals(call.getBoolean("split", false)), call.getString("mic"), ok -> {
                JSObject r = s.state();
                r.put("available", true);
                r.put("ok", ok);
                call.resolve(r);
            });
        });
    }

    static void emitCallSound(JSObject state) {
        StoreShellPlugin p = live;
        if (p == null) return;
        state.put("available", true);
        p.notifyListeners("callSound", state);
    }

    /** P1910: hides the phone's status bar while a call's controls are hidden, and shows it again. */
    @PluginMethod
    public void setStatusBar(PluginCall call) {
        whenTrusted(call, () -> {
            CallView v = CallView.current();
            if (v == null) { call.reject("closing"); return; }
            v.setStatusBarHidden(Boolean.TRUE.equals(call.getBoolean("hidden", false)));
            call.resolve();
        });
    }

    static void emitCallFloating(boolean floating) {
        StoreShellPlugin p = live;
        if (p == null) return;
        JSObject o = new JSObject();
        o.put("floating", floating);
        p.notifyListeners("callFloating", o);
    }

    /** Android's Back while the call's controls were hidden: the bar is back already, the page brings the controls. */
    static void emitCallBack() {
        StoreShellPlugin p = live;
        if (p != null) p.notifyListeners("callBack", new JSObject());
    }

    static void emitCallHold(boolean held) {
        StoreShellPlugin p = live;
        if (p == null) return;
        JSObject o = new JSObject();
        o.put("held", held);
        p.notifyListeners("callHold", o);
    }

    static void emitCallEndedBySystem() {
        StoreShellPlugin p = live;
        if (p != null) p.notifyListeners("callEndedBySystem", new JSObject());
    }

    private JSObject callSettings() {
        JSObject o = new JSObject();
        o.put("receiveCalls", CallRing.receiveCalls(getContext()));
        o.put("notificationsEnabled", CallRing.notificationsEnabled(getContext()));
        o.put("fullScreenAllowed", CallRing.fullScreenAllowed(getContext()));
        o.put("canRing", CallRing.canRing(getContext()));
        return o;
    }

    /** Runs the work only if the page showing now is the trusted origin; otherwise rejects "origin". */
    private void whenTrusted(PluginCall call, Runnable work) {
        // Without the message listener Capacitor falls back to an interface every frame can call
        // (MessageHandler), so the frame boundary of Solution 9 would not hold: refuse everything.
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            call.reject("bridge");
            return;
        }
        if (getActivity() == null) {
            call.reject("closing");
            return;
        }
        // WebView.getUrl() must be read on the UI thread; plugin methods run on a background thread.
        getActivity().runOnUiThread(() -> {
            WebView webView = getBridge() == null ? null : getBridge().getWebView();
            String url = webView == null ? null : webView.getUrl();
            if (isTrustedOrigin(url)) {
                work.run();
            } else {
                call.reject("origin");
            }
        });
    }

    static boolean isTrustedOrigin(String url) {
        if (url == null || url.indexOf('\\') >= 0) return false;
        Uri uri = Uri.parse(url);
        // The authority must be exactly the host: no userinfo, no port.
        return "https".equals(uri.getScheme()) && BuildConfig.TRUSTED_HOST.equals(uri.getEncodedAuthority());
    }

    private void readInfo(PluginCall call) {
        JSObject result = new JSObject();
        result.put("shell", "capacitor");
        result.put("version", versionName());
        // Android 13+ asks the person before an app may notify; with it off the ring is silent.
        result.put("notificationsEnabled", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
        // P1738 Part B: whether this phone can ring (receive calls on, notifications on, full-screen alert allowed).
        JSObject calls = callSettings();
        result.put("receiveCalls", calls.getBool("receiveCalls"));
        result.put("fullScreenAllowed", calls.getBool("fullScreenAllowed"));
        result.put("canRing", calls.getBool("canRing"));
        // P1930: this app version shows message notifications, and Android allows them.
        result.put("canMessage", MessageNotice.canShow(getContext()));
        // The push token only when asked ({ token: true }): the version must not wait on Firebase,
        // and the update check runs at every page load.
        if (!Boolean.TRUE.equals(call.getBoolean("token", false))) {
            call.resolve(result);
            return;
        }
        FirebaseMessaging messaging;
        try {
            // Throws when the build has no Firebase config (google-services.json is copied in by hand).
            messaging = FirebaseMessaging.getInstance();
        } catch (RuntimeException e) {
            result.put("tokenError", "no Firebase config: " + e.getClass().getSimpleName());
            call.resolve(result);
            return;
        }
        messaging.getToken().addOnCompleteListener(task -> {
            if (task.isSuccessful() && task.getResult() != null) {
                result.put("token", task.getResult());
            } else {
                Exception e = task.getException();
                result.put("tokenError", e == null ? "no token" : e.getClass().getSimpleName());
            }
            call.resolve(result);
        });
    }

    private String versionName() {
        try {
            return getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            return null;
        }
    }
}

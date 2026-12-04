package com.claritypledge.app;

import android.content.pm.PackageManager;
import android.net.Uri;
import android.webkit.WebView;
import androidx.core.app.NotificationManagerCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.messaging.FirebaseMessaging;

/**
 * Lets the page learn that it runs inside the store app, the app's version and its push token.
 * The method list is kept to the minimum (P1738 Solution 9). Every method first refuses unless the
 * WebView is at the top-level origin https://BuildConfig.TRUSTED_HOST. Capacitor's own message
 * listener already drops calls from frames (MessageHandler, WebMessageListener with isMainFrame);
 * this check adds the origin test at call time, on the WebView's current address.
 */
@CapacitorPlugin(name = "StoreShell")
public class StoreShellPlugin extends Plugin {
    @PluginMethod
    public void getInfo(PluginCall call) {
        whenTrusted(call, () -> readInfo(call));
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

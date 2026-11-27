package com.claritypledge.app.proof.cap;

import android.content.pm.PackageManager;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.messaging.FirebaseMessaging;

/**
 * P1738 Part 0 proof (criterion 5): lets the page learn that it runs inside the store app, the app's
 * version and its push token. Only the test host is loaded in this WebView (MainActivity).
 */
@CapacitorPlugin(name = "ProofShell")
public class ProofShellPlugin extends Plugin {
    @PluginMethod
    public void getInfo(PluginCall call) {
        JSObject result = new JSObject();
        result.put("shell", "capacitor");
        result.put("version", versionName());
        // Android 13+ asks the person before an app may notify; with it off the ring is silent.
        result.put("notificationsEnabled", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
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
                ProofPushService.saveToken(getContext(), task.getResult());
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

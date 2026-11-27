package com.claritypledge.app.proof.twa;

import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import androidx.core.app.NotificationManagerCompat;
import com.google.androidbrowserhelper.trusted.LauncherActivity;
import com.google.firebase.messaging.FirebaseMessaging;

/**
 * P1738 Part 0 proof (criterion 5): the TWA launcher, which hands the proof page the app's version
 * and push token. A TWA page cannot call native code, so the values travel in the fragment of the
 * launch address, only for the proof page on the test host; the page reads them and drops the
 * fragment. Every other launch is unchanged.
 */
public class ProofLauncherActivity extends LauncherActivity {
    private static final String HOST = "app-test.claritypledge.com";
    private static final String PROOF_PATH = "/proof-push.html";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // getLaunchingUrl() runs synchronously inside super.onCreate and the token arrives
        // asynchronously, so this refreshes the saved token for the next launch. On a fresh install
        // the token is saved by ProofPushService.onNewToken as soon as Firebase makes it.
        FirebaseMessaging.getInstance().getToken()
            .addOnSuccessListener(token -> ProofPushService.saveToken(getApplicationContext(), token));
        super.onCreate(savedInstanceState);
    }

    @Override
    protected Uri getLaunchingUrl() {
        Uri url = super.getLaunchingUrl();
        if (url == null || !"https".equals(url.getScheme()) || !HOST.equals(url.getEncodedAuthority())
                || !PROOF_PATH.equals(url.getPath())) {
            return url;
        }
        Uri.Builder values = new Uri.Builder()
            .appendQueryParameter("p1738", "1")
            .appendQueryParameter("v", versionName())
            // Android 13+ asks the person before an app may notify; with it off the ring is silent.
            .appendQueryParameter("n", NotificationManagerCompat.from(this).areNotificationsEnabled() ? "1" : "0");
        String token = ProofPushService.savedToken(this);
        if (token != null) values.appendQueryParameter("t", token);
        return url.buildUpon().encodedFragment(values.build().getEncodedQuery()).build();
    }

    private String versionName() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            return "unknown";
        }
    }
}

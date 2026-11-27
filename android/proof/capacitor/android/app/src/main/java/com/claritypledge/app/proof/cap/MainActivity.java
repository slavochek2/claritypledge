package com.claritypledge.app.proof.cap;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

/**
 * P1738 Part 0 proof shell. Capacitor does not load the address of a link that opened the app
 * (that is its App plugin's job, in JavaScript), so an App Link to the test host, such as a sign-in
 * link, is loaded here. Only the configured host is accepted; anything else is ignored.
 */
public class MainActivity extends BridgeActivity {
    private static final String HOST = "app-test.claritypledge.com";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        loadAppLink(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        loadAppLink(intent);
    }

    private void loadAppLink(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return;
        Uri data = intent.getData();
        if (data == null || !"https".equals(data.getScheme()) || !HOST.equals(data.getHost())) return;
        // android.net.Uri and the WebView's URL parser can disagree on the host of a crafted string
        // (userinfo, a port, backslashes). Refuse those shapes, then load a URL rebuilt from the
        // parsed parts with the host fixed, never the raw string.
        String raw = data.toString();
        if (data.getEncodedUserInfo() != null || data.getPort() != -1 || raw.indexOf('\\') >= 0) return;
        String path = data.getEncodedPath();
        if (path != null && !path.startsWith("/")) return;
        Uri safe = new Uri.Builder()
            .scheme("https")
            .encodedAuthority(HOST)
            .encodedPath(path == null ? "/" : path)
            .encodedQuery(data.getEncodedQuery())
            .encodedFragment(data.getEncodedFragment())
            .build();
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().loadUrl(safe.toString());
        }
    }
}

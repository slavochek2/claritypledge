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
        // Criterion 5: the page asks this plugin for the app's version and push token.
        registerPlugin(ProofShellPlugin.class);
        super.onCreate(savedInstanceState);
        // Only on a fresh start: when Android recreates the activity, getIntent() is still the
        // link that opened it, and a sign-in link is single-use, so replaying it would fail.
        Intent intent = getIntent();
        if (savedInstanceState == null) loadAppLink(intent);
        // Handled or refused, the link does not stay on the activity: a sign-in link is single-use,
        // and nothing reading getIntent() later (a re-creation, a plugin) should see it.
        if (intent != null && Intent.ACTION_VIEW.equals(intent.getAction())) setIntent(new Intent(Intent.ACTION_MAIN));
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // Not stored with setIntent: a refused link must not stay on the activity for later readers.
        loadAppLink(intent);
    }

    private void loadAppLink(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return;
        Uri data = intent.getData();
        // android.net.Uri and the WebView's URL parser can disagree on the host of a crafted string
        // (userinfo, a port, backslashes). Require the authority to be exactly the host, refuse
        // backslashes, then load a URL rebuilt from the parsed parts, never the raw string.
        if (data == null || !"https".equals(data.getScheme()) || !HOST.equals(data.getEncodedAuthority())) return;
        if (data.toString().indexOf('\\') >= 0) return;
        String path = data.getEncodedPath();
        // The bare origin (no slash after the host) has an empty path; it means the root.
        if (path == null || path.isEmpty()) path = "/";
        // A path starting "//" reads as another host to code that resolves it as a URL.
        if (!path.startsWith("/") || path.startsWith("//")) return;
        Uri safe = new Uri.Builder()
            .scheme("https")
            .encodedAuthority(HOST)
            .encodedPath(path)
            .encodedQuery(data.getEncodedQuery())
            .encodedFragment(data.getEncodedFragment())
            .build();
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().loadUrl(safe.toString());
        }
    }
}

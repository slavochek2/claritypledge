package com.claritypledge.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.net.http.SslError;
import android.webkit.SslErrorHandler;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import java.util.Arrays;
import java.util.List;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import com.getcapacitor.CapConfig;

/**
 * The store shell (P1738 Part A). It loads one host, BuildConfig.TRUSTED_HOST, chosen by the build
 * flavor: server.url comes from it here (a CapConfig built in code, so the generated asset config
 * can never name another host). Capacitor does not load the address of a link that opened the app
 * (that is its App plugin's job, in JavaScript), so an App Link, such as a sign-in link, is loaded
 * here. Only the trusted host is accepted; anything else is ignored.
 */
public class MainActivity extends BridgeActivity {
    private static final String HOST = BuildConfig.TRUSTED_HOST;
    /** App Links claim only these paths (the manifest's list); the activity is exported, so check again here. */
    private static final List<String> LINK_PATHS = Arrays.asList("/auth/verify", "/auth/event-link", "/auth/callback");
    private View unreachable;
    /** The trusted page whose load failed, so Retry reopens it (a sign-in link that never reached the site is still unused). */
    private String failedUrl;
    /** True while super.onCreate runs: Capacitor then calls onNewIntent(getIntent()) itself, and the launch link is handled once, below. */
    private boolean creating;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The one host this build loads; BridgeActivity.load() uses this field instead of the asset file.
        this.config = new CapConfig.Builder(this)
            .setServerUrl("https://" + HOST)
            .setAndroidScheme("https")
            .create();
        // The page asks this plugin for the app's version and push token.
        registerPlugin(StoreShellPlugin.class);
        // Solution 9: switch off three of Capacitor's built-in plugins (same names, no methods).
        registerPlugin(OffHttpPlugin.class);
        registerPlugin(OffCookiesPlugin.class);
        registerPlugin(OffWebViewPlugin.class);
        Intent intent = getIntent();
        creating = true;
        try {
            super.onCreate(savedInstanceState);
        } finally {
            creating = false;
        }
        fitBetweenSystemBars();
        installRetryScreen();
        // Only on a fresh start: when Android recreates the activity, getIntent() is still the
        // link that opened it, and a sign-in link is single-use, so replaying it would fail.
        if (savedInstanceState == null) loadAppLink(intent);
        // Handled or refused, the link does not stay on the activity: a sign-in link is single-use,
        // and nothing reading getIntent() later (a re-creation, a plugin) should see it.
        if (intent != null && Intent.ACTION_VIEW.equals(intent.getAction())) setIntent(new Intent(Intent.ACTION_MAIN));
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // Capacitor replays the launch intent from inside super.onCreate; onCreate handles that one.
        if (creating) return;
        // Not stored with setIntent: a refused link must not stay on the activity for later readers.
        loadAppLink(intent);
    }

    /** Android 15 draws apps under the status and navigation bars; pad the page so nothing hides behind them. */
    private void fitBetweenSystemBars() {
        Bridge bridge = getBridge();
        if (bridge == null || bridge.getWebView() == null) return;
        View page = bridge.getWebView();
        ViewCompat.setOnApplyWindowInsetsListener(page, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) v.getLayoutParams();
            lp.setMargins(bars.left, bars.top, bars.right, bars.bottom);
            v.setLayoutParams(lp);
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(page);
    }

    /** Solution 1: when the main page cannot load, show a native screen with a Retry button. */
    private void installRetryScreen() {
        Bridge bridge = getBridge();
        if (bridge == null || bridge.getWebView() == null) return;
        unreachable = LayoutInflater.from(this).inflate(R.layout.unreachable, null);
        unreachable.setVisibility(View.GONE);
        addContentView(unreachable, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        unreachable.findViewById(R.id.retry).setOnClickListener(v -> {
            unreachable.setVisibility(View.GONE);
            String again = failedUrl != null ? failedUrl : "https://" + HOST;
            failedUrl = null;
            if (getBridge() != null && getBridge().getWebView() != null) getBridge().getWebView().loadUrl(again);
        });
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                // Sub-resource failures (an image, an analytics call) must not hide a page that loaded.
                if (request.isForMainFrame()) showUnreachable(request);
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                // Never proceed past a bad certificate (a captive portal, an intercepted network):
                // cancel, and offer Retry instead of a blank page.
                handler.cancel();
                String url = error.getUrl();
                // Only the site's own certificate: a bad one on another server (an image) must not hide the page.
                if (!StoreShellPlugin.isTrustedOrigin(url)) return;
                failedUrl = url;
                unreachable.setVisibility(View.VISIBLE);
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                super.onReceivedHttpError(view, request, response);
                // The site is down (502, 503, 504), not just a missing page: a 404 is the site's own page.
                if (request.isForMainFrame() && response.getStatusCode() >= 500) showUnreachable(request);
            }
        });
    }

    private void showUnreachable(WebResourceRequest request) {
        String url = request.getUrl() == null ? null : request.getUrl().toString();
        failedUrl = StoreShellPlugin.isTrustedOrigin(url) ? url : null;
        unreachable.setVisibility(View.VISIBLE);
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
        // Only the sign-in paths the manifest claims; any other path (an explicit intent) is ignored.
        if (path == null || !LINK_PATHS.contains(path)) return;
        // Google's return (/auth/callback) is accepted only with its one-time code: that code works only
        // where the sign-in started (PKCE), so another app firing this path cannot do anything with it.
        if ("/auth/callback".equals(path)) {
            String code = data.getQueryParameter("code");
            if (code == null || code.isEmpty()) return;
        }
        Uri safe = new Uri.Builder()
            .scheme("https")
            .encodedAuthority(HOST)
            .encodedPath(path)
            .encodedQuery(data.getEncodedQuery())
            .encodedFragment(data.getEncodedFragment())
            .build();
        if (unreachable != null) unreachable.setVisibility(View.GONE);
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().loadUrl(safe.toString());
        }
    }
}

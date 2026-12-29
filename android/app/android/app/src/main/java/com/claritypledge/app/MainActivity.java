package com.claritypledge.app;

import android.content.Intent;
import android.content.res.Configuration;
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
import android.widget.TextView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.lifecycle.Lifecycle;
import java.util.Locale;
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
    /** P1738 Part B: Accept on the call screen opens the call's chat, where the page runs P1711's Accept. */
    static final String ACTION_ANSWER = "com.claritypledge.app.OPEN_ANSWER";
    /** A missed-call notice, or the ongoing-call notification, opens the call's chat. */
    static final String ACTION_OPEN_CHAT = "com.claritypledge.app.OPEN_CHAT";
    /** P1930: a message notification opens its chat, without reloading the page when it can. */
    static final String ACTION_OPEN_MESSAGE = "com.claritypledge.app.OPEN_MESSAGE";
    static final String EXTRA_CONV = "conv";
    static final String EXTRA_CALL = "call";
    /** True while the app is on screen: a ring then shows as the page's own card, not a second native ring. */
    private static volatile boolean onScreen;

    static boolean isOnScreen() { return onScreen; }
    /** P1930: the chat the page says is in view (a thread of it counts). Its address would not do: a call can cover it. */
    private static volatile String openChat;

    static void setOpenChat(String conv) { openChat = conv; }

    static boolean isShowingChat(String conv) { return onScreen && conv.equals(openChat); }
    /** P1910: the call's floating window and the status bar while its controls are hidden. */
    private CallView callView;
    private View unreachable;
    /** The trusted page whose load failed, so Retry reopens it (a sign-in link that never reached the site is still unused). */
    /** The page the main frame is loading or showing, to tell a page's own certificate error from its parts'. */
    private static final String STATE_FAILED_URL = "p1738.failedUrl";
    private String pageUrl;
    private String failedUrl;
    /** True while super.onCreate runs: Capacitor then calls onNewIntent(getIntent()) itself, and the launch link is handled once, below. */
    private boolean creating;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The one host this build loads; BridgeActivity.load() uses this field instead of the asset file.
        this.config = new CapConfig.Builder(this)
            .setServerUrl("https://" + HOST)
            .setAndroidScheme("https")
            // Without this Capacitor also trusts https://localhost as a second origin for its bridge (review round 9).
            .setHostname(HOST)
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
        removeFrameReachableInterfaces();
        callView = new CallView(this);
        fitBetweenSystemBars();
        installRetryScreen();
        // Only on a fresh start: when Android recreates the activity, getIntent() is still the
        // link that opened it, and a sign-in link is single-use, so replaying it would fail.
        if (savedInstanceState == null) {
            loadAppLink(intent);
            openCallChat(intent);
        } else {
            // Android recreated the app while Retry was showing: keep the page that failed, so Retry still
            // opens it (a sign-in link not yet used) instead of the home page.
            String pending = savedInstanceState.getString(STATE_FAILED_URL);
            if (pending != null && StoreShellPlugin.isTrustedOrigin(pending) && unreachable != null) {
                failedUrl = pending;
                sayUnreachable();
            }
        }
        // Handled or refused, the link does not stay on the activity: a sign-in link is single-use,
        // and nothing reading getIntent() later (a re-creation, a plugin) should see it.
        if (intent != null && Intent.ACTION_VIEW.equals(intent.getAction())) setIntent(new Intent(Intent.ACTION_MAIN));
    }

    /** The Retry screen, in the language the page showed last (it can have changed since the screen was made). */
    private void sayUnreachable() {
        ((TextView) unreachable.findViewById(R.id.unreachable_title)).setText(Words.of(this, R.string.unreachable_title));
        ((TextView) unreachable.findViewById(R.id.unreachable_body)).setText(Words.of(this, R.string.unreachable_body));
        ((TextView) unreachable.findViewById(R.id.retry)).setText(Words.of(this, R.string.retry));
        unreachable.setVisibility(View.VISIBLE);
    }

    /** Same host, path and query (the query carries the sign-in code; the fragment is ignored), or nothing pending. */
    private static boolean samePage(String loaded, String pending) {
        if (pending == null) return true;
        if (loaded == null) return false;
        Uri a = Uri.parse(loaded), b = Uri.parse(pending);
        return String.valueOf(a.getHost()).equals(b.getHost()) && String.valueOf(a.getPath()).replaceAll("/$", "").equals(String.valueOf(b.getPath()).replaceAll("/$", ""))
            && String.valueOf(a.getEncodedQuery()).equals(String.valueOf(b.getEncodedQuery()));
    }

    @Override
    public void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        // Kept also while a Retry is loading (the screen is hidden then): failedUrl is cleared only once a page loads.
        if (failedUrl != null) {
            outState.putString(STATE_FAILED_URL, failedUrl);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // Capacitor replays the launch intent from inside super.onCreate; onCreate handles that one.
        if (creating) return;
        // Not stored with setIntent: a refused link must not stay on the activity for later readers.
        loadAppLink(intent);
        openCallChat(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        onScreen = true;
        if (callView != null) callView.onResume();
        MessageNotice.backInFront(this, openChat);
    }

    @Override
    public void onDestroy() {
        if (callView != null) callView.destroyed();
        StillThereNotice.clear(this); // P1965: the page that asked goes with the activity
        openChat = null;
        super.onDestroy();
    }

    /**
     * P1910: the page draws one picture while the window is small, and the call again after it. A window that was closed is
     * not enlarged: the app is off the screen then, and "not floating" would reach the page a moment before it is hidden,
     * as if the person were back in it. onStart says so once they are.
     */
    @Override
    public void onPictureInPictureModeChanged(boolean floating, Configuration config) {
        super.onPictureInPictureModeChanged(floating, config);
        if (floating || getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED)) tellFloating(floating);
    }

    @Override
    public void onStart() {
        super.onStart();
        tellFloating(isInPictureInPictureMode()); // still small after the phone was locked and unlocked over the window
    }

    private static void tellFloating(boolean floating) {
        StoreShellPlugin.emitCallFloating(floating);
    }

    /** A screen the app opens for an answer (the photo picker) is not leaving the app: the call does not float over it. */
    @Override
    public void startActivityForResult(Intent intent, int requestCode, Bundle options) {
        if (requestCode >= 0 && callView != null) callView.askingOutside();
        try {
            super.startActivityForResult(intent, requestCode, options);
        } catch (RuntimeException e) {
            if (callView != null) callView.notAskingAfterAll();
            throw e;
        }
    }

    @Override
    public void onPause() {
        onScreen = false;
        CallRing.ringDeferred(getApplicationContext());
        super.onPause();
    }

    /**
     * P1738 Part B: the chat a call is in, from this app's own call screen or notices (the activities are not exported,
     * but this one is, so the ids are checked again). The address is built here: https://HOST/chats/c/<chat>, with
     * #answer=<call> after Accept, which the page reads to run P1711's Accept for exactly that call.
     */
    private void openCallChat(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!ACTION_ANSWER.equals(action) && !ACTION_OPEN_CHAT.equals(action) && !ACTION_OPEN_MESSAGE.equals(action)) return;
        String conv = intent.getStringExtra(EXTRA_CONV);
        String call = intent.getStringExtra(EXTRA_CALL);
        if (conv == null || !CallRing.UUID.matcher(conv).matches()) return;
        String url = "https://" + HOST + "/chats/c/" + conv;
        if (ACTION_OPEN_MESSAGE.equals(action)) {
            setIntent(new Intent(Intent.ACTION_MAIN));
            // Reopened from the recent apps, Android can hand over the tap that once started the app.
            if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
            // The page moves by itself, so a running call and what the person was writing survive, or it stays (P1812's list).
            boolean pageShows = unreachable == null || unreachable.getVisibility() != View.VISIBLE;
            if (pageShows && StoreShellPlugin.emitOpenChat(conv)) return;
            // Nobody listening: a load would drop the call, also one just accepted that is not connected yet (P1921).
            if (OngoingCallService.isRunning() || CallRing.answerJustHanded()) return;
            // Loaded below. The notice goes once the chat is in view (setChatInView), so a load that fails keeps it.
            // Retry opens this chat, also when an earlier load fails first (as in loadAppLink). No sign-in link can be waiting:
            // signing out removes the notices, so whoever taps one is signed in.
            failedUrl = url;
        }
        // During a call, the ongoing-call notification (or a notice) only brings the app back: reloading the page would
        // drop the call (review round 2). Otherwise a notice opens its chat (review round 3).
        if (ACTION_OPEN_CHAT.equals(action) && OngoingCallService.isRunning()) {
            setIntent(new Intent(Intent.ACTION_MAIN));
            return;
        }
        if (ACTION_ANSWER.equals(action)) {
            if (call == null || !CallRing.UUID.matcher(call).matches()) return;
            // Only the Accept our own call screen just recorded; anything else opens the chat without answering.
            if (CallRing.takePendingAnswer(this, call)) {
                url += "#answer=" + call;
                CallRing.offerPageAnswer(this, call); // the page confirms the marker with the app before it answers
            }
        }
        if (unreachable != null) unreachable.setVisibility(View.GONE);
        if (getBridge() != null && getBridge().getWebView() != null) getBridge().getWebView().loadUrl(url);
        setIntent(new Intent(Intent.ACTION_MAIN));
    }

    /**
     * Solution 9: Capacitor adds three page-wide interfaces that any frame on the page can call, with no
     * origin check: the bridge's fallback (used if the origin-checked listener could not be installed) and
     * the built-in Cookies and Http plugins (their load() runs before our method-less replacements take
     * their name). Removing them all fails closed: if the fallback was in use, the bridge stops working
     * instead of answering frames. Removal takes effect from the next page load, so the page is reloaded.
     */
    private void removeFrameReachableInterfaces() {
        Bridge bridge = getBridge();
        if (bridge == null || bridge.getWebView() == null) return;
        WebView web = bridge.getWebView();
        web.removeJavascriptInterface("androidBridge");
        web.removeJavascriptInterface("CapacitorCookiesAndroidInterface");
        web.removeJavascriptInterface("CapacitorHttpAndroidInterface");
    }

    /** Android 15 draws apps under the status and navigation bars; pad the page so nothing hides behind them. */
    private void fitBetweenSystemBars() {
        Bridge bridge = getBridge();
        if (bridge == null || bridge.getWebView() == null) return;
        View page = bridge.getWebView();
        ViewCompat.setOnApplyWindowInsetsListener(page, (v, insets) -> {
            Insets bars = callView.keepClear(insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()));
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
            // failedUrl is kept until a page loads: a second offline tap must still retry the same link.
            String again = failedUrl != null ? failedUrl : "https://" + HOST;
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
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                // Loaded without an error (an error shows the Retry screen first): nothing left to retry. Only the pending page
                // itself clears it, so the home page that a cold start begins with cannot discard a sign-in link.
                if (unreachable.getVisibility() != View.VISIBLE && samePage(url, failedUrl)) failedUrl = null;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                // A form sent to another host (POST) skips shouldOverrideUrlLoading; stop it here, so only the site
                // ever shows inside the app (review round 18).
                if (url != null && url.startsWith("http") && !StoreShellPlugin.isTrustedOrigin(url)) {
                    view.stopLoading();
                    if (view.canGoBack()) view.goBack();
                    return;
                }
                pageUrl = url;
                callView.forget(); // a new page has asked for nothing yet (P1910)
                openChat = null; // nor said which chat it shows
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                // Only the site loads inside the app. Anything else opens outside it, or nowhere.
                if (!request.isForMainFrame()) return super.shouldOverrideUrlLoading(view, request);
                String url = request.getUrl().toString();
                if (StoreShellPlugin.isTrustedOrigin(url)) return false;
                // Only ordinary web links leave the app; other kinds (intent:, file:, other apps' links) do nothing.
                String scheme = request.getUrl().getScheme();
                if (!"https".equals(scheme) && !"http".equals(scheme)) return true;
                try {
                    Intent out = new Intent(Intent.ACTION_VIEW, request.getUrl()).addCategory(Intent.CATEGORY_BROWSABLE);
                    if (!OngoingCallService.isRunning() && LinkRules.isGoogleSignIn(request.getUrl().getScheme(), request.getUrl().getEncodedPath(), request.getUrl().getEncodedQuery())) {
                        // P1913: a Custom Tab, which sits in this app's own task above this activity. The sign-in's return link
                        // brings this activity (singleTask) back and Android closes the tab, so Back finds no Google page behind
                        // the app. A null session is how a plain Custom Tab is asked for; a browser without them opens as before.
                        // Not during a call: the return link is ignored then (loadAppLink), and the tab must stay to press it again.
                        Bundle tab = new Bundle();
                        tab.putBinder("android.support.customtabs.extra.SESSION", null);
                        out.putExtras(tab);
                    }
                    startActivity(out);
                } catch (Exception ignored) {
                    // no app for it: stay on the current page
                }
                return true;
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                // Never proceed past a bad certificate (a captive portal, an intercepted network):
                // cancel, and offer Retry instead of a blank page.
                handler.cancel();
                String url = error.getUrl();
                // Only the page itself: this callback has no main-frame flag, so a bad certificate on an
                // image or an API call (even on the site's own host) must not hide a page that loaded.
                if (url == null || !url.equals(pageUrl) || !StoreShellPlugin.isTrustedOrigin(url)) return;
                // As in showUnreachable: the home page failing never replaces a pending sign-in link.
                boolean isHome = samePage(url, "https://" + HOST + "/");
                if (failedUrl == null || !isHome) failedUrl = url;
                callView.forget();
                openChat = null;
                sayUnreachable();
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
        // A link still waiting for Retry (a sign-in link restored after a re-creation) is kept when the home
        // page also fails: Retry must open the link, not home.
        String home = "https://" + HOST + "/";
        boolean isHome = url != null && (url.equals(home) || url.equals("https://" + HOST));
        // A late error from a load that was replaced (home at startup, or an older sign-in link) is ignored: only the
        // page now loading can raise the Retry screen or change what Retry opens (review rounds 15 and 16).
        if (url != null && pageUrl != null && !samePage(url, pageUrl)) return;
        if (failedUrl == null || !isHome) failedUrl = StoreShellPlugin.isTrustedOrigin(url) ? url : failedUrl;
        callView.forget();
        openChat = null;
        sayUnreachable();
    }

    private void loadAppLink(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return;
        Uri data = intent.getData();
        // android.net.Uri and the WebView's URL parser can disagree on the host of a crafted string
        // (userinfo, a port, backslashes). Require the authority to be exactly the host, refuse
        // backslashes, then load a URL rebuilt from the parsed parts, never the raw string.
        if (data == null || !"https".equals(data.getScheme()) || data.getEncodedAuthority() == null
            || !HOST.equals(data.getEncodedAuthority().toLowerCase(Locale.ROOT))) return;
        if (data.toString().indexOf('\\') >= 0) return;
        // D20: every path on the host loads, except what LinkActivity hands back to the browser. Links arrive through
        // LinkActivity; this activity is exported too, so a hand-back path sent here directly is ignored, never loaded.
        if (LinkRules.check(data.getEncodedPath(), data.getEncodedQuery()) != LinkRules.Verdict.LOAD) return;
        String path = LinkRules.loadPath(data.getEncodedPath());
        // During a call a link only brings the app forward: loading it would reload the page and drop the call. The link
        // is not kept for later (Solution 11).
        if (OngoingCallService.isRunning()) return;
        // Google's return for an in-app sign-in (/auth/app-return) is accepted only with its one-time code, or with an error
        // (cancelled or refused), so the sign-in page can say what went wrong. The code works only where the sign-in started
        // (PKCE), so another app firing this path cannot do anything with it; an error only shows the sign-in error message.
        if ("/auth/app-return".equals(LinkRules.normalise(data.getEncodedPath()))) {
            String code = data.getQueryParameter("code");
            String fragment = data.getEncodedFragment();
            boolean error = data.getQueryParameter("error") != null || (fragment != null && fragment.contains("error="));
            if ((code == null || code.isEmpty()) && !error) return;
        }
        Uri safe = new Uri.Builder()
            .scheme("https")
            .encodedAuthority(HOST)
            .encodedPath(path)
            .encodedQuery(data.getEncodedQuery())
            .encodedFragment(data.getEncodedFragment())
            .build();
        if (unreachable != null) unreachable.setVisibility(View.GONE);
        // Pending until a page loads, so the link survives Android restarting the app before the load ends.
        failedUrl = safe.toString();
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().loadUrl(safe.toString());
        }
    }
}

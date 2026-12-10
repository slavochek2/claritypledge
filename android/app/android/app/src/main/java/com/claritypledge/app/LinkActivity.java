package com.claritypledge.app;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import java.util.List;
import java.util.Locale;
import java.util.TreeSet;

/**
 * P1738 Solution 11 (D20): every link to the build's host arrives here first (the manifest's App Links
 * filter claims the whole host). It shows nothing. A page an outside service returns people to
 * (LinkRules) goes back to the browser that sent it, so a flow started there finishes there; the app is
 * never shown, whether it was running or not. Any other link goes to MainActivity, which loads it.
 */
public class LinkActivity extends Activity {
    private static final String TAG = "P1738Link";
    private static final String HOST = BuildConfig.TRUSTED_HOST;
    /** Chrome-family browsers name themselves in this extra on links they hand to apps. */
    private static final String EXTRA_BROWSER_ID = "com.android.browser.application_id";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        try {
            route(getIntent());
        } finally {
            finish();
        }
    }

    private void route(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return;
        Uri data = intent.getData();
        if (data == null || !"https".equals(data.getScheme()) || data.getEncodedAuthority() == null
            || !HOST.equals(data.getEncodedAuthority().toLowerCase(Locale.ROOT))) return;
        if (data.toString().indexOf('\\') >= 0) return;
        LinkRules.Verdict verdict = LinkRules.check(data.getEncodedPath(), data.getEncodedQuery());
        if (verdict == LinkRules.Verdict.REFUSE) return;
        if (verdict == LinkRules.Verdict.HAND_BACK) {
            handBack(intent, data);
            return;
        }
        // Everything else is the app's: MainActivity checks it again (it is exported) and loads it.
        Intent open = new Intent(Intent.ACTION_VIEW, data, this, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(open);
    }

    private void handBack(Intent intent, Uri data) {
        Uri safe = new Uri.Builder()
            .scheme("https")
            .encodedAuthority(HOST)
            .encodedPath(LinkRules.loadPath(data.getEncodedPath()))
            .encodedQuery(data.getEncodedQuery())
            .encodedFragment(data.getEncodedFragment())
            .build();
        TreeSet<String> browsers = browsers();
        ResolveInfo def = getPackageManager().resolveActivity(probe(), PackageManager.MATCH_DEFAULT_ONLY);
        String named = intent.getStringExtra(EXTRA_BROWSER_ID);
        Uri ref = getReferrer();
        String referrer = ref == null ? null : ref.toString();
        String defaultPkg = def != null && def.activityInfo != null ? def.activityInfo.packageName : null;
        String pkg = LinkRules.pickBrowser(browsers, named, referrer, defaultPkg);
        // No confirmed browser: never pick one for the person (any app can declare itself a browser, and the address may
        // carry a one-time code). Android's chooser asks them, with this app left out.
        String source = pkg == null ? (browsers.isEmpty() ? "none" : "chooser")
            : pkg.equals(named) ? "named" : referrer != null && referrer.startsWith("android-app://" + pkg) ? "referrer" : "default";
        // Logged without the query or fragment, which can carry a one-time code.
        // The referrer is logged only when it names an app (a web referrer is a page address).
        Log.i(TAG, "hand-back " + safe.getEncodedPath() + " to " + pkg + " (" + source + "; named=" + named + ", referrer="
            + (referrer != null && referrer.startsWith("android-app://") ? referrer : "web-or-none") + ", default=" + defaultPkg + ")");
        if (pkg != null) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, safe)
                    .addCategory(Intent.CATEGORY_BROWSABLE)
                    .setPackage(pkg)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                return;
            } catch (Exception e) {
                Log.w(TAG, "hand-back failed, asking with the chooser", e);
            }
        }
        if (!browsers.isEmpty()) {
            Intent view = new Intent(Intent.ACTION_VIEW, safe).addCategory(Intent.CATEGORY_BROWSABLE);
            Intent choose = Intent.createChooser(view, null)
                .putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, new android.content.ComponentName[] {
                    new android.content.ComponentName(this, LinkActivity.class),
                    new android.content.ComponentName(this, MainActivity.class),
                })
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                startActivity(choose);
                return;
            } catch (Exception e) {
                Log.w(TAG, "hand-back chooser failed", e);
            }
        }
        // No browser at all: the app's sign-in page, so the person is not left with nothing.
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://" + HOST + "/login"), this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception e) {
            Log.w(TAG, "sign-in fallback failed", e);
        }
    }

    /** A plain link to a host this app does not claim: only browsers answer it. */
    private static Intent probe() {
        return new Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com/")).addCategory(Intent.CATEGORY_BROWSABLE);
    }

    /** "A browser": any other app that answers the probe. Android's chooser (package "android") is not one. */
    private TreeSet<String> browsers() {
        TreeSet<String> out = new TreeSet<>();
        List<ResolveInfo> found = getPackageManager().queryIntentActivities(probe(), PackageManager.MATCH_ALL);
        for (ResolveInfo r : found) {
            if (r.activityInfo == null) continue;
            String p = r.activityInfo.packageName;
            if (!getPackageName().equals(p) && !"android".equals(p)) out.add(p);
        }
        return out;
    }
}

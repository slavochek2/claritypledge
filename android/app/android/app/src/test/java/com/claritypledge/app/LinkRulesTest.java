package com.claritypledge.app;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/**
 * P1738 Solution 11: the app's check, run on the REAL hand-back list (src/lib/app-link-rules.json through
 * BuildConfig). Removing /auth/callback from that file must fail this test (scripts/test-p1738-link-rules.sh
 * proves it; epistemic gate 7d).
 */
public class LinkRulesTest {
    private static void is(LinkRules.Verdict want, String path) {
        assertEquals(path, want, LinkRules.check(path));
    }

    @Test
    public void handsBackTheReturnPages() {
        for (String p : new String[] {
            "/auth/callback", "/auth/callback/", "/events/../auth/callback", "/events/%2e%2e/auth/callback",
            "/events/%2E%2E/auth/callback", "//auth/callback", "/auth/%63allback", "/Auth/Callback",
            "/blog-subscribed", "/basket", "/basketball", "/api", "/api/join-redirect", "/filled/about.html",
            "/sitemap.xml",
        }) is(LinkRules.Verdict.HAND_BACK, p);
    }

    @Test
    public void refusesEncodedSeparatorsAndDoubleEncoding() {
        for (String p : new String[] {
            "/chats/%2f..", "/chats/%2F..", "/a%5cb", "/chats/%252e", "/x%", "/x%zz", "/a%00b",
        }) is(LinkRules.Verdict.REFUSE, p);
    }

    @Test
    public void loadsEverythingElse() {
        for (String p : new String[] {
            "/", "", "/events/clarity-night/room", "/m/abc123", "/chats/c/0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0",
            "/live/ABC123", "/groups/x/join", "/about", "/p/someone", "/letter/1", "/auth/verify", "/auth/event-link",
            "/auth/app-return", "/donate", "/donate/50", "/pricing", "/login", "/me", "/apix", "/p/jane.doe", "/groups/v2.0", "/p/xhtml",
        }) is(LinkRules.Verdict.LOAD, p);
    }

    @Test
    public void handsBackStripeReturnsOnlyWithTheirParameter() {
        assertEquals(LinkRules.Verdict.HAND_BACK, LinkRules.check("/pricing", "subscribed=1"));
        assertEquals(LinkRules.Verdict.HAND_BACK, LinkRules.check("/Pricing/", "a=b&subscribed=1"));
        assertEquals(LinkRules.Verdict.LOAD, LinkRules.check("/pricing", null));
        assertEquals(LinkRules.Verdict.LOAD, LinkRules.check("/pricing", "subscribedx=1"));
        assertEquals(LinkRules.Verdict.HAND_BACK, LinkRules.check("/pricing", "%73ubscribed=1"));
        is(LinkRules.Verdict.HAND_BACK, "/intro");
        is(LinkRules.Verdict.HAND_BACK, "/signup");
    }

    @Test
    public void picksOnlyAConfirmedBrowser() {
        java.util.Set<String> b = new java.util.HashSet<>(java.util.Arrays.asList("com.android.chrome", "com.sec.android.app.sbrowser"));
        assertEquals("com.sec.android.app.sbrowser", LinkRules.pickBrowser(b, "com.sec.android.app.sbrowser", "android-app://com.android.chrome", "com.android.chrome"));
        assertEquals("com.android.chrome", LinkRules.pickBrowser(b, "com.evil.app", "android-app://com.android.chrome", null));
        assertEquals("com.android.chrome", LinkRules.pickBrowser(b, null, "https://accounts.google.com/", "com.android.chrome"));
        assertEquals(null, LinkRules.pickBrowser(b, "com.evil.app", "android-app://com.evil.app", "android"));
        assertEquals(null, LinkRules.pickBrowser(b, null, null, null));
    }

    @Test
    public void loadsTheResolvedPath() {
        assertEquals("/auth/verify", LinkRules.loadPath("/events/../auth/verify"));
        assertEquals("/auth/verify", LinkRules.loadPath("/events/%2e%2e/auth/verify"));
        assertEquals("/p/caf%C3%A9", LinkRules.loadPath("/p/caf%C3%A9"));
        assertEquals("/events/x/", LinkRules.loadPath("/events/x/"));
        assertEquals("/", LinkRules.loadPath("/.."));
    }

    /** P1913: only the Google sign-in opens above the app, in its own task; every other outside link opens as before. */
    @Test
    public void knowsTheGoogleSignIn() {
        assertEquals(true, LinkRules.isGoogleSignIn("https", "/auth/v1/authorize", "provider=google&redirect_to=https%3A%2F%2Fclaritypledge.com"));
        assertEquals(false, LinkRules.isGoogleSignIn("http", "/auth/v1/authorize", "provider=google"));
        assertEquals(false, LinkRules.isGoogleSignIn("https", "/auth/v1/authorize", "provider=apple"));
        assertEquals(false, LinkRules.isGoogleSignIn("https", "/auth/v1/authorize", null));
        assertEquals(false, LinkRules.isGoogleSignIn("https", "/watch", "provider=google"));
    }
}

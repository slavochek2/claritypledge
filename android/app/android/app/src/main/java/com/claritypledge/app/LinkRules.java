package com.claritypledge.app;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * P1738 Solution 11: which links to the site the app hands back to the browser. Plain Java (no Android
 * types), so the unit test runs it as is. The lists come from src/lib/app-link-rules.json through
 * BuildConfig; the website reads the same file for its banner.
 *
 * A path is refused outright if it holds a backslash or an encoded "/", "\" or "%" (a second decoding
 * could turn it into another path). Otherwise it is compared in a normal form: every escape decoded,
 * repeated "/" collapsed, "." and ".." resolved, no trailing "/", lower case (the site's router matches
 * without regard to case). So /events/../auth/callback, /events/%2e%2e/auth/callback, //auth/callback,
 * /auth/%63allback and /Auth/Callback/ all count as /auth/callback.
 */
final class LinkRules {
    enum Verdict { REFUSE, HAND_BACK, LOAD }

    private static final Pattern REFUSED = Pattern.compile("(?i)%(2f|5c|25)");
    private static final Pattern ESCAPE = Pattern.compile("%[0-9a-fA-F]{2}");
    /** A file of the site, by a known static extension from the rules file (a dotted slug such as /p/jane.doe is a page). */
    private static final Pattern FILE = Pattern.compile("\\.(" + String.join("|", BuildConfig.HAND_BACK_FILE_EXTENSIONS) + ")$");

    static final List<String> HAND_BACK_PATHS = Arrays.asList(BuildConfig.HAND_BACK_PATHS);
    static final List<String> HAND_BACK_PREFIXES = Arrays.asList(BuildConfig.HAND_BACK_PREFIXES);
    /** "path?param": that path is handed back only when its query names that parameter (a Stripe return). */
    static final List<String> HAND_BACK_WITH_PARAM = Arrays.asList(BuildConfig.HAND_BACK_WITH_PARAM);

    private LinkRules() {}

    static Verdict check(String encodedPath) {
        return check(encodedPath, null);
    }

    static Verdict check(String encodedPath, String encodedQuery) {
        String norm = normalise(encodedPath);
        if (norm == null) return Verdict.REFUSE;
        if (HAND_BACK_PATHS.contains(norm)) return Verdict.HAND_BACK;
        for (String rule : HAND_BACK_WITH_PARAM) {
            int q = rule.indexOf('?');
            if (norm.equals(rule.substring(0, q)) && hasParam(encodedQuery, rule.substring(q + 1))) return Verdict.HAND_BACK;
        }
        return checkRest(norm, HAND_BACK_PREFIXES);
    }

    private static Verdict checkRest(String norm, List<String> prefixes) {
        for (String p : prefixes) {
            // "/api/" also covers "/api" itself.
            if (norm.startsWith(p) || (norm + "/").equals(p)) return Verdict.HAND_BACK;
        }
        String last = norm.substring(norm.lastIndexOf('/') + 1);
        if (FILE.matcher(last).find()) return Verdict.HAND_BACK;
        return Verdict.LOAD;
    }

    /** P1913: the address "Continue with Google" leaves the app for (Supabase's authorize address, naming Google). */
    static boolean isGoogleSignIn(String scheme, String encodedPath, String encodedQuery) {
        return "https".equals(scheme) && "/auth/v1/authorize".equals(encodedPath) && encodedQuery != null
            && Arrays.asList(encodedQuery.split("&")).contains("provider=google");
    }

    /** True when the query names the parameter (any value; the name decoded, any letter case), as URLSearchParams reads it. */
    static boolean hasParam(String encodedQuery, String name) {
        if (encodedQuery == null) return false;
        for (String pair : encodedQuery.split("&")) {
            String key = decode(pair.contains("=") ? pair.substring(0, pair.indexOf('=')) : pair);
            if (key != null && key.equalsIgnoreCase(name)) return true;
        }
        return false;
    }

    /**
     * Which browser a hand-back goes to: the one the sending browser names, else the launch's android-app referrer,
     * else the default; each only if it is a browser. Null means none is confirmed: ask with Android's chooser, never pick.
     */
    static String pickBrowser(java.util.Set<String> browsers, String namedBySender, String referrer, String defaultPkg) {
        if (namedBySender != null && browsers.contains(namedBySender)) return namedBySender;
        if (referrer != null && referrer.startsWith("android-app://")) {
            String pkg = referrer.substring("android-app://".length()).split("/", 2)[0];
            if (browsers.contains(pkg)) return pkg;
        }
        if (defaultPkg != null && browsers.contains(defaultPkg)) return defaultPkg;
        return null;
    }

    /** The comparison form described above, or null when the path is refused. */
    static String normalise(String encodedPath) {
        if (encodedPath == null || encodedPath.isEmpty()) return "/";
        if (encodedPath.indexOf('\\') >= 0 || REFUSED.matcher(encodedPath).find()) return null;
        // Any other "%" must start a valid escape.
        if (encodedPath.replaceAll(ESCAPE.pattern(), "").indexOf('%') >= 0) return null;
        String decoded = decode(encodedPath);
        if (decoded == null) return null;
        for (int i = 0; i < decoded.length(); i++) {
            if (decoded.charAt(i) < 0x20 || decoded.charAt(i) == 0x7f) return null;
        }
        return "/" + String.join("/", resolve(decoded.split("/", -1), false)).toLowerCase(Locale.ROOT);
    }

    /**
     * The path the app loads: dot segments resolved (encoded dots included), other escapes kept as they were,
     * so the WebView is never asked for a path it would rewrite on its own. Null when refused.
     */
    static String loadPath(String encodedPath) {
        if (normalise(encodedPath) == null) return null;
        if (encodedPath == null || encodedPath.isEmpty()) return "/";
        boolean trailing = encodedPath.length() > 1 && encodedPath.endsWith("/");
        String out = "/" + String.join("/", resolve(encodedPath.split("/", -1), true));
        return trailing && out.length() > 1 ? out + "/" : out;
    }

    private static List<String> resolve(String[] segments, boolean encoded) {
        List<String> out = new ArrayList<>();
        for (String seg : segments) {
            String plain = encoded ? seg.replaceAll("(?i)%2e", ".") : seg;
            if (seg.isEmpty() || ".".equals(plain)) continue;
            if ("..".equals(plain)) {
                if (!out.isEmpty()) out.remove(out.size() - 1);
                continue;
            }
            out.add(seg);
        }
        return out;
    }

    /** UTF-8 percent-decoding; null when an escape is malformed or the bytes are not valid UTF-8. */
    private static String decode(String s) {
        if (s.replaceAll(ESCAPE.pattern(), "").indexOf('%') >= 0) return null;
        java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '%') {
                bytes.write(Integer.parseInt(s.substring(i + 1, i + 3), 16));
                i += 2;
            } else if (c < 0x80) {
                bytes.write(c);
            } else {
                byte[] b = String.valueOf(c).getBytes(java.nio.charset.StandardCharsets.UTF_8);
                bytes.write(b, 0, b.length);
            }
        }
        try {
            return java.nio.charset.StandardCharsets.UTF_8.newDecoder()
                .decode(java.nio.ByteBuffer.wrap(bytes.toByteArray())).toString();
        } catch (java.nio.charset.CharacterCodingException e) {
            return null;
        }
    }
}

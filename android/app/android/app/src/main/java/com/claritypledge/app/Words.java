package com.claritypledge.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * P1945 A10: the app's own words (the ring, the notices, the Retry screen) in the language the page shows. The page says which
 * with StoreShell.setLanguage; until it has, and for a language the app has no words in, they are English.
 *
 * Not Android's per-app language setting: that also changes the language the page's browser reports, and the page reads it to
 * guess a language for a person who has chosen none.
 */
final class Words {
    private static final String PREFS = "words";
    private static final String P_LANGUAGE = "language";
    private static final String ENGLISH = "en";
    /** A language, then an optional script or region: "ru", "fil", "zh-Hans". */
    private static final Pattern TAG = Pattern.compile("[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2})?");

    private Words() {}

    static boolean isTag(String tag) {
        return tag != null && TAG.matcher(tag).matches();
    }

    /** Keeps the language of the page. True when it is another one than before. */
    static boolean setLanguage(Context c, String tag) {
        if (!isTag(tag) || tag.equals(language(c))) return false;
        prefs(c).edit().putString(P_LANGUAGE, tag).apply();
        return true;
    }

    static String language(Context c) {
        String kept = prefs(c).getString(P_LANGUAGE, ENGLISH);
        return isTag(kept) ? kept : ENGLISH;
    }

    /** One word or sentence. Every text of the app is read through here (src/tests/p1945-android-words.test.ts). */
    static String of(Context c, int id, Object... values) {
        Configuration conf = new Configuration(c.getResources().getConfiguration());
        conf.setLocale(Locale.forLanguageTag(language(c)));
        Context own = c.createConfigurationContext(conf);
        // Without values the text is shown as it is: getString(id, values) would read a "%" in it as a place for one, and stop the app.
        return values.length == 0 ? own.getString(id) : own.getString(id, values);
    }

    /** Who calls, or "Someone" for a person without a name: put in where it is shown, so it is in the language of that moment. */
    static String caller(Context c, String name) {
        return name == null || name.trim().isEmpty() ? of(c, R.string.someone) : name.trim();
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}

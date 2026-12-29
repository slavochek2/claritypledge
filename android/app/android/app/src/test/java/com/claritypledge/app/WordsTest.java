package com.claritypledge.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** P1945: only a language tag as the page writes them is kept; the page is the only caller, and the value names a resource folder. */
public class WordsTest {
    @Test
    public void takesTheTagsThePageSends() {
        for (String tag : new String[] { "en", "ru", "id", "fil", "zh-Hans", "pt-BR" }) assertTrue(tag, Words.isTag(tag));
    }

    @Test
    public void refusesAnythingElse() {
        for (String tag : new String[] { null, "", "e", "EN", "en_US", "en-", "../en", "english", "zh-Hans-", "ru\n" }) assertFalse(String.valueOf(tag), Words.isTag(tag));
    }
}

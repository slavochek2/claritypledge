package com.claritypledge.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** P1910: the window opens by itself only where Android can open it on the way out (Android 12, API 31, and newer). */
public class CallViewTest {
    @Test
    public void floatsFromAndroid12On() {
        assertFalse(CallView.versionFloats(26));
        assertFalse(CallView.versionFloats(30));
        assertTrue(CallView.versionFloats(31));
        assertTrue(CallView.versionFloats(36));
    }
}

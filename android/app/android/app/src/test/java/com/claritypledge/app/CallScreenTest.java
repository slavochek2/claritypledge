package com.claritypledge.app;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/** P1943: a caller without a picture shows the same letters on the locked phone as on the page (getInitials). */
public class CallScreenTest {
    @Test
    public void initialsFollowThePage() {
        assertEquals("AL", CallScreen.initials("Ana Lima"));
        assertEquals("AL", CallScreen.initials("  ana maria   lima "));
        assertEquals("S", CallScreen.initials("Someone"));
        assertEquals("?", CallScreen.initials("  "));
        assertEquals("?", CallScreen.initials(null));
    }

    @Test
    public void aLetterOutsideTheBasicPlaneStaysWhole() {
        assertEquals("😀B", CallScreen.initials("😀 b"));
    }
}

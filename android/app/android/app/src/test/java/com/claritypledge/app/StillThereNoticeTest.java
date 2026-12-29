package com.claritypledge.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.app.NotificationManager;
import android.media.AudioManager;
import org.junit.Test;

/** P1965: what the page may ask for, when the second alert comes, and when the page may stay quiet. */
public class StillThereNoticeTest {
    @Test
    public void takesOneToSixHundredSeconds() {
        assertTrue(StillThereNotice.validSeconds(1));
        assertTrue(StillThereNotice.validSeconds(120));
        assertTrue(StillThereNotice.validSeconds(600));
        assertFalse(StillThereNotice.validSeconds(0));
        assertFalse(StillThereNotice.validSeconds(-1));
        assertFalse(StillThereNotice.validSeconds(601));
        assertFalse("missing, or not a whole number", StillThereNotice.validSeconds(null));
    }

    @Test
    public void alertsAgainWhenThirtySecondsAreLeft() {
        assertEquals(90_000, StillThereNotice.secondAlertDelayMs(120));
        assertEquals(1_000, StillThereNotice.secondAlertDelayMs(31));
        assertEquals(570_000, StillThereNotice.secondAlertDelayMs(600));
        assertEquals(-1, StillThereNotice.secondAlertDelayMs(30));
        assertEquals(-1, StillThereNotice.secondAlertDelayMs(1));
    }

    @Test
    public void soundsOnlyOutsideACallAndOnAChannelThatStillHasASound() {
        assertTrue(StillThereNotice.sounds(false, NotificationManager.IMPORTANCE_HIGH, true));
        assertTrue(StillThereNotice.sounds(false, NotificationManager.IMPORTANCE_DEFAULT, true));
        assertFalse(StillThereNotice.sounds(false, NotificationManager.IMPORTANCE_LOW, true));
        assertFalse(StillThereNotice.sounds(false, NotificationManager.IMPORTANCE_HIGH, false));
        assertFalse(StillThereNotice.sounds(true, NotificationManager.IMPORTANCE_HIGH, true));
        assertTrue(StillThereNotice.duringCall(AudioManager.MODE_IN_COMMUNICATION));
        assertTrue(StillThereNotice.duringCall(AudioManager.MODE_IN_CALL));
        assertFalse(StillThereNotice.duringCall(AudioManager.MODE_NORMAL));
    }
}

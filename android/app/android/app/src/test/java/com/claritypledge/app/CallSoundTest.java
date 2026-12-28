package com.claritypledge.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import org.junit.Test;

/** P1942: which Android device is which entry of the call's lists. */
public class CallSoundTest {
    @Test
    public void bothHalvesOfABluetoothHeadsetAreOneOutput() {
        assertEquals(CallSound.HEADSET, CallSound.outputId(AudioDeviceInfo.TYPE_BLUETOOTH_SCO));
        assertEquals(CallSound.HEADSET, CallSound.outputId(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP));
    }

    @Test
    public void aUsbReceiverIsAMicrophoneAndNeverAnOutput() {
        assertEquals(CallSound.USB, CallSound.inputId(AudioDeviceInfo.TYPE_USB_DEVICE));
        assertNull(CallSound.outputId(AudioDeviceInfo.TYPE_USB_DEVICE));
    }

    @Test
    public void anotherAppsCallHoldsTheSplitUntilItEnds() {
        assertTrue(CallSound.otherCall(AudioManager.MODE_IN_CALL, false, false));
        assertTrue(CallSound.otherCall(AudioManager.MODE_IN_COMMUNICATION, false, true));
        assertTrue(CallSound.otherCall(AudioManager.MODE_IN_COMMUNICATION, true, false));
        assertFalse(CallSound.otherCall(AudioManager.MODE_NORMAL, true, true));
    }

    @Test
    public void ourOwnWayOutOfTheSplitAndARingAreNotAnotherCall() {
        assertFalse(CallSound.otherCall(AudioManager.MODE_IN_COMMUNICATION, false, false));
        assertFalse(CallSound.otherCall(AudioManager.MODE_RINGTONE, false, true));
    }

    @Test
    public void thePhonesMicrophoneIsNotGivenWhileAnotherOneRecords() {
        assertFalse(CallSound.isWanted(true, CallSound.PHONE, CallSound.USB));
        assertTrue(CallSound.isWanted(true, CallSound.USB, CallSound.USB));
        assertTrue(CallSound.isWanted(true, null, CallSound.USB));
        assertTrue(CallSound.isWanted(false, null, CallSound.HEADSET));
    }

    @Test
    public void everyOutputAsksForTheRouteThatReadsBackAsIt() {
        for (String id : new String[] { CallSound.HEADSET, CallSound.WIRED, CallSound.SPEAKER, CallSound.EARPIECE }) {
            assertEquals(id, CallSound.outputOfRoute(CallSound.routeOf(id)));
        }
    }
}

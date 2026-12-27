package com.claritypledge.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import android.media.AudioDeviceInfo;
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
    public void everyOutputAsksForTheRouteThatReadsBackAsIt() {
        for (String id : new String[] { CallSound.HEADSET, CallSound.WIRED, CallSound.SPEAKER, CallSound.EARPIECE }) {
            assertEquals(id, CallSound.outputOfRoute(CallSound.routeOf(id)));
        }
    }
}

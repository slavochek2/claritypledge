package com.claritypledge.app;

import android.telecom.CallAudioState;
import android.telecom.Connection;
import android.telecom.DisconnectCause;
import android.util.Log;

/**
 * P1738 Solution 6: the Clarity call as Telecom sees it. Answering a phone call makes Telecom hold this one: the page
 * then turns its microphone and sound off and stays in the room. Ending the phone call un-holds it: both come back.
 * Ending the call from the system (rare for a self-managed call) is passed to the page as a hang-up.
 */
final class CallConnection extends Connection {
    private static volatile CallConnection current;

    CallConnection() {
        setConnectionProperties(PROPERTY_SELF_MANAGED);
        setConnectionCapabilities(CAPABILITY_HOLD | CAPABILITY_SUPPORT_HOLD | CAPABILITY_MUTE);
        setAudioModeIsVoip(true);
        current = this;
    }

    static CallConnection current() { return current; }

    /** The page's call ended: tell Telecom, so the next phone call is not seen as competing with it. */
    static void endCurrent() {
        CallConnection c = current;
        current = null;
        if (c == null) return;
        c.setDisconnected(new DisconnectCause(DisconnectCause.LOCAL));
        c.destroy();
    }

    /** P1942: the route moved, by us or by Android. */
    @Override
    @SuppressWarnings("deprecation")
    public void onCallAudioStateChanged(CallAudioState state) {
        CallSound s = CallSound.current();
        if (s != null) s.changed();
    }

    @Override
    public void onHold() {
        setOnHold();
        Log.i(CallRing.TAG, "telecom: hold");
        StoreShellPlugin.emitCallHold(true);
    }

    @Override
    public void onUnhold() {
        setActive();
        Log.i(CallRing.TAG, "telecom: resume");
        StoreShellPlugin.emitCallHold(false);
    }

    @Override
    public void onDisconnect() {
        Log.i(CallRing.TAG, "telecom: disconnect");
        StoreShellPlugin.emitCallEndedBySystem();
        if (current == this) current = null;
        setDisconnected(new DisconnectCause(DisconnectCause.LOCAL));
        destroy();
    }

    @Override
    public void onAbort() {
        onDisconnect();
    }
}

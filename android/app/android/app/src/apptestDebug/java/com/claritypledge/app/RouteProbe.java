package com.claritypledge.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.media.AudioRecordingConfiguration;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.telecom.CallAudioState;
import android.util.Log;
import java.util.List;

/**
 * P1942 Part 0: asks for a call-sound route and logs what Android then reports. Driven over adb:
 *   am broadcast -n com.claritypledge.app.test/com.claritypledge.app.RouteProbe --es do report
 *   ... --es do telecom --ei route 2     (CallAudioState: 1 earpiece, 2 Bluetooth, 4 wired or USB, 8 speaker)
 *   ... --es do device --ei type 7       (AudioDeviceInfo type: 1 earpiece, 2 speaker, 7 Bluetooth call, 26 BLE headset)
 *   ... --es do clear
 *   ... --es do leave                    (takes the call out of Telecom; the call itself goes on in the page)
 * Each request is reported at once and again after 1, 3 and 8 seconds, so a route taken back shows.
 * In the test app's debug build only. Nothing in the app calls it.
 */
public class RouteProbe extends BroadcastReceiver {
    private static final String TAG = "RouteProbe";

    @Override
    public void onReceive(Context c, Intent i) {
        Context app = c.getApplicationContext();
        AudioManager am = app.getSystemService(AudioManager.class);
        String what = i.getStringExtra("do");
        report(am, "before " + what);
        if ("telecom".equals(what)) telecom(i.getIntExtra("route", 0));
        else if ("device".equals(what)) device(am, i.getIntExtra("type", 0));
        else if ("clear".equals(what) && Build.VERSION.SDK_INT >= 31) am.clearCommunicationDevice();
        else if ("leave".equals(what)) CallConnection.endCurrent();
        else return;
        Handler h = new Handler(Looper.getMainLooper());
        for (int s : new int[] { 0, 1, 3, 8 }) h.postDelayed(() -> report(am, what + " +" + s + "s"), s * 1000L);
    }

    @SuppressWarnings("deprecation") // the newer endpoint call needs a list only a callback in CallConnection receives
    private static void telecom(int route) {
        CallConnection call = CallConnection.current();
        if (call == null) { Log.i(TAG, "REFUSED telecom: no call in Telecom"); return; }
        call.setAudioRoute(route);
        Log.i(TAG, "ASKED telecom route=" + route);
    }

    private static void device(AudioManager am, int type) {
        if (Build.VERSION.SDK_INT < 31) { Log.i(TAG, "REFUSED device: Android 12 needed"); return; }
        for (AudioDeviceInfo d : am.getAvailableCommunicationDevices()) {
            if (d.getType() != type) continue;
            Log.i(TAG, "ASKED device " + name(d) + " accepted=" + am.setCommunicationDevice(d));
            return;
        }
        Log.i(TAG, "REFUSED device: type " + type + " is not available");
    }

    @SuppressWarnings("deprecation")
    private static void report(AudioManager am, String when) {
        StringBuilder b = new StringBuilder("REPORT [").append(when).append("] mode=").append(am.getMode());
        CallConnection call = CallConnection.current();
        CallAudioState t = call == null ? null : call.getCallAudioState();
        b.append(" | telecom=").append(call == null ? "no call" : t == null ? "no state"
            : CallAudioState.audioRouteToString(t.getRoute()) + " of " + CallAudioState.audioRouteToString(t.getSupportedRouteMask()));
        if (Build.VERSION.SDK_INT >= 31) {
            b.append(" | output=").append(name(am.getCommunicationDevice())).append(" | choices=");
            for (AudioDeviceInfo d : am.getAvailableCommunicationDevices()) b.append(name(d)).append(' ');
        }
        List<AudioRecordingConfiguration> recs = am.getActiveRecordingConfigurations();
        b.append("| recording=").append(recs.isEmpty() ? "none" : "");
        for (AudioRecordingConfiguration r : recs) {
            b.append(name(r.getAudioDevice())).append(" source=").append(r.getClientAudioSource());
            if (Build.VERSION.SDK_INT >= 29) b.append(" silenced=").append(r.isClientSilenced());
            b.append(' ');
        }
        Log.i(TAG, b.toString());
        StringBuilder all = new StringBuilder("DEVICES in:");
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_INPUTS)) all.append(' ').append(name(d));
        all.append(" | out:");
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) all.append(' ').append(name(d));
        Log.i(TAG, all.toString());
    }

    private static String name(AudioDeviceInfo d) {
        return d == null ? "unknown" : "{type " + d.getType() + " #" + d.getId() + " \"" + d.getProductName() + "\"}";
    }
}

package com.claritypledge.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.media.AudioRecordingConfiguration;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.telecom.CallAudioState;
import android.telecom.Connection;
import android.util.Log;
import androidx.annotation.RequiresApi;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.util.List;
import java.util.function.Consumer;
import java.util.function.Supplier;
import java.util.function.ToIntFunction;

/**
 * P1942: where a call's sound plays, and which microphone it records, as Android reports them, and changing it by hand.
 * Nothing changes until the person picks. Android 12 and newer, while a call runs; otherwise there is no state.
 *
 * Android's calling system (Telecom) gives a call ONE device for both directions: the headset's sound comes with the
 * headset's microphone. Measured on a Galaxy S22 Ultra, 2026-12-27. So the headset with any other microphone (`split`)
 * takes the call out of Telecom, and its sound plays there as media. The page must first open its microphone without voice
 * processing, or the web view asks for the headset's microphone again. Telecom no longer holds such a call for another
 * one, so the audio mode is watched instead.
 *
 * Main thread only.
 */
final class CallSound {
    static final String HEADSET = "headset";
    static final String WIRED = "wired";
    static final String USB = "usb";
    static final String SPEAKER = "speaker";
    static final String EARPIECE = "earpiece";
    static final String PHONE = "phone";

    private static final int STEP_MS = 300;
    private static final int STEPS = 20;
    private static final int ASK_EVERY = 5;
    /** Readings in a row that must agree: the web view took a route back after 1 to 3 seconds in the trial. */
    private static final int STEADY = 6;
    private static final int MAX_CLEARS = 20;

    private static CallSound live;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Context app;
    private final AudioManager am;
    private boolean split;
    private boolean held;
    /** The last choice was reached; false while one is under way. */
    private boolean settled;
    private int clears;
    private int asked;
    private int nextAsk;
    private int otherMic;
    private Runnable unwatch = () -> {};
    private final Runnable tell = () -> { if (live == this) StoreShellPlugin.emitCallSound(state()); };

    private CallSound(Context c) {
        app = c.getApplicationContext();
        am = app.getSystemService(AudioManager.class);
    }

    static void callStarted(Context c) {
        callStopped();
        if (Build.VERSION.SDK_INT < 31) return;
        live = new CallSound(c);
        live.watch();
        live.changed();
    }

    static void callStopped() {
        CallSound s = live;
        live = null;
        if (s == null) return;
        s.asked++;
        s.unwatch.run();
        s.main.removeCallbacks(s.tell);
        if (s.held) StoreShellPlugin.emitCallHold(false); // nothing is left to say it later
    }

    static CallSound current() { return live; }

    /** The call is deliberately outside Telecom now. */
    static boolean isSplit() { return live != null && live.split; }

    /** Told to the page a moment later: one plug or route change arrives as several events. */
    void changed() {
        main.removeCallbacks(tell);
        main.postDelayed(tell, 200);
    }

    @RequiresApi(31)
    private void watch() {
        AudioDeviceCallback devices = new AudioDeviceCallback() {
            @Override public void onAudioDevicesAdded(AudioDeviceInfo[] d) { changed(); }
            @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] d) { changed(); }
        };
        AudioManager.AudioRecordingCallback recording = new AudioManager.AudioRecordingCallback() {
            @Override public void onRecordingConfigChanged(List<AudioRecordingConfiguration> configs) { changed(); }
        };
        AudioManager.OnModeChangedListener mode = this::modeChanged;
        AudioManager.OnCommunicationDeviceChangedListener route = d -> {
            if (split && !held && d != null && HEADSET.equals(inputId(d.getType())) && clears++ < MAX_CLEARS) am.clearCommunicationDevice();
            changed();
        };
        am.registerAudioDeviceCallback(devices, main);
        am.registerAudioRecordingCallback(recording, main);
        am.addOnModeChangedListener(app.getMainExecutor(), mode);
        am.addOnCommunicationDeviceChangedListener(app.getMainExecutor(), route);
        unwatch = () -> {
            am.unregisterAudioDeviceCallback(devices);
            am.unregisterAudioRecordingCallback(recording);
            am.removeOnModeChangedListener(mode);
            am.removeOnCommunicationDeviceChangedListener(route);
        };
    }

    /** Outside Telecom another call holds the Clarity call through this: answered it is held, ended it comes back. */
    private void modeChanged(int mode) {
        boolean other = otherCall(mode, held, split && settled && recordsRaw());
        if (live == this && other != held && (split || held)) {
            held = other;
            Log.i(CallRing.TAG, "split sound: another call " + (held ? "answered, hold" : "ended, resume"));
            StoreShellPlugin.emitCallHold(held);
        }
        changed();
    }

    /**
     * Whether another app's call has the phone. A phone call has a mode of its own. A WhatsApp call uses the one our web view
     * uses too, when it opens its processed microphone on the way out of the split; the raw one is closed by then. So that
     * mode counts only while the split still records raw, and, once held, until the mode is gone.
     */
    static boolean otherCall(int mode, boolean held, boolean splitRecording) {
        return mode == AudioManager.MODE_IN_CALL || (mode == AudioManager.MODE_IN_COMMUNICATION && (held || splitRecording));
    }

    private boolean recordsRaw() {
        for (AudioRecordingConfiguration r : am.getActiveRecordingConfigurations()) {
            if (r.getClientAudioSource() == MediaRecorder.AudioSource.MIC) return true;
        }
        return false;
    }

    /**
     * Moves the call. Answers true once Android has reported the asked devices for a while, false when it never did.
     * `wantMic`: the microphone picked for the split, null for any but the headset's. Android chooses which one a raw
     * recording gets (a plugged-in one before the phone's own), so it can only be checked.
     */
    @RequiresApi(31)
    void choose(String output, boolean wantSplit, String wantMic, Consumer<Boolean> done) {
        int mine = ++asked;
        CallConnection c = CallConnection.current();
        // Taken out of Telecom while Telecom holds it, the call would never be told that the hold ended.
        boolean onHold = held || (c != null && c.getState() == Connection.STATE_HOLDING);
        if (onHold || (wantSplit && !HEADSET.equals(output)) || nameOf(output) == null) { done.accept(false); return; }
        split = wantSplit;
        settled = false;
        clears = 0;
        nextAsk = 0;
        otherMic = 0;
        if (split) CallConnection.endCurrent();
        else OngoingCallService.placeInTelecom(app);
        step(mine, output, wantMic, 0, 0, done);
    }

    @RequiresApi(31)
    private void step(int mine, String output, String wantMic, int n, int steady, Consumer<Boolean> done) {
        if (mine != asked) { done.accept(false); return; } // the call ended, or a later choice took over
        String mic = mic();
        boolean reached = output.equals(output()) && (!split || !HEADSET.equals(mic));
        boolean right = reached && isWanted(split, wantMic, mic);
        if (!reached) ask(output, n);
        int now = right ? steady + 1 : 0;
        otherMic = reached && !right ? otherMic + 1 : 0;
        if (now >= STEADY || otherMic >= STEADY || n >= STEPS) {
            settled = reached;
            if (now < STEADY) Log.w(CallRing.TAG, "sound: refused " + output + (split ? " split" : "") + ", is " + output() + " mic " + mic + " mode " + am.getMode());
            modeChanged(am.getMode()); // another call may have been answered during the move
            done.accept(now >= STEADY);
            return;
        }
        main.postDelayed(() -> step(mine, output, wantMic, n + 1, now, done), STEP_MS);
    }

    static boolean isWanted(boolean split, String wantMic, String mic) {
        return !split || wantMic == null || wantMic.equals(mic);
    }

    @RequiresApi(31)
    @SuppressWarnings("deprecation") // the newer endpoint call reports nothing this does not
    private void ask(String output, int n) {
        // The web view asks for the headset itself when it opens the microphone, and that request outlives the move into
        // Telecom: seen on the S22 Ultra, Telecom then stayed on the earpiece whatever it was asked.
        if (split || !HEADSET.equals(output)) am.clearCommunicationDevice();
        if (split) return;
        CallConnection c = CallConnection.current();
        if (c == null || c.getCallAudioState() == null || n < nextAsk) return;
        c.setAudioRoute(routeOf(output));
        nextAsk = n + ASK_EVERY; // a new request while the last one is under way starts the move over
    }

    JSObject state() {
        JSObject o = new JSObject();
        o.put("split", split);
        o.put("output", output());
        o.put("mic", mic());
        JSArray outputs = new JSArray();
        for (String id : new String[] { HEADSET, WIRED, SPEAKER, EARPIECE }) add(outputs, id, nameOf(id));
        o.put("outputs", outputs);
        JSArray mics = new JSArray();
        for (String id : new String[] { HEADSET, USB, WIRED, PHONE }) add(mics, id, micName(id));
        o.put("mics", mics);
        return o;
    }

    /** The name is empty for the phone's own parts: the page names those. */
    private static void add(JSArray list, String id, String name) {
        if (name == null) return;
        JSObject d = new JSObject();
        d.put("id", id);
        d.put("name", SPEAKER.equals(id) || EARPIECE.equals(id) || PHONE.equals(id) ? "" : name);
        list.put(d);
    }

    /** The output in use as Android reports it; null when it does not say. */
    @SuppressWarnings("deprecation")
    private String output() {
        if (split && held) return nameOf(HEADSET) != null ? HEADSET : null; // the other call moves the sound meanwhile
        CallConnection c = CallConnection.current();
        CallAudioState t = c == null ? null : c.getCallAudioState();
        if (t != null) return outputOfRoute(t.getRoute());
        if (split && Build.VERSION.SDK_INT >= 33) {
            for (AudioDeviceInfo d : am.getAudioDevicesForAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).build())) {
                return outputId(d.getType());
            }
            return null;
        }
        if (split) return nameOf(HEADSET) != null ? HEADSET : nameOf(WIRED) != null ? WIRED : SPEAKER; // where media plays
        AudioDeviceInfo d = Build.VERSION.SDK_INT >= 31 ? am.getCommunicationDevice() : null;
        return d == null ? null : outputId(d.getType());
    }

    /** The microphone the call records from; null when nothing records. Recordings of other kinds are other apps'. */
    private String mic() {
        String id = null;
        for (AudioRecordingConfiguration r : am.getActiveRecordingConfigurations()) {
            boolean raw = r.getClientAudioSource() == MediaRecorder.AudioSource.MIC;
            if (!raw && (held || r.getClientAudioSource() != MediaRecorder.AudioSource.VOICE_COMMUNICATION)) continue;
            id = micOf(r::getAudioDevice, AudioDeviceInfo::getType, id);
        }
        return id;
    }

    /**
     * One recording's microphone; `before` when it has none. Asked for ONCE: Android answers live, and null for a microphone
     * that has just gone, so a second read after a null check crashed the app in a call (P1960).
     */
    static <D> String micOf(Supplier<D> device, ToIntFunction<D> type, String before) {
        D d = device.get();
        return d == null ? before : inputId(type.applyAsInt(d));
    }

    private String nameOf(String output) {
        String media = null;
        boolean wired = false;
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            String id = outputId(d.getType());
            wired |= WIRED.equals(id);
            if (!output.equals(id)) continue;
            String name = String.valueOf(d.getProductName());
            if (d.getType() != AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) media = name; // the call half carries the same name
            else if (media == null) media = name;
        }
        return EARPIECE.equals(output) && wired ? null : media; // Android offers the plugged headset in its place
    }

    private String micName(String id) {
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_INPUTS)) {
            if (id.equals(inputId(d.getType()))) return String.valueOf(d.getProductName());
        }
        return null;
    }

    static String outputId(int type) {
        switch (type) {
            case AudioDeviceInfo.TYPE_BLUETOOTH_SCO:
            case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP:
            case AudioDeviceInfo.TYPE_BLE_HEADSET:
            case AudioDeviceInfo.TYPE_BLE_SPEAKER:
            case AudioDeviceInfo.TYPE_HEARING_AID: return HEADSET;
            case AudioDeviceInfo.TYPE_WIRED_HEADSET:
            case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:
            case AudioDeviceInfo.TYPE_USB_HEADSET: return WIRED;
            case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER: return SPEAKER;
            case AudioDeviceInfo.TYPE_BUILTIN_EARPIECE: return EARPIECE;
            default: return null; // for example a USB receiver or a cable: not offered as a place to listen
        }
    }

    static String inputId(int type) {
        switch (type) {
            case AudioDeviceInfo.TYPE_BLUETOOTH_SCO:
            case AudioDeviceInfo.TYPE_BLE_HEADSET: return HEADSET;
            case AudioDeviceInfo.TYPE_USB_DEVICE: return USB;
            case AudioDeviceInfo.TYPE_WIRED_HEADSET:
            case AudioDeviceInfo.TYPE_USB_HEADSET: return WIRED;
            case AudioDeviceInfo.TYPE_BUILTIN_MIC: return PHONE;
            default: return null;
        }
    }

    static int routeOf(String output) {
        switch (output) {
            case HEADSET: return CallAudioState.ROUTE_BLUETOOTH;
            case WIRED: return CallAudioState.ROUTE_WIRED_HEADSET;
            case EARPIECE: return CallAudioState.ROUTE_EARPIECE;
            default: return CallAudioState.ROUTE_SPEAKER;
        }
    }

    static String outputOfRoute(int route) {
        switch (route) {
            case CallAudioState.ROUTE_BLUETOOTH: return HEADSET;
            case CallAudioState.ROUTE_WIRED_HEADSET: return WIRED;
            case CallAudioState.ROUTE_EARPIECE: return EARPIECE;
            case CallAudioState.ROUTE_SPEAKER: return SPEAKER;
            default: return null;
        }
    }
}

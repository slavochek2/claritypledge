/**
 * P1965: the page asks the app for the "Are you still there?" notification by name, and reads its answer. The app's side
 * of those names, and the places where it takes the notification away by itself, are read from the Java here.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const JAVA = 'android/app/android/app/src/main/java/com/claritypledge/app';
const read = (name: string) => readFileSync(resolve(process.cwd(), JAVA, name), 'utf8');
/** From a method's signature to the next closing brace at its own depth. */
const body = (source: string, signature: string) => {
  const start = source.indexOf(signature);
  expect(start, signature).toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error(`no end: ${signature}`);
};

const plugin = read('StoreShellPlugin.java');
const notice = read('StillThereNotice.java');
const main = read('MainActivity.java');
const callView = read('CallView.java');

describe('P1965 the still-there notification of the app', () => {
  it('is a request of the trusted page only, named setStillThere', () => {
    expect(plugin).toMatch(/@PluginMethod\s+public void setStillThere\(PluginCall call\) \{\s+whenTrusted\(call,/);
  });

  it('reads "on" and "secondsLeft", and answers "shown" and "sound"', () => {
    const method = body(plugin, 'public void setStillThere(PluginCall call)');
    expect(method).toContain('call.getBoolean("on", false)');
    expect(method).toContain('call.getInt("secondsLeft")');
    expect(method).toContain('call.reject("secondsLeft")');
    expect(method).toContain('call.getBoolean("quiet", false)');
    expect(method).toContain('r.put("shown", result.shown)');
    expect(method).toContain('r.put("sound", result.sound)');
  });

  it('the first alert can be left out, both are silent when Android would not sound them, and the phone stays awake until the end of the answer time', () => {
    expect(body(notice, 'private static Notification build(')).toContain('.setSilent(quiet)');
    expect(body(notice, 'private static synchronized void alertAgain(')).toContain('build(c, left, !sound)');
    expect(body(notice, 'static synchronized Result show(')).toContain('build(c, left, quiet || !sound)');
    expect(body(notice, 'static synchronized Result show(')).toContain('stayAwake(c, secondsLeft * 1000L)');
    expect(body(notice, 'private static void stayAwake(')).toContain('awake.acquire(ms)');
    expect(body(notice, 'static synchronized void clear(')).toContain('awake.release()');
  });

  it('a press only brings the app back: it never asks for a chat to be opened', () => {
    expect(notice).toContain('.setAction(Intent.ACTION_MAIN)');
    expect(notice).not.toMatch(/MainActivity\.ACTION_|EXTRA_CONV/);
  });

  it('goes when the call service stops, unless that was the late end of another call', () => {
    const stop = body(read('OngoingCallService.java'), 'static void stop(Context c, String conv)');
    expect(stop.indexOf('CallView.callStopped()')).toBeGreaterThan(stop.indexOf('return;'));
    expect(body(callView, 'static void callStopped()')).toContain('v.forget()');
    expect(body(callView, 'void forget()')).toContain('StillThereNotice.clear(activity)');
  });

  it('goes when a page starts loading, cannot be reached, or goes with the activity', () => {
    expect(body(main, 'public void onPageStarted(')).toContain('callView.forget()');
    expect(body(main, 'public void onReceivedSslError(')).toContain('callView.forget()');
    expect(body(main, 'private void showUnreachable(')).toContain('callView.forget()');
    expect(body(main, 'public void onDestroy()')).toContain('StillThereNotice.clear(this)');
  });

  it('goes when another person signs in, and its channel is renamed with the others', () => {
    expect(body(plugin, 'public void setAccount(PluginCall call)')).toContain('StillThereNotice.clear(getContext())');
    expect(body(plugin, 'public void setLanguage(PluginCall call)')).toContain('StillThereNotice.ensureChannel(getContext())');
  });
});

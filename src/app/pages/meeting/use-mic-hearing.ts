/**
 * @file use-mic-hearing.ts
 * @description P1857 D105: the microphone before the call, really open, so the page's button shows on only while the browser
 * gives sound, and its dots move when you speak, as in the call. Opened only where the browser was already asked and said yes
 * (use-mic-question.ts), through the tab's one microphone owner; nothing is recorded or sent. `release` is synchronous: the
 * page calls it before the call opens the microphone itself.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { acquireMic, onMicSwitch } from '@/lib/audio/mic-owner';
import { levelFromTimeDomain } from '@/lib/audio/audio-level';

const LOOK_MS = 100;
/** A voice, not a quiet room (audio-level.ts, 0 to 1). */
const VOICE = 0.06;
/** The dots go on over the short gaps between words. */
const HOLD_MS = 500;

/** Null: the browser will not give one (too many already open, or not at this microphone's sample rate). */
function listenIn(stream: MediaStream): { ctx: AudioContext; analyser: AnalyserNode } | null {
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  let ctx: AudioContext | null = null;
  try {
    ctx = new AC();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(analyser);
    return { ctx, analyser };
  } catch {
    void ctx?.close().catch(() => undefined);
    return null;
  }
}

/** Tells when a voice begins and ends; returns what stops it. A browser that will not run sound before a press on the page
 *  starts at the first one; where it gives no way to listen in, the microphone works and its dots stay still. */
function watchVoice(stream: MediaStream, onVoice: (speaking: boolean) => void): () => void {
  const heard = listenIn(stream);
  if (!heard) return () => undefined;
  const { ctx, analyser } = heard;
  const data = new Uint8Array(analyser.fftSize);
  let heardAt = -Infinity;
  const timer = setInterval(() => {
    analyser.getByteTimeDomainData(data);
    if (levelFromTimeDomain(data) > VOICE) heardAt = Date.now();
    onVoice(Date.now() - heardAt < HOLD_MS);
  }, LOOK_MS);
  const wake = () => { if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined); };
  wake();
  document.addEventListener('pointerdown', wake);
  document.addEventListener('keydown', wake);
  return () => {
    clearInterval(timer);
    document.removeEventListener('pointerdown', wake);
    document.removeEventListener('keydown', wake);
    void ctx.close().catch(() => undefined);
  };
}

/** `on`: the person wants it on and the browser allows it. `onError`: it could not be opened after all, or (null) it went away. */
export function useMicHearing(on: boolean, onError: (e: unknown) => void) {
  const [live, setLive] = useState(false);
  const [failed, setFailed] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const end = useRef<(() => void) | null>(null);
  /** Which opening is wanted; a later one, an end or `release` makes it stale. */
  const turn = useRef(0);
  const onFail = useRef(onError);
  onFail.current = onError;

  const letGo = useCallback(() => {
    end.current?.();
    end.current = null;
    setLive(false);
    setSpeaking(false);
  }, []);

  useEffect(() => {
    if (!on) return;
    const mine = (turn.current += 1);
    const wanted = () => mine === turn.current;
    setFailed(false);
    const hear = (stream: MediaStream) => {
      letGo();
      const lost = () => { letGo(); setFailed(true); onFail.current(null); }; // unplugged, or taken away: a stop of our own fires no 'ended'
      const tracks = stream.getTracks();
      tracks.forEach((t) => t.addEventListener?.('ended', lost));
      const unwatch = watchVoice(stream, setSpeaking);
      end.current = () => {
        unwatch();
        tracks.forEach((t) => { t.removeEventListener?.('ended', lost); t.stop(); });
      };
      setLive(true);
    };
    acquireMic().then(
      (stream) => (wanted() ? hear(stream) : stream.getTracks().forEach((t) => t.stop())),
      (e: unknown) => {
        if (!wanted()) return;
        onFail.current(e);
        setFailed(true);
      },
    );
    const unfollow = onMicSwitch((take) => {
      if (!end.current) return true;
      hear(take());
      return true;
    });
    return () => {
      turn.current += 1;
      unfollow();
      letGo();
    };
  }, [on, attempt, letGo]);

  /** Now, an opening still under way included: the call takes the microphone. */
  const release = useCallback(() => {
    turn.current += 1;
    letGo();
  }, [letGo]);
  const again = useCallback(() => setAttempt((n) => n + 1), []);
  return { live, failed: on && failed, speaking, release, again };
}

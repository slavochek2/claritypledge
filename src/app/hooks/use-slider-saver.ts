/**
 * @file use-slider-saver.ts
 * @description P1950: the saver of your own slider (slider-saver.ts) in React.
 */
import { useEffect, useRef, useState } from 'react';
import { t } from '@lingui/core/macro';
import { toast } from 'sonner';
import { shownError } from '@/i18n/shown-error';
import { updateListeningSlider, type ListeningRound } from '@/app/data/call-listening-game';
import { createSliderSaver, type SliderSaver, type UnsavedSlider } from './slider-saver';

/** One saver for as long as the caller is mounted. */
export function useSliderSaver(inCall: boolean, onSaved: (round: ListeningRound) => void): SliderSaver {
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const [saver] = useState(() => createSliderSaver({
    send: (roundId, value) => updateListeningSlider(roundId, value),
    onSaved: (round) => onSavedRef.current(round),
    onRefused: (words) => { if (words) toast.error(shownError(words, t`Could not update slider`)); },
    inCall,
  }));
  useEffect(() => saver.start(), [saver]);
  return saver;
}

/** Your number on screen: the one not stored yet, else the server's. Plain state, not useSyncExternalStore: that one
 *  renders ahead of the round's own update, and the old number would show for a moment when a save lands. */
export function useOwnSlider(saver: SliderSaver, roundId: string, serverValue: number): { value: number; failing: boolean } {
  const [unsaved, setUnsaved] = useState<UnsavedSlider | null>(saver.get);
  useEffect(() => {
    const read = () => setUnsaved(saver.get());
    read();
    return saver.subscribe(read);
  }, [saver]);
  return unsaved?.roundId === roundId ? { value: unsaved.value, failing: unsaved.failing } : { value: serverValue, failing: false };
}

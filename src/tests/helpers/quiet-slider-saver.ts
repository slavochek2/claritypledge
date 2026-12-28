import { createSliderSaver, type SliderSaver } from '@/app/hooks/slider-saver';

/** P1950: a slider saver whose saves never get an answer, for views where saving is not the subject. */
export const quietSliderSaver = (): SliderSaver =>
  createSliderSaver({ send: () => new Promise(() => undefined), onSaved: () => undefined, onRefused: () => undefined, inCall: true });

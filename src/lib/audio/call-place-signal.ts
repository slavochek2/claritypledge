/**
 * @file call-place-signal.ts
 * @description P1908: where this tab's call is right now, for the recorder: a breakout room's id, the call's own id for its main
 * room, or null (no call here, or on the way from one room to another). Each live piece says it when its whole audio came from
 * one place, so Clarify pressed in a room never reads words said in another. Like call-mute-signal.ts, it keeps the call
 * and the recorder from importing each other.
 */
let here: string | null = null;

export function setCallPlace(place: string | null): void {
  here = place;
}

export const callPlace = (): string | null => here;

/**
 * The place of the last `count` samples, from what was noted as they arrived. Counted in samples, never by a clock: after an
 * interruption the recorder still holds sound from before it.
 */
export class PlaceTrack {
  /** Each place, from which sample on. */
  private marks: { from: number; place: string | null }[] = [];

  /** `total`: the samples received before this block. */
  note(total: number, place: string | null): void {
    if (this.marks.at(-1)?.place !== place) this.marks.push({ from: total, place });
  }

  /** Null when the samples came from more than one place, or from none that is known. Forgets what is older. */
  of(count: number, total: number): string | null {
    const first = total - count;
    while (this.marks.length > 1 && this.marks[1].from <= first) this.marks.shift();
    return this.marks.length === 1 ? this.marks[0].place : null;
  }
}

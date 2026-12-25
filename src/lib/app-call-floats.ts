/**
 * @file app-call-floats.ts
 * @description P1910: the off switch of the Android app's floating call window. False, and the page never tells the app that
 * a call may float, for everyone and without an app release. It takes a website push; a page already open keeps the old
 * setting until it is loaded again.
 */
export const CALL_FLOATS_IN_APP: boolean = true;

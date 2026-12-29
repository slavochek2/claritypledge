import { afterEach, describe, expect, it } from 'vitest';
import { i18n } from '@lingui/core';
import { generateMessageId } from '@lingui/message-utils/generateMessageId';
import { CANVAS_SENTENCES, canvasSaid, withoutCanvas } from '@/app/data/canvas-words';
import { LINK_NO_LABEL, LINK_YES_LABEL } from '@/app/pages/chat/canvas-link-confirm';
import { PAGE_BUTTONS, WORDS } from '../../supabase/functions/_shared/canvas-reply-table';

const english = CANVAS_SENTENCES.map((s) => s.message ?? '');
const owned = Object.values(WORDS).filter((w): w is Exclude<typeof w, (d: string) => string> => typeof w === 'string').flatMap((w) => (w as string).split('\n'));
const aboutFiles = owned.map(withoutCanvas);

describe("P1945 the canvas agent's fixed sentences", () => {
  afterEach(() => i18n.loadAndActivate({ locale: 'en', messages: {} }));

  it("lists every sentence of the server's table, and none it does not say", () => {
    expect(owned.length).toBeGreaterThan(30);
    expect(owned.filter((w) => !english.includes(w))).toEqual([]);
    expect(english.filter((w) => !owned.includes(w) && !aboutFiles.includes(w))).toEqual([]);
  });

  it("shows the server's English labels on the page buttons", () => {
    expect([LINK_YES_LABEL, LINK_NO_LABEL]).toEqual([PAGE_BUTTONS.yes.label, PAGE_BUTTONS.no.label]);
  });

  it('is English on an English screen, and line by line in the language on screen', () => {
    const reply = `${WORDS.redirectPage('example.org')}\n${WORDS.pageQuestion}`;
    expect(canvasSaid(reply)).toBe(reply);
    i18n.loadAndActivate({ locale: 'de', messages: {
      [generateMessageId(WORDS.pageQuestion)]: 'Ist das dein Unternehmen?',
      [generateMessageId('I could only read a redirect page from {site}.')]: ['Ich konnte nur eine Weiterleitung von ', ['site'], ' lesen.'],
    } });
    expect(canvasSaid(reply)).toBe('Ich konnte nur eine Weiterleitung von example.org lesen.\nIst das dein Unternehmen?');
    expect(canvasSaid('Something the owner is told once.')).toBe('Something the owner is told once.');
  });
});

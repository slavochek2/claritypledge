/**
 * @file canvas-words.ts
 * @description P1945 A4: the fixed sentences of the canvas agent, said in the reader's language. The server owns them in English
 * (supabase/functions/_shared/canvas-reply-table.ts) and stores them in the thread; this is the same list for the translators.
 * src/tests/p1945-i18n-canvas-words.test.ts fails when the two lists differ.
 */
import { msg, t } from '@lingui/core/macro';
import { i18n } from '@/i18n/i18n';
import { SOURCE_LANGUAGE } from '@/i18n/languages';

export const CANVAS_SENTENCES = [
  msg`Nothing changed on the canvas.`,
  msg`Who do you sell to, and what do you sell?`,
  msg`I could not draft a canvas from that. Nothing changed on the canvas. Who do you sell to, and what do you sell?`,
  msg`I could not tie what I found to your own words. Nothing changed on the canvas. Tell me in your own words who you sell to and what you sell.`,
  msg`There was nothing from you to read, so nothing changed on the canvas. Send a few lines about your business, or upload a file.`,
  msg`My answer came back garbled, so nothing changed on the canvas. Try again.`,
  msg`I got no answer back, so nothing changed on the canvas. Try again.`,
  msg`The writing service would not answer that one, so nothing changed on the canvas. Say it in other words and send it again.`,
  msg`Your canvas and message together are more than I can read in one go. Nothing changed on the canvas. Send a shorter message.`,
  msg`That took too long, so nothing changed on the canvas. Try again.`,
  msg`The writing service is limited right now, so nothing changed on the canvas. Try again in a few minutes.`,
  msg`The writing service had a problem, so nothing changed on the canvas. Try again in a few minutes.`,
  msg`I could not reach the writing service, so nothing changed on the canvas. Try again in a minute.`,
  msg`I could not save that draft, so nothing changed on the canvas. Try again.`,
  msg`Something went wrong on my side, so nothing changed on the canvas. Try again.`,
  msg`I could not save that just now, so nothing changed on the canvas. Please try again.`,
  msg`I could not look up your choice just now, so nothing changed on the canvas. Reply with your pick again.`,
  msg`The canvas changed while I was applying your pick, so nothing changed. Reply with your pick again.`,
  msg`I cannot read that kind of file. Nothing changed on the canvas. Try a PDF, a Word document, a deck, an image or a text file.`,
  msg`I found no text in that file. Nothing changed on the canvas. Try another copy, or paste the text here.`,
  msg`That file is over 8 MB. Nothing changed on the canvas. Send a smaller file.`,
  msg`Reading that file took too long. Nothing changed on the canvas. Send it again.`,
  msg`The reading service is limited right now. Nothing changed on the canvas. Send the file again in a few minutes.`,
  msg`I could not read the file because the reading service had a problem. Nothing changed on the canvas. Send the file again.`,
  msg`This draft already holds 10 files. Nothing changed on the canvas. Start a new draft to add more.`,
  msg`I could not save that file. Nothing changed on the canvas. Send the file again.`,
  msg`I could not add that file to this draft. Nothing changed on the canvas. Send the file again.`,
  msg`Something went wrong reading that file. Nothing changed on the canvas. Send the file again.`,
  msg`That did not finish, so nothing changed on the canvas. Try again.`,
  msg`I could not make out that voice note, so nothing changed on the canvas. Record it again or type it.`,
  msg`That other canvas is no longer offered, so nothing changed.`,
  msg`I could not start that a moment ago. Try again.`,
  msg`Still preparing that. It will run when it is ready.`,
  msg`Send the file again.`,
  msg`Record it again or type it.`,
  msg`That cannot be tried again. Send your message again.`,
  msg`Is this your business?`,
  msg`That question is no longer open, so nothing changed on the canvas. Tell me what you want to change on the canvas.`,
  // the same about a file, where no canvas is involved (Clarify)
  msg`I cannot read that kind of file. Try a PDF, a Word document, a deck, an image or a text file.`,
  msg`I found no text in that file. Try another copy, or paste the text here.`,
  msg`That file is over 8 MB. Send a smaller file.`,
  msg`Reading that file took too long. Send it again.`,
  msg`The reading service is limited right now. Send the file again in a few minutes.`,
  msg`I could not read the file because the reading service had a problem. Send the file again.`,
  msg`This draft already holds 10 files. Start a new draft to add more.`,
  msg`I could not save that file. Send the file again.`,
  msg`I could not add that file to this draft. Send the file again.`,
  msg`Something went wrong reading that file. Send the file again.`,
];

const byEnglish = new Map(CANVAS_SENTENCES.map((s) => [s.message ?? '', s]));

function line(english: string): string {
  const known = byEnglish.get(english.trim());
  if (known) return i18n._(known);
  const site = /^I could only read a redirect page from (\S+)\.$/.exec(english.trim())?.[1];
  return site ? t`I could only read a redirect page from ${site}.` : english;
}

/** What the agent said, line by line: a fixed sentence in the reader's language, anything else as it is. */
export const canvasSaid = (english: string): string =>
  i18n.locale === SOURCE_LANGUAGE ? english : english.split('\n').map(line).join('\n');

export const withoutCanvas = (english: string): string => english.replace(' Nothing changed on the canvas.', ''); // i18n-ignore: cut from the English

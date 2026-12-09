/**
 * @file use-add-people.ts
 * @description P1820 §5: what Add people has chosen, and the Add press. People are added one at a time in the order
 * chosen, then the emails are invited. Whoever went through leaves the selection (a person then shows "In meeting");
 * each refusal stays as one line. Every person refusal reads the same, so a block is never told apart; a request that
 * failed on the way says to try again. The admin, always refused, is never offered (hidden).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { addMeetingPerson, getMeetingMemberIds, getNeverAddedIds } from '@/app/data/meeting-people-service';
import { sendMeetingInvite } from '@/app/data/meeting-service';
import type { ChatPerson } from '@/app/data/chat-service';
import { INVITE_MESSAGES, addedText, cantAddText, couldntAddText, invitedText } from './meeting-copy';
import { meetingInfoChanged } from './use-meeting-info';

export const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface AddNote { key: string; text: string; ok: boolean }

/** Adds each chosen person in turn: ok and member count as added; anything else stays chosen with its line. */
async function addPeopleInTurn(conversationId: string, people: ChatPerson[]) {
  const notes: AddNote[] = [];
  const added: string[] = [];
  const left: ChatPerson[] = [];
  for (const p of people) {
    let r: Awaited<ReturnType<typeof addMeetingPerson>> | 'failed';
    try {
      r = await addMeetingPerson(conversationId, p.id);
    } catch {
      r = 'failed';
    }
    if (r === 'ok' || r === 'member') {
      added.push(p.id);
      notes.push({ key: p.id, text: addedText(p.name), ok: true });
    } else {
      left.push(p);
      notes.push({ key: p.id, text: r === 'failed' ? couldntAddText(p.name) : cantAddText(p.name), ok: false });
    }
  }
  return { added, left, notes };
}

/** Sends each chosen email the P1748 invite; an unsent one stays chosen with its P1748 message. */
async function inviteEmails(conversationId: string, emails: string[]) {
  const notes: AddNote[] = [];
  const left: string[] = [];
  for (const e of emails) {
    let r: Awaited<ReturnType<typeof sendMeetingInvite>>;
    try {
      r = await sendMeetingInvite(conversationId, e);
    } catch {
      r = 'failed';
    }
    if (r === 'sent') notes.push({ key: e, text: invitedText(e), ok: true });
    else {
      left.push(e);
      notes.push({ key: e, text: `${e}: ${INVITE_MESSAGES[r]}`, ok: false });
    }
  }
  return { left, notes };
}

export function useAddPeople(conversationId: string) {
  const [members, setMembers] = useState<Set<string>>(new Set());
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [people, setPeople] = useState<ChatPerson[]>([]);
  const [emails, setEmails] = useState<string[]>([]);
  const [notes, setNotes] = useState<AddNote[]>([]);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    // A failed read only loses the "In meeting" marks: adding someone already in answers 'member', taken as done.
    getMeetingMemberIds(conversationId).then((ids) => alive.current && setMembers(new Set(ids)), () => {});
    getNeverAddedIds().then((ids) => alive.current && setHidden(new Set(ids)), () => {});
    return () => {
      alive.current = false;
    };
  }, [conversationId]);

  const togglePerson = useCallback((p: ChatPerson) => {
    setPeople((cur) => (cur.some((x) => x.id === p.id) ? cur.filter((x) => x.id !== p.id) : [...cur, p]));
  }, []);
  const toggleEmail = useCallback((email: string) => {
    const e = email.trim().toLowerCase();
    setEmails((cur) => (cur.includes(e) ? cur.filter((x) => x !== e) : [...cur, e]));
  }, []);

  /** done: everything chosen went through; notes: one line per result. */
  const add = useCallback(async (): Promise<{ done: boolean; notes: AddNote[] }> => {
    if (busy) return { done: false, notes: [] };
    setBusy(true);
    setNotes([]);
    const { added, left: leftPeople, notes: personNotes } = await addPeopleInTurn(conversationId, people);
    const { left: leftEmails, notes: emailNotes } = await inviteEmails(conversationId, emails);
    const out = [...personNotes, ...emailNotes];
    if (!alive.current) return { done: false, notes: out };
    if (added.length) {
      setMembers((cur) => new Set([...cur, ...added]));
      meetingInfoChanged(conversationId); // the member count others read
    }
    setPeople(leftPeople);
    setEmails(leftEmails);
    setNotes(out);
    setBusy(false);
    return { done: leftPeople.length === 0 && leftEmails.length === 0, notes: out };
  }, [busy, conversationId, emails, people]);

  return { members, hidden, people, emails, notes, busy, togglePerson, toggleEmail, add };
}

/**
 * @file use-add-topic.ts
 * @description The "Suggest a topic" dialog's state and submit, shared by /topics and the P1389
 * close. Each draws its own form.
 */
import { useState } from 'react';
import { useAuth } from '@/auth';
import { addTopic } from '@/app/data/topic-voting';

/** Pulls the first https link out of the comment box; the rest stays the comment. */
function splitNoteAndLink(text: string): { note: string; link: string } {
  const m = text.match(/https:\/\/\S+/);
  if (!m) return { note: text.trim(), link: '' };
  return { note: text.replace(m[0], '').replace(/\s+/g, ' ').trim(), link: m[0] };
}

export function useAddTopic(onAdded: () => Promise<void>) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [extra, setExtra] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [status, setStatus] = useState<'idle' | 'empty' | 'long' | 'sending' | 'limit' | 'error'>('idle');

  const close = (next: boolean) => {
    setOpen(next);
    if (!next) setStatus('idle');
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (status === 'sending') return;
    if (title.trim().length < 3) return setStatus('empty');
    const { note, link } = splitNoteAndLink(extra);
    if (note.length > 240) return setStatus('long');
    setStatus('sending');
    const result = await addTopic({ title: title.trim(), note, link, anonymous }).catch(() => 'error' as const);
    if (result === 'ok') {
      setTitle('');
      setExtra('');
      setAnonymous(false);
      setStatus('idle');
      setOpen(false);
      await onAdded();
    } else {
      setStatus(result);
    }
  };

  return {
    user, open, setOpen, title, setTitle, extra, setExtra, anonymous, setAnonymous, status, setStatus, close, submit,
  };
}

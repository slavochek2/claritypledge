/** P1812: a chat's phone alert is closed after its read succeeded, and stays when the read failed. */
import { beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ markRead: vi.fn(), close: vi.fn(async () => undefined) }));
vi.mock('@/app/data/chat-service', () => ({ markRead: h.markRead }));
vi.mock('@/lib/web-push-registration', () => ({ closeChatNotices: h.close }));
import { markReadAndClear } from '@/app/pages/chat/mark-read';

beforeEach(() => { h.markRead.mockReset(); h.close.mockClear(); });

it('closes the alert after a successful read', async () => {
  h.markRead.mockResolvedValue(undefined);
  await markReadAndClear('c1', 'm9');
  expect(h.markRead).toHaveBeenCalledWith('c1', { throughMessageId: 'm9' });
  expect(h.close).toHaveBeenCalledWith('c1');
});
it('a failed read is passed on and leaves the alert', async () => {
  h.markRead.mockRejectedValue(new Error('down'));
  await expect(markReadAndClear('c1')).rejects.toThrow('down');
  expect(h.close).not.toHaveBeenCalled();
});

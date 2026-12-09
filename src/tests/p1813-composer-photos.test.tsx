/**
 * P1813: the attach menu and staged photos in the real Composer, driven by the real stager hook. The image pipeline and the upload
 * (preparePhoto / sendPhotos) are stubbed; everything a person sees (menu, tiles, notices, Retry, Send) is real.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const resync = vi.fn();
vi.mock('@/app/pages/chat/chat-state', () => ({ useChat: () => ({ resync }) }));

const prepare = vi.fn();
const send = vi.fn();
vi.mock('@/app/data/chat-media-service', async (importActual) => ({
  ...(await importActual<typeof import('@/app/data/chat-media-service')>()),
  preparePhoto: (...a: unknown[]) => prepare(...a),
  sendPhotos: (...a: unknown[]) => send(...a),
}));

import { Composer } from '@/app/pages/chat/Composer';
import { usePhotoStager } from '@/app/pages/chat/use-photo-stager';
import { MediaError, TOO_MANY_MESSAGE } from '@/app/data/chat-media-service';
import { WAIT_FOR_SEND_MESSAGE } from '@/app/pages/chat/use-photo-stager';
import type { MentionEntry } from '@/app/pages/chat/mention-picker';
import { composerPhotoState, sendFromComposer } from '@/app/pages/chat/composer-photos';
import type { PhotoStager } from '@/app/pages/chat/use-photo-stager';
import type { Shareable } from '@/app/data/chat-ui-helpers';

const prepared = { photo: new Blob(['p']), thumb: new Blob(['t']), width: 10, height: 10 };
const png = (n: string) => new File(['x'], `${n}.png`, { type: 'image/png' });
const onAttach = vi.fn();
const onSend = vi.fn();
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

function Harness({ withPhotos = true, privateTo = null }: { withPhotos?: boolean; privateTo?: MentionEntry | null }) {
  const photos = usePhotoStager('conv-1');
  return (
    <MemoryRouter>
      <Composer draftKey="p1813" placeholder="Message" onSend={onSend} onAttach={onAttach} photos={withPhotos ? photos : undefined} privateTo={privateTo} />
    </MemoryRouter>
  );
}
const paperclip = () => screen.getByRole('button', { name: 'Attach' });
const pick = (...names: string[]) => fireEvent.change(screen.getByTestId('photo-input'), { target: { files: names.map(png) } });
const tiles = () => screen.queryAllByTestId('staged-photo');

beforeEach(() => {
  vi.clearAllMocks();
  prepare.mockResolvedValue(prepared);
  send.mockResolvedValue({ id: 'm1' });
});

describe('P1813 attach menu', () => {
  it('without photos the paperclip opens the attach flow directly, as before', () => {
    render(<Harness withPhotos={false} />);
    fireEvent.click(paperclip());
    expect(onAttach).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('with photos the paperclip opens a menu of two groups', () => {
    render(<Harness />);
    expect(paperclip()).toHaveAttribute('aria-haspopup', 'menu');
    fireEvent.click(paperclip());
    const menu = screen.getByRole('menu');
    expect(within(menu).getByText('From your phone or computer')).toBeInTheDocument();
    expect(within(menu).getByText('From Clarity')).toBeInTheDocument();
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Photo', 'Point, story, canvas or letter']);
    expect(onAttach).not.toHaveBeenCalled();
  });

  it('"Point, story, canvas or letter" opens the old attach flow and closes the menu', () => {
    render(<Harness />);
    fireEvent.click(paperclip());
    fireEvent.click(screen.getByRole('menuitem', { name: 'Point, story, canvas or letter' }));
    expect(onAttach).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('Escape closes the menu', () => {
    render(<Harness />);
    fireEvent.click(paperclip());
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('the Photo row opens the image picker (images, several)', () => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    render(<Harness />);
    const input = screen.getByTestId('photo-input') as HTMLInputElement;
    expect(input.accept).toBe('image/*');
    expect(input.multiple).toBe(true);
    fireEvent.click(paperclip());
    fireEvent.click(screen.getByRole('menuitem', { name: 'Photo' }));
    expect(click).toHaveBeenCalled();
    click.mockRestore();
  });
});

describe('P1813 staged photos', () => {
  it('shows a tile per picked photo, each removable', async () => {
    render(<Harness />);
    pick('a', 'b');
    await flush();
    expect(tiles()).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove photo' })[0]!);
    expect(tiles()).toHaveLength(1);
  });

  it('refuses the 11th photo with the verbatim message and keeps the first 10', async () => {
    render(<Harness />);
    pick(...Array.from({ length: 11 }, (_, i) => `p${i}`));
    await flush();
    expect(tiles()).toHaveLength(10);
    expect(screen.getByRole('alert')).toHaveTextContent('You can send up to 10 photos at a time.');
    expect(TOO_MANY_MESSAGE).toBe('You can send up to 10 photos at a time.');
  });

  it('Send posts the photos with the typed caption as one message, then clears the tray', async () => {
    render(<Harness />);
    pick('a', 'b');
    await flush();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Sunset' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]![0]).toBe('conv-1');
    expect(send.mock.calls[0]![1]).toHaveLength(2);
    expect(send.mock.calls[0]![2]).toMatchObject({ body: 'Sunset' });
    await waitFor(() => expect(tiles()).toHaveLength(0));
    expect(onSend).not.toHaveBeenCalled();
    expect(resync).toHaveBeenCalled();
  });

  it('prepares picked photos one at a time, and a failed one does not stop the rest', async () => {
    const waits: ((v: unknown) => void)[] = [];
    const fails: ((e: unknown) => void)[] = [];
    prepare.mockImplementation(() => new Promise((res, rej) => { waits.push(res); fails.push(rej); }));
    render(<Harness />);
    pick('a', 'b', 'c');
    await flush();
    expect(prepare).toHaveBeenCalledTimes(1); // not three decodes at once
    fails[0]!(new Error('bad'));
    await flush();
    expect(prepare).toHaveBeenCalledTimes(2);
    waits[1]!(prepared);
    await flush();
    expect(prepare).toHaveBeenCalledTimes(3);
  });

  it('photos picked while a send runs are refused with a notice; the send completes with its own photos', async () => {
    let done: (v: unknown) => void = () => undefined;
    send.mockImplementationOnce(() => new Promise((r) => { done = r; }));
    render(<Harness />);
    pick('a');
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    pick('b');
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent(WAIT_FOR_SEND_MESSAGE);
    expect(tiles()).toHaveLength(1);
    expect(prepare).toHaveBeenCalledTimes(1);
    done({ id: 'm1' });
    await waitFor(() => expect(tiles()).toHaveLength(0));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('after a failed send, a changed photo set is a new message: Send uses a new client id and no receipt', async () => {
    send.mockRejectedValueOnce(new MediaError('failed', 503, 'Could not send your photos. Try again.', { conversationId: 'conv-1', uploadIds: ['u1'] }));
    render(<Harness />);
    pick('a');
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByRole('button', { name: 'Retry' });
    pick('b');
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1]![1]).toHaveLength(2);
    expect(send.mock.calls[1]![2].clientId).not.toBe(send.mock.calls[0]![2].clientId);
    expect(send.mock.calls[1]![2].resume).toBeUndefined();
  });

  it('a failed send of several photos offers one Retry, beside the notice', async () => {
    send.mockRejectedValueOnce(new MediaError('failed', 503, 'Could not send your photos. Try again.'));
    render(<Harness />);
    pick('a', 'b', 'c');
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByRole('button', { name: 'Retry' });
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
    expect(screen.getAllByText('Not sent')).toHaveLength(3);
  });

  it('a private ask leaves staged photos out: the words go privately, and the photos are back when it ends', async () => {
    const mirror = { id: 'mirror', label: 'Your mirror', detail: 'Only you see this', mark: null } as unknown as MentionEntry;
    const { rerender } = render(<Harness />);
    pick('a');
    await flush();
    expect(tiles()).toHaveLength(1);
    rerender(<Harness privateTo={mirror} />);
    expect(tiles()).toHaveLength(0);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Just for me' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(onSend).toHaveBeenCalledWith('Just for me', null));
    expect(send).not.toHaveBeenCalled();
    rerender(<Harness />);
    expect(tiles()).toHaveLength(1);
  });

  it('a failed send keeps the photos and the caption and offers Retry, which sends again with the same client id', async () => {
    send.mockRejectedValueOnce(new MediaError('failed', 503, 'Could not send your photos. Try again.', { conversationId: 'conv-1', uploadIds: ['u1'] }));
    render(<Harness />);
    pick('a');
    await flush();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Cap' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(tiles()).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Could not send your photos. Try again.');
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Cap');
    fireEvent.click(retry);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1]![2]).toMatchObject({ body: 'Cap', clientId: send.mock.calls[0]![2].clientId, resume: { uploadIds: ['u1'] } });
    await waitFor(() => expect(tiles()).toHaveLength(0));
  });

  it('a photo that cannot be read shows its tile as unreadable and blocks the send until removed', async () => {
    prepare.mockRejectedValueOnce(new MediaError('unsupported_format', null, "This photo's format isn't supported on this device. Try a JPEG or PNG."));
    render(<Harness />);
    pick('heic');
    await flush();
    expect(screen.getByText("Can't read")).toBeInTheDocument();
    // The notice shows at once and, with only unreadable photos, there is no Send to press.
    expect(await screen.findByRole('alert')).toHaveTextContent("This photo's format isn't supported on this device. Try a JPEG or PNG.");
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('removing an errored tile keeps the notice while another errored tile remains, and clears it after the last', async () => {
    prepare.mockRejectedValue(new MediaError('unsupported_format', null, 'Not readable.'));
    render(<Harness />);
    pick('a', 'b');
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('Not readable.');
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove photo' })[0]!);
    expect(screen.getByRole('alert')).toHaveTextContent('Not readable.');
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('P1813 staged attachment with photos', () => {
  const staged = { kind: 'story', id: 's1' } as unknown as Shareable;
  const stager = (ok: boolean) => ({ items: [{ key: 'k' }], send: vi.fn().mockResolvedValue(ok) }) as unknown as PhotoStager;

  it('sends the attachment as its own message after the photos were posted', async () => {
    const onSendFn = vi.fn();
    const photos = stager(true);
    await sendFromComposer(photos, onSendFn, 'cap', staged);
    expect(photos.send).toHaveBeenCalledWith('cap');
    expect(onSendFn).toHaveBeenCalledTimes(1);
    expect(onSendFn).toHaveBeenCalledWith(null, staged);
  });

  it('leaves the attachment staged when the photo send fails', async () => {
    const onSendFn = vi.fn();
    expect(await sendFromComposer(stager(false), onSendFn, 'cap', staged)).toBe(false);
    expect(onSendFn).not.toHaveBeenCalled();
  });
});

describe('P1813 retry after a refusal', () => {
  it.each([400, 422])('a final %i offers no Retry', async (status) => {
    send.mockRejectedValueOnce(new MediaError('failed', status, 'Could not send your photos. Try again.'));
    render(<Harness />);
    pick('a');
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('a 500 still offers Retry', async () => {
    send.mockRejectedValueOnce(new MediaError('failed', 500, 'Could not send your photos. Try again.'));
    render(<Harness />);
    pick('a');
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('an unreadable tile renders no img, only the error text', async () => {
    prepare.mockRejectedValueOnce(new MediaError('unsupported_format', null, 'nope'));
    render(<Harness />);
    pick('heic');
    await flush();
    expect(tiles()[0]?.querySelector('img')).toBeNull();
    expect(screen.getByText("Can't read")).toBeInTheDocument();
  });
});

describe('P1813 composerPhotoState', () => {
  const st = (items: Array<{ error?: string }>, extra: Partial<PhotoStager> = {}) => ({ items, busy: false, preparing: false, ...extra }) as unknown as PhotoStager;

  it('only errored items do not count as photos; one ready item does', () => {
    expect(composerPhotoState(st([{ error: 'x' }, { error: 'y' }]), undefined).hasPhotos).toBe(false);
    expect(composerPhotoState(st([{ error: 'x' }, {}]), undefined).hasPhotos).toBe(true);
  });

  it('status texts are short', () => {
    expect(composerPhotoState(st([{}], { preparing: true }), undefined).waiting).toBe('Preparing…');
    expect(composerPhotoState(st([{}], { busy: true }), undefined).waiting).toBe('Sending…');
  });
});

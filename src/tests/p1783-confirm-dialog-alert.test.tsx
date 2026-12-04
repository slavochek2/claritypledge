/**
 * P1783: the shared ConfirmDialog's `alert` option (used by the Stop question). Off, it is the dialog the other
 * screens already use; on, it is an alert dialog that starts on Cancel and cannot be dismissed while loading.
 */
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ConfirmDialog } from '@/app/components/shared/confirm-dialog';

const IDS = { dialog: 'd', cancel: 'c', confirm: 'k' };

describe('ConfirmDialog alert option', () => {
  it('off (every existing screen): a plain dialog that Escape closes, even while loading', () => {
    const onOpenChange = vi.fn();
    render(<ConfirmDialog open onOpenChange={onOpenChange} title="Delete?" onConfirm={vi.fn()} isLoading testIds={IDS} />);
    expect(screen.getByTestId('d').getAttribute('role')).toBe('dialog');
    fireEvent.keyDown(screen.getByTestId('d'), { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('on: an alert dialog, focus on Cancel, Escape closes it', () => {
    const onOpenChange = vi.fn();
    render(<ConfirmDialog open onOpenChange={onOpenChange} title="Stop?" onConfirm={vi.fn()} alert testIds={IDS} />);
    expect(screen.getByTestId('d').getAttribute('role')).toBe('alertdialog');
    expect(screen.getByTestId('d').getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(screen.getByTestId('c'));
    fireEvent.keyDown(screen.getByTestId('d'), { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('on and loading: Escape does not close it', () => {
    const onOpenChange = vi.fn();
    render(<ConfirmDialog open onOpenChange={onOpenChange} title="Stop?" onConfirm={vi.fn()} alert isLoading testIds={IDS} />);
    fireEvent.keyDown(screen.getByTestId('d'), { key: 'Escape' });
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

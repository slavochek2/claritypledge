/**
 * @file microphone-permission-dialog.tsx
 * @description P40: Dialog shown when microphone permission is denied
 *
 * Provides platform-specific instructions and escalated messaging
 * after repeated failures.
 */
import { Trans } from '@lingui/react/macro';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Mic, AlertTriangle } from 'lucide-react';

interface MicrophonePermissionDialogProps {
  open: boolean;
  error: string | null;
  attemptCount: number;
  onRetry: () => void;
  onCancel: () => void;
}

// Inline platform detection (KISS - no separate file needed)
function getPlatform(): 'ios' | 'android' | 'desktop' {
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}

export function MicrophonePermissionDialog({
  open,
  error,
  attemptCount,
  onRetry,
  onCancel,
}: MicrophonePermissionDialogProps) {
  const platform = getPlatform();
  const showEscalatedMessage = attemptCount >= 2;

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Mic className="h-5 w-5" />
            <Trans>Microphone Access Required</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>Clarity Sessions need microphone access to work.</Trans>
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">

          {error && (
            <p className="text-sm text-red-600 flex items-center gap-1">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {error}
            </p>
          )}

          {showEscalatedMessage && (
            <div className="bg-blue-50 border border-blue-200 p-3 rounded-md text-sm text-blue-800">
              <Trans><strong>Your browser may have blocked this site.</strong> You'll need to
              enable the microphone in your browser settings manually.</Trans>
            </div>
          )}

          <div className="bg-muted p-4 rounded-md text-sm space-y-2">
            <p className="font-medium"><Trans>Enable microphone in your browser:</Trans></p>
            <ul className="space-y-1 text-muted-foreground">
              {platform === 'ios' ? (
                <>
                  <li>
                    <Trans><strong>iOS Safari:</strong> Settings app → Safari → Microphone</Trans>
                  </li>
                  <li>
                    <Trans><strong>iOS Chrome:</strong> Settings app → Chrome → Microphone</Trans>
                  </li>
                  <li className="text-xs italic">
                    <Trans>Note: iOS resets permissions when you close the browser.</Trans>
                  </li>
                </>
              ) : platform === 'android' ? (
                <>
                  <li>
                    <Trans><strong>Chrome:</strong> Tap lock icon in address bar → Permissions →
                    Microphone</Trans>
                  </li>
                  <li>
                    <Trans><strong>Firefox:</strong> Tap lock icon → Edit Site Settings</Trans>
                  </li>
                </>
              ) : (
                <>
                  <li>
                    <Trans><strong>Chrome:</strong> Click lock icon in address bar → Site settings</Trans>
                  </li>
                  <li>
                    <Trans><strong>Safari:</strong> Safari menu → Settings → Websites → Microphone</Trans>
                  </li>
                  <li>
                    <Trans><strong>Firefox:</strong> Click lock icon in address bar → Permissions</Trans>
                  </li>
                </>
              )}
            </ul>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onCancel}>
            <Trans>Cancel</Trans>
          </Button>
          <Button onClick={onRetry}><Trans>Try Again</Trans></Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * @file transcription-input.tsx
 * @description Mic button with speech-to-text + text input fallback.
 * Shows real-time transcription while speaking.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useSpeechToText } from '@/hooks/useSpeechToText';
import { Mic, MicOff, Square, Edit3 } from 'lucide-react';

interface TranscriptionInputProps {
  /** Called when user confirms the transcription */
  onConfirm: (text: string) => void;
  /** Placeholder text shown when empty */
  placeholder?: string;
  /** Label shown above the input */
  label?: string;
  /** Whether input is disabled */
  disabled?: boolean;
  /** Initial text value */
  initialValue?: string;
}

/** What the microphone heard, while it records and after. */
function SpokenWords({ transcript, interim, placeholder, isListening }: { transcript: string; interim: string; placeholder: string; isListening: boolean }) {
  useLanguage();
  return (
    <div className={`min-h-[120px] p-3 rounded-md border bg-background ${isListening ? 'border-red-500 ring-2 ring-red-500/20' : 'border-input'}`}>
      {(transcript + interim).trim() ? (
        <p className="text-foreground whitespace-pre-wrap">
          {transcript}
          {interim && <span className="text-muted-foreground">{interim}</span>}
        </p>
      ) : (
        <p className="text-muted-foreground">{placeholder}</p>
      )}

      {isListening && (
        <div className="absolute top-2 right-2 flex items-center gap-1.5">
          <span className="w-2 h-2 bg-red-500 rounded-full animate-pulse" />
          <span className="text-xs text-red-500 font-medium"><Trans>Recording</Trans></span>
        </div>
      )}
    </div>
  );
}

export function TranscriptionInput({
  onConfirm,
  placeholder = t`Tap the mic to speak, or type below...`,
  label,
  disabled = false,
  initialValue = '',
}: TranscriptionInputProps) {
  useLanguage();
  const {
    transcript,
    interimTranscript,
    isListening,
    isSupported,
    error,
    startListening,
    stopListening,
    resetTranscript,
    setTranscript,
  } = useSpeechToText();

  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState(initialValue);

  // Sync transcript to edit text when not editing
  useEffect(() => {
    if (!isEditing && transcript) {
      setEditText(transcript);
    }
  }, [transcript, isEditing]);

  // Set initial value
  useEffect(() => {
    if (initialValue) {
      setEditText(initialValue);
      setTranscript(initialValue);
    }
  }, [initialValue, setTranscript]);

  const displayText = isEditing ? editText : (transcript + interimTranscript);
  const hasContent = displayText.trim().length > 0;

  const handleMicToggle = () => {
    if (isListening) {
      stopListening();
    } else {
      resetTranscript();
      setEditText('');
      startListening();
    }
  };

  const handleConfirm = () => {
    const finalText = isEditing ? editText : transcript;
    if (finalText.trim()) {
      onConfirm(finalText.trim());
    }
  };

  const handleStartEditing = () => {
    if (isListening) {
      stopListening();
    }
    setEditText(transcript || editText);
    setIsEditing(true);
  };

  const handleEditChange = (value: string) => {
    setEditText(value);
    setTranscript(value);
    setIsEditing(value.trim() !== '');
  };

  // The empty box is a text field too: typing is the only way for someone without a microphone (P1983).
  const canType = isEditing || (!isListening && !hasContent);

  return (
    <div className="space-y-4">
      {label && (
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
      )}

      {/* Transcription display / edit area */}
      <div className="relative">
        {canType ? (
          <Textarea
            aria-label={label || placeholder}
            value={editText}
            onChange={(e) => handleEditChange(e.target.value)}
            placeholder={placeholder}
            disabled={disabled}
            className="min-h-[120px] pr-10"
            autoFocus={isEditing}
          />
        ) : (
          <SpokenWords transcript={transcript} interim={interimTranscript} placeholder={placeholder} isListening={isListening} />
        )}

        {/* Edit button (only when not listening and has content) */}
        {!isListening && hasContent && !isEditing && (
          <Button
            variant="ghost"
            size="icon"
            className="absolute top-2 right-2 h-8 w-8"
            onClick={handleStartEditing}
            disabled={disabled}
            aria-label={t`Edit`}
          >
            <Edit3 className="h-4 w-4" />
          </Button>
        )}
      </div>

      {/* Error message */}
      {error && (
        <p className="text-sm text-red-600">{error}</p>
      )}

      {/* Action buttons */}
      <div className="flex items-center gap-3">
        {/* Mic button - only show if supported */}
        {isSupported && (
          <Button
            variant={isListening ? 'destructive' : 'outline'}
            size="lg"
            onClick={handleMicToggle}
            disabled={disabled || isEditing}
            className="flex-shrink-0"
          >
            {isListening ? (
              <>
                <Square className="h-4 w-4 mr-2" />
                <Trans>Stop</Trans>
              </>
            ) : (
              <>
                <Mic className="h-4 w-4 mr-2" />
                <Trans>Record</Trans>
              </>
            )}
          </Button>
        )}

        {/* Text-only fallback message */}
        {!isSupported && (
          <p className="text-sm text-muted-foreground flex items-center gap-2">
            <MicOff className="h-4 w-4" />
            <Trans>Voice not supported — type your message</Trans>
          </p>
        )}

        {/* Done editing button */}
        {isEditing && isSupported && (
          <Button
            variant="outline"
            onClick={() => setIsEditing(false)}
            disabled={disabled}
          >
            <Trans>Done Editing</Trans>
          </Button>
        )}

        {/* Confirm button */}
        <Button
          onClick={handleConfirm}
          disabled={disabled || !hasContent || isListening}
          className="flex-1"
          size="lg"
        >
          <Trans>Confirm</Trans>
        </Button>
      </div>
    </div>
  );
}

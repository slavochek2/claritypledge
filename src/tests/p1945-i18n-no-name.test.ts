import { afterEach, describe, expect, it } from 'vitest';
import { i18n } from '@lingui/core';
import { generateMessageId } from '@lingui/message-utils/generateMessageId';
import { isStandIn } from '@/i18n/no-name';

describe('P1945 a stand-in for a missing name', () => {
  afterEach(() => i18n.loadAndActivate({ locale: 'en', messages: {} }));

  it('is known in English and in the language on screen, and only for the words asked about', () => {
    expect(isStandIn('Unknown', 'Unknown')).toBe(true);
    expect(isStandIn('Anonymous', 'Unknown')).toBe(false);
    expect(isStandIn('Ana', 'Unknown', 'Anonymous', 'Someone')).toBe(false);
    i18n.loadAndActivate({ locale: 'de', messages: { [generateMessageId('Unknown')]: 'Unbekannt' } });
    expect(isStandIn('Unbekannt', 'Unknown')).toBe(true);
    expect(isStandIn('Unknown', 'Unknown')).toBe(true);
  });
});

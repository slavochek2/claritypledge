import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { PrivacyPolicyPage } from '@/app/pages/privacy-policy-page';

// P1738 D17: the address given to Google Play opens at the deletion section.
describe('p1738 privacy policy deletion link', () => {
  const scrolled: string[] = [];
  beforeEach(() => {
    scrolled.length = 0;
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) { scrolled.push(this.id); });
  });
  const open = (path: string) =>
    render(<HelmetProvider><MemoryRouter initialEntries={[path]}><PrivacyPolicyPage /></MemoryRouter></HelmetProvider>);

  it('scrolls to the section named in the link', () => {
    const { container } = open('/privacy-policy#delete-your-account');
    expect(container.querySelector('h2#delete-your-account')).not.toBeNull();
    expect(scrolled).toEqual(['delete-your-account']);
  });
  it('does not scroll without a section', () => {
    open('/privacy-policy');
    expect(scrolled).toEqual([]);
  });
});

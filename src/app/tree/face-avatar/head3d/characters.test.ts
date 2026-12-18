import { describe, expect, it } from 'vitest';
import { CHARACTER_LIST } from '../avatar-list';
import { CHARACTERS, type CharacterId } from './characters';

const ids = Object.keys(CHARACTERS) as CharacterId[];

describe('characters', () => {
  it('every character has a label', () => {
    for (const id of ids) expect(CHARACTERS[id].label.trim().length, id).toBeGreaterThan(0);
  });

  it('no two labels are equal, ignoring case', () => {
    const labels = ids.map((id) => CHARACTERS[id].label.toLowerCase());
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('no label names a character from somebody else\'s story', () => {
    for (const id of ids) {
      const label = CHARACTERS[id].label.toLowerCase();
      for (const banned of ['winnie', 'pooh', 'cheshire', 'pinocchio']) expect(label, id).not.toContain(banned);
    }
  });
});

describe('CHARACTER_LIST', () => {
  it('lists every key of CHARACTERS exactly once', () => {
    expect(CHARACTER_LIST.map((c) => c.id).sort()).toEqual([...ids].sort());
  });

  it('carries each character\'s own label', () => {
    for (const { id, label } of CHARACTER_LIST) expect(label).toBe(CHARACTERS[id].label);
  });
});

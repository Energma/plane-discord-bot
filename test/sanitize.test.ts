import { describe, expect, it } from 'vitest';
import { block, escapeMentions, inline, truncate } from '../src/notify/sanitize.ts';

describe('escapeMentions', () => {
  it('breaks @everyone and @here', () => {
    expect(escapeMentions('hi @everyone and @HERE')).toBe('hi @​everyone and @​HERE');
  });

  it('breaks user, role and channel mentions', () => {
    const out = escapeMentions(
      '<@123456789012345678> <@!123456789012345678> <@&123456789012345678> <#123456789012345678>',
    );
    expect(out).not.toMatch(/<@!?\d|<@&\d|<#\d/);
    expect(out).toContain('123456789012345678');
  });

  it('leaves ordinary text and e-mail addresses alone', () => {
    expect(escapeMentions('mail ana@example.com about <b>')).toBe('mail ana@example.com about <b>');
  });
});

describe('truncate', () => {
  it('keeps short text and marks cut text with an ellipsis', () => {
    expect(truncate('short', 10)).toBe('short');
    const cut = truncate('a'.repeat(50), 10);
    expect(Array.from(cut)).toHaveLength(10);
    expect(cut.endsWith('…')).toBe(true);
  });

  it('never splits an emoji', () => {
    const cut = truncate('😀'.repeat(10), 5);
    expect(Array.from(cut)).toEqual(['😀', '😀', '😀', '😀', '…']);
  });
});

describe('inline / block', () => {
  it('inline collapses newlines', () => {
    expect(inline('a\n\n b\tc', 50)).toBe('a b c');
  });

  it('block keeps paragraphs but no long runs of blank lines', () => {
    expect(block('a\n\n\n\n\nb', 50)).toBe('a\n\nb');
  });
});

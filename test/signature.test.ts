import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { verifyPlaneSignature } from '../src/plane/signature.ts';
import { sign } from './helpers.ts';

const signed = JSON.parse(
  readFileSync(new URL('./fixtures/signed-by-python.json', import.meta.url), 'utf8'),
) as {
  secret: string;
  signature: string;
  body: string;
};

describe('verifyPlaneSignature', () => {
  it('accepts a body signed exactly the way Plane signs it (Python json.dumps + hmac)', () => {
    expect(verifyPlaneSignature(Buffer.from(signed.body, 'utf8'), signed.signature, signed.secret)).toBe(
      true,
    );
  });

  it('rejects the same payload re-serialized by JavaScript, so we must verify raw bytes', () => {
    const reserialized = JSON.stringify(JSON.parse(signed.body));
    expect(reserialized).not.toBe(signed.body);
    expect(verifyPlaneSignature(Buffer.from(reserialized), signed.signature, signed.secret)).toBe(false);
  });

  it('rejects another workspace secret', () => {
    expect(verifyPlaneSignature(Buffer.from(signed.body), signed.signature, 'other-secret')).toBe(false);
  });

  it('rejects a tampered body', () => {
    const tampered = signed.body.replace('"high"', '"low"');
    expect(verifyPlaneSignature(Buffer.from(tampered), signed.signature, signed.secret)).toBe(false);
  });

  it('rejects missing, short or non-hex signatures without throwing', () => {
    const body = Buffer.from('{}');
    expect(verifyPlaneSignature(body, undefined, 's')).toBe(false);
    expect(verifyPlaneSignature(body, '', 's')).toBe(false);
    expect(verifyPlaneSignature(body, 'abc', 's')).toBe(false);
    expect(verifyPlaneSignature(body, 'z'.repeat(64), 's')).toBe(false);
  });

  it('accepts upper-case hex', () => {
    const body = Buffer.from('{"a": 1}');
    expect(verifyPlaneSignature(body, sign(body, 's').toUpperCase(), 's')).toBe(true);
  });
});

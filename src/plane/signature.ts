import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Check Plane's `X-Plane-Signature`: hex HMAC-SHA256 of the request body with the webhook's
 * secret (plane/bgtasks/webhook_task.py). Plane signs `json.dumps(payload)` and sends the body
 * through requests' `json=`, which serializes identically, so the raw bytes are what was signed.
 * Never verify a re-serialized object: key order and spacing would differ.
 */
export function verifyPlaneSignature(
  rawBody: Buffer,
  signature: string | undefined,
  secret: string,
): boolean {
  if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  const given = Buffer.from(signature, 'hex');
  // timingSafeEqual so response timing never leaks how many leading bytes matched.
  return given.length === expected.length && timingSafeEqual(given, expected);
}

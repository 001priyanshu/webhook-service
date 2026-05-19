import crypto from 'node:crypto';

/**
 * Stripe-style signature:
 *   header value: "t=<unix-seconds>,v1=<hex-hmac-sha256>"
 *   signed string: "{timestamp}.{raw-body}"
 *
 * Subscribers verify by:
 *   1. Parsing t and v1 from the header
 *   2. Recomputing HMAC-SHA256(secret, t + "." + raw-body)
 *   3. Comparing via timing-safe equals
 *   4. Rejecting if |now - t| > tolerance (prevents replay)
 */
export function sign(secret: string, timestampSec: number, rawBody: string): string {
  const signedPayload = `${timestampSec}.${rawBody}`;
  const v1 = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');
  return `t=${timestampSec},v1=${v1}`;
}

export interface VerifyOptions {
  toleranceSec?: number;
}

export function verify(
  secret: string,
  header: string,
  rawBody: string,
  opts: VerifyOptions = {},
): boolean {
  const tolerance = opts.toleranceSec ?? 300;
  const parsed = parseHeader(header);
  if (!parsed) return false;
  const { t, v1 } = parsed;

  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - t) > tolerance) return false;

  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  // timing-safe compare
  try {
    return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(v1, 'hex'));
  } catch {
    return false;
  }
}

function parseHeader(header: string): { t: number; v1: string } | null {
  const parts = header.split(',').map((p) => p.trim());
  let t: number | null = null;
  let v1: string | null = null;
  for (const part of parts) {
    const [k, v] = part.split('=');
    if (k === 't') t = parseInt(v, 10);
    else if (k === 'v1') v1 = v;
  }
  if (t === null || Number.isNaN(t) || !v1) return null;
  return { t, v1 };
}

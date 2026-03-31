import { createHash } from 'crypto';

export function md5Fingerprint(buffer: Buffer): string {
  return createHash('md5').update(buffer).digest('hex');
}

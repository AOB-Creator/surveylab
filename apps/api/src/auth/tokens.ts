import { createHash, randomBytes } from 'node:crypto';

/** A random URL-safe token for emails and refresh cookies. */
export const newToken = (): string => randomBytes(32).toString('base64url');

/** Tokens are stored only as SHA-256 hashes. */
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

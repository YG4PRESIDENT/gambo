import 'server-only';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { z } from '@gambo/core/validation';

const credentialsSchema = z.object({ key: z.string().min(1).max(1024), secret: z.string().min(1).max(4096), passphrase: z.string().min(1).max(1024) }).strict();
export type L2Credentials = z.infer<typeof credentialsSchema>;
export type CredentialBinding = { ownerId: string; walletId: string };
function keyFromEnvironment(): Buffer {
  const value = process.env.GAMBO_CREDENTIALS_ENCRYPTION_KEY;
  if (!value || !/^[A-Za-z0-9+/]{43}=$/.test(value)) throw new Error('Credential encryption is not configured.');
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32) throw new Error('Credential encryption is not configured.');
  return key;
}
function aad(binding: CredentialBinding): Buffer {
  return Buffer.from(JSON.stringify(['gambo-l2', 2, z.uuid().parse(binding.ownerId), z.uuid().parse(binding.walletId), 137]));
}
/** Server-only L2 API credentials. This API does not accept EOA keys. Never log inputs/output. */
export function encryptL2Credentials(raw: L2Credentials, binding: CredentialBinding): string {
  const credentials = credentialsSchema.parse(raw);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFromEnvironment(), iv);
  cipher.setAAD(aad(binding));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(credentials), 'utf8'), cipher.final()]);
  return ['v2', iv.toString('hex'), cipher.getAuthTag().toString('hex'), encrypted.toString('hex')].join('.');
}
export function decryptL2Credentials(ciphertext: string, binding: CredentialBinding): L2Credentials {
  try {
    if (ciphertext.length > 20_000) throw new Error();
    const parts = ciphertext.split('.');
    const [version, iv, tag, data] = parts;
    if (parts.length !== 4 || version !== 'v2' || !/^[\da-f]{24}$/.test(iv!) || !/^[\da-f]{32}$/.test(tag!) || !/^(?:[\da-f]{2})+$/.test(data!)) throw new Error();
    const decipher = createDecipheriv('aes-256-gcm', keyFromEnvironment(), Buffer.from(iv!, 'hex'));
    decipher.setAAD(aad(binding));
    decipher.setAuthTag(Buffer.from(tag!, 'hex'));
    return credentialsSchema.parse(JSON.parse(Buffer.concat([decipher.update(Buffer.from(data!, 'hex')), decipher.final()]).toString('utf8')));
  } catch { throw new Error('Trading credentials are unavailable; secure account recovery is required.'); }
}

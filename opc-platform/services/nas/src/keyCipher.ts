import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { configureSecretCipher } from '@opc/core/security/keyCipher';

let key: Buffer | undefined;

export function configureKey(hex: string): void {
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('BUDDY_MASTER_KEY 必须是 32 字节随机密钥的 64 位十六进制表示');
  key = Buffer.from(hex, 'hex');
  configureSecretCipher({ encrypt: encryptSecret, decrypt: decryptSecret });
}

export function encryptSecret(plain: string): Buffer {
  if (!key) throw new Error('NAS 密钥尚未初始化');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}

export function decryptSecret(blob: Buffer): string {
  if (!key) throw new Error('NAS 密钥尚未初始化');
  const cipher = createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12));
  cipher.setAuthTag(blob.subarray(12, 28));
  return Buffer.concat([cipher.update(blob.subarray(28)), cipher.final()]).toString('utf8');
}

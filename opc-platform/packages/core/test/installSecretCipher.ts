import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { beforeEach, afterEach } from 'vitest';
import { configureSecretCipher } from '../src/security/keyCipher';

// Test-only host initialization. Each case gets a fresh authenticated key;
// this is never imported by production or used as a plaintext fallback.
beforeEach(() => {
  const key = randomBytes(32);
  configureSecretCipher({
    encrypt(plain) {
      const iv = randomBytes(12);
      const aes = createCipheriv('aes-256-gcm', key, iv);
      const ciphertext = Buffer.concat([aes.update(plain, 'utf8'), aes.final()]);
      return Buffer.concat([iv, aes.getAuthTag(), ciphertext]);
    },
    decrypt(blob) {
      const aes = createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12));
      aes.setAuthTag(blob.subarray(12, 28));
      return Buffer.concat([aes.update(blob.subarray(28)), aes.final()]).toString('utf8');
    },
  });
});
afterEach(() => configureSecretCipher(undefined));

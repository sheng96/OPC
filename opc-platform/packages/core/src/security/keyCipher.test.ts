import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { configureSecretCipher, decryptSecret, encryptSecret, type SecretCipher } from './keyCipher';

afterEach(() => configureSecretCipher(undefined));

describe('host-injected credential encryption', () => {
  it('fails closed before initialization and after teardown', () => {
    configureSecretCipher(undefined);
    expect(() => encryptSecret('secret')).toThrow('not been initialized');
    expect(() => decryptSecret(Buffer.alloc(0))).toThrow('not been initialized');
  });

  it('preserves provider receivers and propagates keychain failures without fallback', () => {
    const cipher = {
      message: 'keychain unavailable',
      encrypt(): Buffer { throw new Error(this.message); },
      decrypt(): string { throw new Error(this.message); },
    };
    configureSecretCipher(cipher);
    expect(() => encryptSecret('secret')).toThrow('keychain unavailable');
    expect(() => decryptSecret(Buffer.alloc(0))).toThrow('keychain unavailable');
  });

  it('roundtrips authenticated encrypted buffers from a Node-only host', () => {
    const key = randomBytes(32);
    const cipher: SecretCipher = {
      encrypt(plain) {
        const iv = randomBytes(12);
        const aes = createCipheriv('aes-256-gcm', key, iv);
        const data = Buffer.concat([aes.update(plain, 'utf8'), aes.final()]);
        return Buffer.concat([iv, aes.getAuthTag(), data]);
      },
      decrypt(blob) {
        const aes = createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12));
        aes.setAuthTag(blob.subarray(12, 28));
        return Buffer.concat([aes.update(blob.subarray(28)), aes.final()]).toString('utf8');
      },
    };
    configureSecretCipher(cipher);
    const encrypted = encryptSecret('sk-private-credential');
    expect(encrypted.includes(Buffer.from('sk-private-credential'))).toBe(false);
    expect(decryptSecret(encrypted)).toBe('sk-private-credential');
    encrypted[encrypted.length - 1] = encrypted[encrypted.length - 1]! ^ 1;
    expect(() => decryptSecret(encrypted)).toThrow();
  });

  it('resolves the current provider at call time and rejects malformed providers', () => {
    configureSecretCipher({ encrypt: () => Buffer.from([1]), decrypt: () => 'first' });
    expect(decryptSecret(Buffer.alloc(0))).toBe('first');
    configureSecretCipher({ encrypt: () => Buffer.from([2]), decrypt: () => 'second' });
    expect(encryptSecret('secret')).toEqual(Buffer.from([2]));
    expect(decryptSecret(Buffer.alloc(0))).toBe('second');
    expect(() => configureSecretCipher({} as SecretCipher)).toThrow(TypeError);
  });
});

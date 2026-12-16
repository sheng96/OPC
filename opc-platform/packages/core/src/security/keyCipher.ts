/** Synchronous at-rest encryption contract supplied by the host runtime. */
export interface SecretCipher {
  encrypt(plain: string): Buffer;
  decrypt(ciphertext: Buffer): string;
}

let provider: SecretCipher | undefined;

/**
 * Initialize before using any credential service. Core has no OS-keychain or
 * Electron dependency and deliberately has no plaintext fallback.
 * Pass undefined only during shutdown or test cleanup to fail closed again.
 */
export function configureSecretCipher(cipher: SecretCipher | undefined): void {
  if (cipher !== undefined && (typeof cipher.encrypt !== 'function' || typeof cipher.decrypt !== 'function')) {
    throw new TypeError('SecretCipher must implement encrypt and decrypt');
  }
  provider = cipher;
}

function requireCipher(): SecretCipher {
  if (!provider) throw new Error('Credential encryption provider has not been initialized');
  return provider;
}

export function encryptSecret(plain: string): Buffer {
  return requireCipher().encrypt(plain);
}

export function decryptSecret(ciphertext: Buffer): string {
  return requireCipher().decrypt(ciphertext);
}

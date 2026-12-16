import { afterEach, describe, expect, it } from 'vitest';
import { openCompanyDatabase, probeSqlite, type CompanyDatabase } from './companyDatabase';
import { SCHEMA_VERSION } from './schema';
import { ModelConfigRepository } from './modelConfigRepository';
import { RemoteDeviceRepository } from '../remote/remoteDeviceRepository';
import { configureSecretCipher, decryptSecret, encryptSecret } from '../security/keyCipher';

let db: CompanyDatabase | undefined;
afterEach(() => { db?.close(); db = undefined; configureSecretCipher(undefined); });

describe('standalone Node storage reuse', () => {
  it('initializes the desktop schema without importing Electron', () => {
    db = openCompanyDatabase(':memory:');
    expect(Number(db.pragma('user_version', { simple: true }))).toBe(SCHEMA_VERSION);
    expect(probeSqlite(db).journalMode).toBeDefined();
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(row => row.name);
    expect(tables).toEqual(expect.arrayContaining(['task', 'thread', 'model_provider_credential', 'remote_paired_device']));
  });

  it('persists provider credentials as injected ciphertext with scoped status only', () => {
    db = openCompanyDatabase(':memory:');
    const repository = new ModelConfigRepository(db);
    repository.saveProvider({ id: 'node-provider', name: 'Node host', baseUrl: 'https://example.test/v1', api: 'openai-completions', isCustom: true });
    const blob = Buffer.from([0x80, 0x01, 0xfe, 0x23]);
    configureSecretCipher({ encrypt: () => blob, decrypt: value => { expect(value).toEqual(blob); return 'sk-private'; } });
    repository.saveCredential('node-provider', encryptSecret('sk-private'), 'llm');
    expect(repository.readCredential('node-provider')).toEqual(blob);
    expect(decryptSecret(repository.readCredential('node-provider')!)).toBe('sk-private');
    expect(repository.getProvider('node-provider')).toMatchObject({ hasKey: true, keyScopes: { llm: true, image: false } });
    expect(JSON.stringify(repository.listProviders())).not.toContain('sk-private');
  });

  it('uses an explicit repository cipher independently of the global provider', async () => {
    db = openCompanyDatabase(':memory:');
    configureSecretCipher(undefined);
    const privateValues = new Map<string, string>();
    let sequence = 0;
    const cipher = {
      encrypt(plain: string): Buffer { const id = String(++sequence); privateValues.set(id, plain); return Buffer.from(id); },
      decrypt(blob: Buffer): string { return privateValues.get(blob.toString())!; },
    };
    const first = await new RemoteDeviceRepository(db, cipher).getOrCreateHostIdentity();
    const second = await new RemoteDeviceRepository(db, cipher).getOrCreateHostIdentity();
    expect(second).toEqual(first);
    configureSecretCipher(cipher);
    const defaultProviderIdentity = await new RemoteDeviceRepository(db).getOrCreateHostIdentity();
    expect(defaultProviderIdentity).toEqual(first);
    const row = db.prepare("SELECT value FROM app_setting WHERE key = 'remote.host_identity'").get() as { value: string };
    expect(row.value).not.toContain(JSON.stringify(first.signKeyPair.privateKeyJwk));
  });

  it('rejects identity creation without a configured encryption provider', async () => {
    db = openCompanyDatabase(':memory:');
    configureSecretCipher(undefined);
    await expect(new RemoteDeviceRepository(db).getOrCreateHostIdentity()).rejects.toThrow('not been initialized');
    expect(db.prepare("SELECT value FROM app_setting WHERE key = 'remote.host_identity'").get()).toBeUndefined();
  });
});

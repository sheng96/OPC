import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { BuddyAvatarRepository } from './buddyAvatarRepository';
import { openCompanyDatabase } from './companyDatabase';

it('keeps the latest avatar after reopening the server database', () => {
  const dir = mkdtempSync(join(tmpdir(), 'buddy-avatar-'));
  const file = join(dir, 'company.db');
  let db = openCompanyDatabase(file);
  try {
    const repository = new BuddyAvatarRepository(db);
    expect(repository.get()).toBeNull();
    repository.save({ base64: 'AQID', mimeType: 'image/png' });
    const latest = { base64: 'BAUG', mimeType: 'image/webp' } as const;
    repository.save(latest);
    db.close();
    db = openCompanyDatabase(file);
    expect(new BuddyAvatarRepository(db).get()).toEqual(latest);
  } finally {
    if (db.open) db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('ignores a damaged saved avatar', () => {
  const db = openCompanyDatabase(':memory:');
  try {
    const repository = new BuddyAvatarRepository(db);
    repository.save({ base64: 'AQID', mimeType: 'image/png' });
    db.prepare('UPDATE app_setting SET value = ? WHERE key = ?').run('{', 'buddy.avatar');
    expect(repository.get()).toBeNull();
  } finally {
    db.close();
  }
});

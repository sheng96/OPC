import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { BuddyAvatarRepository } from './buddyAvatarRepository';
import { openCompanyDatabase } from './companyDatabase';
import { animatedAvatarFixture } from '../../../shared/test/fixtures/buddyAvatar';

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

it('saves the complete animation set atomically and preserves it after a rejected replacement', () => {
  const db = openCompanyDatabase(':memory:');
  try {
    const repository = new BuddyAvatarRepository(db);
    const avatar = animatedAvatarFixture();
    repository.save(avatar);
    const { error: _error, ...incomplete } = avatar.animations!;
    expect(() => repository.save({ ...avatar, animations: incomplete } as typeof avatar)).toThrow();
    expect(repository.get()).toEqual(avatar);
  } finally {
    db.close();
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

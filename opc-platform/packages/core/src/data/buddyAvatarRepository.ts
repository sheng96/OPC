import { parseBuddyAvatarImage, type BuddyAvatarImage } from '@opc/shared/buddyAvatar';
import type { CompanyDatabase } from './companyDatabase';

const AVATAR_KEY = 'buddy.avatar';

export class BuddyAvatarRepository {
  constructor(private readonly db: CompanyDatabase) {}

  get = (): BuddyAvatarImage | null => {
    const row = this.db.prepare('SELECT value FROM app_setting WHERE key = ?').get(AVATAR_KEY) as
      { value: string } | undefined;
    if (!row) return null;
    try {
      return parseBuddyAvatarImage(JSON.parse(row.value));
    } catch {
      return null;
    }
  };

  save(image: BuddyAvatarImage): void {
    const parsed = parseBuddyAvatarImage(image);
    if (!parsed) throw new Error('头像或动作素材无效');
    this.db
      .prepare(
        `INSERT INTO app_setting (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(AVATAR_KEY, JSON.stringify(parsed), Date.now());
  }
}

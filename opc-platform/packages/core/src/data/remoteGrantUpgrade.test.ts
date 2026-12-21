import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { ensureRemoteTables } from "./companyDatabase";
describe("desktop device grant upgrade", () => {
  it("widens old constraints without elevating or losing paired devices", () => {
    const db = new Database(":memory:");
    try {
      db.exec(`CREATE TABLE remote_paired_device (id TEXT PRIMARY KEY, name TEXT NOT NULL, platform TEXT NOT NULL DEFAULT 'android' CHECK (platform IN ('android')), sign_pub_b64 TEXT NOT NULL, tier TEXT NOT NULL DEFAULT 'standard' CHECK (tier IN ('standard', 'browser_takeover')), created_at INTEGER NOT NULL, last_seen_at INTEGER, last_ip TEXT, revoked_at INTEGER);
        INSERT INTO remote_paired_device VALUES ('phone', 'Phone', 'android', 'public', 'standard', 1, 2, 'lan', NULL), ('old', 'Old', 'android', 'public2', 'browser_takeover', 1, 2, NULL, 3);`);
      ensureRemoteTables(db);
      ensureRemoteTables(db);
      expect(db.prepare("SELECT id,tier,revoked_at FROM remote_paired_device ORDER BY id").all()).toEqual([{ id: "old", tier: "browser_takeover", revoked_at: 3 }, { id: "phone", tier: "standard", revoked_at: null }]);
      db.prepare("INSERT INTO remote_paired_device (id,name,sign_pub_b64,tier,created_at) VALUES (?,?,?,?,?)").run("pc", "PC", "public3", "desktop", 4);
      expect(db.prepare("SELECT tier FROM remote_paired_device WHERE id='pc'").get()).toEqual({ tier: "desktop" });
      db.prepare("INSERT INTO remote_paired_device (id,name,platform,sign_pub_b64,tier,created_at) VALUES (?,?,?,?,?,?)").run("pc2", "PC2", "desktop", "public4", "standard", 5);
      expect(db.prepare("SELECT platform FROM remote_paired_device WHERE id='pc2'").get()).toEqual({ platform: "desktop" });
    } finally { db.close(); }
  });
});

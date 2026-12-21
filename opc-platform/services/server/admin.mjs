import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const [command, id = '', tier = ''] = process.argv.slice(2);
if (!['pair', 'list', 'approve', 'reject', 'revoke', 'setTier'].includes(command)) {
  throw new Error('Usage: node admin.mjs pair | list | approve REQUEST_ID desktop|standard | setTier DEVICE_ID desktop|standard | reject REQUEST_ID | revoke DEVICE_ID');
}
const { port, token } = JSON.parse(readFileSync(path.join(tmpdir(), 'buddy-admin.json'), 'utf8'));
const res = await fetch(`http://127.0.0.1:${port}/${command}/${encodeURIComponent(id)}/${tier}`, {
  method: 'POST', headers: { Authorization: `Bearer ${token}` },
});
const result = await res.json().catch(() => ({ ok: false, error: `Admin HTTP ${res.status}` }));
if (!res.ok || result.ok === false) {
  console.error(result.error ?? `Admin HTTP ${res.status}`);
  process.exitCode = 1;
} else {
  console.log(JSON.stringify(result, null, 2));
}

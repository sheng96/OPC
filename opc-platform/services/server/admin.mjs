import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const [command, id = '', tier = ''] = process.argv.slice(2);
if (!['pair', 'list', 'approve', 'reject', 'revoke'].includes(command)) {
  throw new Error('Usage: node admin.mjs pair | list | approve REQUEST_ID [desktop] | reject REQUEST_ID | revoke DEVICE_ID');
}
const { port, token } = JSON.parse(readFileSync(path.join(tmpdir(), 'buddy-admin.json'), 'utf8'));
const res = await fetch(`http://127.0.0.1:${port}/${command}/${encodeURIComponent(id)}/${tier}`, {
  method: 'POST', headers: { Authorization: `Bearer ${token}` },
});
if (!res.ok) throw new Error(`Admin HTTP ${res.status}`);
const result = await res.json();
console.log(JSON.stringify(result, null, 2));
if (result.ok === false) process.exitCode = 1;

import { createContext, useContext, useState, type FormEvent } from 'react';
import type { ConnectionSnapshot, RemoteOpcBridge } from '../../../mobile/src/transport/remoteOpcBridge';
import { clearPairedHost } from '../../../mobile/src/transport/endpointManager';

export const ServerContext = createContext<{ remote: RemoteOpcBridge; connection: ConnectionSnapshot } | null>(null);

export function ServerConnection() {
  const session = useContext(ServerContext);
  if (!session) return null;
  return <ConnectionForm key={session.connection.host?.hostId} {...session} />;
}

function ConnectionForm({ remote, connection }: { remote: RemoteOpcBridge; connection: ConnectionSnapshot }) {
  const { host, phase, activeEndpoint } = connection;
  const [endpoint, setEndpoint] = useState(host?.preferredUrl ?? activeEndpoint?.httpBaseUrl ?? host?.endpoints[0]?.url ?? '');
  const [code, setCode] = useState('');
  const [name, setName] = useState('我的电脑');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const status = { unpaired: '尚未配对', connecting: '连接中', authenticating: '正在验证', connected: '已连接', reconnecting: '正在重连', revoked: '授权已撤销', offline: '离线' }[phase];

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      if (host) await remote.changeServerAddress(endpoint);
      else await remote.pairWithHost({ manualEndpointUrl: endpoint, manualCode: code, deviceName: name, platform: 'desktop' });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally { setBusy(false); }
  }

  const inputClass = 'mt-1 w-full rounded-lg border border-line bg-app p-2 text-sm';
  return (
    <section className="mx-auto w-full max-w-lg space-y-4 rounded-xl border border-line bg-surface p-6 text-ink shadow-card">
      <h1 className="text-xl font-semibold">Buddy Remote · 服务器连接</h1>
      <p role="status" className="break-all text-sm">{status}{phase === "connected" && activeEndpoint?.httpBaseUrl && " · " + activeEndpoint.httpBaseUrl}</p>
      <p className="text-sm text-ink-secondary">{host ? "切换同一服务器的 Tailscale 或局域网地址无需重新配对。连接另一台服务器前请先忘记当前服务器。" : "输入 VPS 或 NAS 地址及服务器生成的一次性配对码，提交后在服务器上批准这台电脑。"}</p>
      {phase === "connected" && connection.tier !== "desktop" && <p role="alert">这台电脑需要 desktop 权限，请在服务器撤销当前授权后重新配对。</p>}
      {(error || connection.lastError) && <p role="alert" className="text-sm text-red-500">{error || connection.lastError}</p>}
      <form onSubmit={event => void submit(event)} className="space-y-3 text-sm">
        {!host && <label className="block">本机名称<input value={name} onChange={e => setName(e.target.value)} className={inputClass} required /></label>}
        <label className="block">服务器地址（Tailscale / 局域网）<input type="url" value={endpoint} onChange={e => setEndpoint(e.target.value)} placeholder="http://100.88.12.34:18790" className={inputClass} required /></label>
        {!host && <label className="block">六位配对码<input inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ""))} className={inputClass} required /></label>}
        <button disabled={busy || phase === "revoked"} className="rounded-lg bg-ink px-4 py-2 text-app disabled:opacity-60">{host ? busy ? "检查地址…" : "保存并重连" : busy ? "等待服务器批准…" : "配对"}</button>
      </form>
      {host && <button type="button" disabled={busy} className="text-sm text-ink-secondary" onClick={() => { clearPairedHost(); remote.disconnect("unpaired"); }}>断开并忘记服务器</button>}
    </section>
  );
}

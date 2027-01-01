import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import type { WorkTask } from '@opc/shared/domain';
import type { OpcBridge } from '@opc/shared/ipc';
import { watchMediaPlayback } from '@opc/shared/mediaPlayback';
import { DesktopRpcTransport } from '../../apps/renderer/src/remote/desktopRpcTransport';
import type { RemoteOpcBridge } from '../../apps/mobile/src/transport/remoteOpcBridge';
import { useRemoteMediaSource } from '../../apps/mobile/src/shared/useRemoteMedia';
import { LibraryView } from '../../apps/renderer/src/features/library/ui/LibraryView';
import { DesktopMediaPreviewDialog } from '../../apps/renderer/src/features/library/ui/DesktopMediaPreviewDialog';
import i18n from '../../apps/renderer/src/shared/i18n';
import '../../apps/renderer/src/styles/index.css';

const scenario = new URLSearchParams(location.search).get('scenario')!;
const relay = scenario.includes('relay');
const metrics = { registrations: 0, reads: 0, active: 0, peak: 0, progressEvents: 0 };
const bridge = {
  getState: () => ({ activeEndpoint: { httpBaseUrl: relay ? null : location.origin }, connectionEpoch: 1, host: { hostId: 'media-test' } }),
  resolveAssetUrl: (value: string) => new URL(value, location.origin).href,
  async call(method: string, params: unknown) {
    if (method === 'chatMedia.register') metrics.registrations++;
    if (method === 'chatMedia.read') metrics.reads++;
    const response = await fetch('/media-fixture-rpc', { method: 'POST', body: JSON.stringify({ method, params }) });
    const value = await response.json();
    if (value.url && method === 'chatMedia.register') value.url = scenario === 'stall' ? '/media-fixture-stall.mp4' : value.url + '?exp=' + (Date.now() + 15 * 60_000);
    return value;
  },
} as unknown as RemoteOpcBridge;
const transport = new DesktopRpcTransport(bridge);
window.opc = { chatMedia: { async register(input, options) {
  metrics.active++;
  metrics.peak = Math.max(metrics.peak, metrics.active);
  try {
    return await transport.invoke('chatMedia:register', input, { ...options, onProgress: (value: { loadedBytes: number; totalBytes: number }) => { metrics.progressEvents++; options?.onProgress?.(value); } });
  } finally { metrics.active--; }
} } } as OpcBridge;

const item = { key: 'video-test', cacheKey: 'video-test', kind: 'video' as const, title: '测试视频.mp4', subtitle: '播放验证', taskId: 'media-test', relPath: 'video-0.mp4', orderIndex: 0, previewSource: { kind: 'artifact' as const, taskId: 'media-test', relPath: 'video-0.mp4' } };
const tasks = [{ id: 'media-test', title: '媒体库播放验证', workspaceRelPath: 'task', status: 'delivered', createdAt: 1, updatedAt: 1, artifacts: Array.from({ length: 24 }, (_, index) => ({ id: String(index), relPath: 'video-' + index + '.mp4', bytes: 1000, sha256: String(index) })) }] as unknown as WorkTask[];

function Result() {
  const [result, setResult] = useState('');
  useEffect(() => {
    let jumped = false;
    const now = Date.now.bind(Date);
    const timer = setInterval(() => {
      const media = document.querySelector('video');
      if (media && media.readyState >= 2 && media.paused && !media.ended) { media.muted = true; void media.play().catch(() => undefined); }
      if (scenario === 'expiry' && media && media.currentTime > 0.3 && !jumped) {
        jumped = true;
        Date.now = () => now() + 16 * 60_000;
        window.dispatchEvent(new Event('focus'));
      }
      const value = {
        ...metrics,
        posters: Array.from(document.images).filter(image => image.src.startsWith('data:image/jpeg') && image.naturalWidth > 0).length,
        videos: document.querySelectorAll('video').length,
        readyState: media?.readyState ?? 0,
        currentTime: media?.currentTime ?? 0,
        blob: media?.src.startsWith('blob:') ?? false,
        frames: media?.getVideoPlaybackQuality().totalVideoFrames ?? 0,
      };
      const done = scenario.startsWith('list') ? value.posters > 0 && value.active === 0
        : scenario === 'mobile-cover' ? value.posters > 0
        : value.frames >= 2 && value.currentTime > 0 && (scenario === 'stall' ? value.blob : scenario === 'expiry' ? value.registrations >= 2 : true);
      if (done) setResult('MEDIA_RESULT=' + JSON.stringify(value));
    }, 250);
    return () => { clearInterval(timer); Date.now = now; };
  }, []);
  return <pre className="fixed right-0 bottom-0 z-50 max-w-[600px] whitespace-pre-wrap bg-white p-2 text-[10px] text-black">{result}</pre>;
}

function MobileProbe() {
  const media = useRef<HTMLVideoElement>(null);
  const state = useRemoteMediaSource({ ...item, bridge, connectionPhase: 'connected', thumbnail: scenario === 'mobile-cover' });
  useEffect(() => {
    if (state.progress) metrics.progressEvents++;
  }, [state.progress]);
  useEffect(() => state.src && media.current ? watchMediaPlayback(media.current, state.handleMediaError) : undefined, [state.src, state.handleMediaError]);
  return scenario === 'mobile-cover' ? <img src={state.src ?? undefined} alt="手机视频封面" onError={state.handleMediaError} /> : <video ref={media} src={state.src ?? undefined} onError={state.handleMediaError} preload="auto" controls muted />;
}

function App() {
  return <I18nextProvider i18n={i18n}><Result />{scenario.startsWith('list')
    ? <LibraryView initialTab="media" tasksOverride={tasks} conversationsOverride={[]} />
    : scenario.startsWith('mobile') ? <MobileProbe />
    : <DesktopMediaPreviewDialog item={item} onClose={() => undefined} />}</I18nextProvider>;
}
createRoot(document.getElementById('root')!).render(<App />);

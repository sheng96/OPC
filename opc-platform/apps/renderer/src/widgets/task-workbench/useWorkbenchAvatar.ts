import { useEffect, useMemo, useRef, useState } from 'react';
import {
  applyWorkerProgressToThreads,
  createBuddyVisualSmoother,
  type ActiveThreadProgress,
  type BuddyVisualSmoother,
} from '@opc/shared/buddyActions';
import type { AssistantActivity } from '@opc/shared/ipc';
import { subscribeBuddySignal } from '@/shared/ui/buddyEvents';
import type { TaskWorkbenchGroups } from './taskWorkbenchModel';
import { AVATAR_FEEDBACK_MS, resolveWorkbenchAvatar } from './workbenchAvatarModel';

export function useWorkbenchAvatar(
  activity: AssistantActivity | undefined,
  groups: TaskWorkbenchGroups,
  connected: boolean,
) {
  const [activeThreads, setActiveThreads] = useState<Record<string, ActiveThreadProgress>>({});
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!connected) {
      setActiveThreads({});
      setListening(false);
      setSpeaking(false);
      return;
    }
    const stopProgress = window.opc?.work?.onProgress((event) => {
      setActiveThreads((current) => applyWorkerProgressToThreads(current, event));
    });
    const stopSignals = subscribeBuddySignal((signal) => {
      if (signal.kind === 'voice') setListening(signal.state === 'recording');
      if (signal.kind === 'tts') setSpeaking(signal.speaking);
    });
    return () => {
      stopProgress?.();
      stopSignals();
    };
  }, [connected]);

  useEffect(() => {
    setNow(Date.now());
    if (!activity || !['completed', 'delivered', 'error'].includes(activity.phase)) return;
    const remaining = activity.updatedAt + AVATAR_FEEDBACK_MS - Date.now();
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => setNow(Date.now()), remaining + 1);
    return () => window.clearTimeout(timer);
  }, [activity]);

  const raw = useMemo(
    () =>
      resolveWorkbenchAvatar({
        activity,
        groups,
        activeThreads,
        listening,
        speaking,
        connected,
        now,
      }),
    [activity, groups, activeThreads, listening, speaking, connected, now],
  );
  const [visual, setVisual] = useState(raw);
  const smoother = useRef<BuddyVisualSmoother | null>(null);
  useEffect(() => {
    if (!smoother.current) smoother.current = createBuddyVisualSmoother(raw, setVisual);
    smoother.current.update(raw, { urgentInteraction: !connected });
  }, [raw, connected]);
  useEffect(
    () => () => {
      smoother.current?.dispose();
      smoother.current = null;
    },
    [],
  );

  return visual;
}

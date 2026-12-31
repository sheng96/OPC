import { memo, useEffect, useRef, useState } from 'react';
import {
  createBuddyClipCrossfadeController,
  resolveAvailableBuddyClip,
  type BuddyActionKind,
  type BuddyClipCrossfadeController,
  type BuddyClipKey,
  type BuddyCrossfadeSnapshot,
} from '@opc/shared/buddyActions';
import type { AssistantActivityPhase } from '@opc/shared/ipc';
import { resolveBuddyAvatarSource } from '@opc/shared/buddyAvatar';
import { useBuddyAvatar, type BuddyAvatar } from '@/shared/prefs/buddyAvatar';
import { BuddyPet } from './BuddyPet';
import codingClip from '@opc/shared/buddy/coding.webp';
import completedClip from '@opc/shared/buddy/completed.webp';
import errorClip from '@opc/shared/buddy/error.webp';
import idleClip from '@opc/shared/buddy/idle.webp';
import imageGenClip from '@opc/shared/buddy/image_gen.webp';
import listeningClip from '@opc/shared/buddy/listening.webp';
import readingDocsClip from '@opc/shared/buddy/reading_docs.webp';
import searchingClip from '@opc/shared/buddy/searching.webp';
import sleepingClip from '@opc/shared/buddy/sleeping.webp';
import speakingClip from '@opc/shared/buddy/speaking.webp';
import staticBear from '@opc/shared/buddy/static.webp';
import thinkingClip from '@opc/shared/buddy/thinking.webp';
import videoGenClip from '@opc/shared/buddy/video_gen.webp';
import waitingUserClip from '@opc/shared/buddy/waiting_user.webp';
import workingClip from '@opc/shared/buddy/working.webp';

export type { BuddyClipKey };

const CLIP_SOURCES: Record<BuddyClipKey, string> = {
  idle: idleClip,
  thinking: thinkingClip,
  working: workingClip,
  completed: completedClip,
  error: errorClip,
  video_gen: videoGenClip,
  image_gen: imageGenClip,
  searching: searchingClip,
  reading_docs: readingDocsClip,
  coding: codingClip,
  speaking: speakingClip,
  listening: listeningClip,
  waiting_user: waitingUserClip,
  sleeping: sleepingClip,
};

const LOADED_CLIP_KEYS = new Set<BuddyClipKey>(Object.keys(CLIP_SOURCES) as BuddyClipKey[]);

function resolveClip(phase: AssistantActivityPhase, poked: boolean): BuddyClipKey {
  if (poked) return 'completed';
  switch (phase) {
    case 'thinking':
    case 'organizing':
    case 'waiting_user':
      return 'thinking';
    case 'delegating':
    case 'working':
    case 'typing':
      return 'working';
    case 'delivered':
    case 'completed':
      return 'completed';
    case 'error':
      return 'error';
    case 'idle':
    default:
      return 'idle';
  }
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () =>
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  return reduced;
}

function useCrossfadeClipMedia(targetSrc: string, isAnimated: boolean) {
  const [snap, setSnap] = useState<BuddyCrossfadeSnapshot>(() => ({
    displayedSrc: targetSrc,
    exitingLayer: null,
    transitionId: 0,
    stage: 'steady',
  }));
  const initialSrcRef = useRef(targetSrc);
  const ctrlRef = useRef<BuddyClipCrossfadeController | null>(null);
  const fgImgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!isAnimated) {
      ctrlRef.current?.cancel();
      return undefined;
    }
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      if (!ctrlRef.current) {
        ctrlRef.current = createBuddyClipCrossfadeController(initialSrcRef.current, setSnap);
      }
      ctrlRef.current.requestSwap(targetSrc);
    });
    return () => {
      cancelled = true;
    };
  }, [targetSrc, isAnimated]);

  useEffect(() => {
    if (isAnimated && snap.stage === 'loading' && fgImgRef.current?.complete) {
      const raf = window.requestAnimationFrame(() => {
        ctrlRef.current?.markLoaded(snap.transitionId);
      });
      return () => window.cancelAnimationFrame(raf);
    }
    return undefined;
  }, [isAnimated, snap.stage, snap.transitionId]);

  useEffect(() => {
    return () => {
      ctrlRef.current?.dispose();
      ctrlRef.current = null;
    };
  }, []);

  return {
    displayedSrc: isAnimated ? snap.displayedSrc : targetSrc,
    exitingLayer: isAnimated ? snap.exitingLayer : null,
    transitionId: isAnimated ? snap.transitionId : 0,
    stage: isAnimated ? snap.stage : ('steady' as const),
    fgImgRef,
    markLoaded: (transitionId: number) => ctrlRef.current?.markLoaded(transitionId),
  };
}

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | 'fill', string> = {
  xs: 'size-7',
  sm: 'size-9',
  md: 'size-11',
  lg: 'size-[72px]',
  xl: 'size-[116px]',
  '2xl': 'size-[180px]',
  fill: 'size-full',
};

export const BuddyMark = memo(function BuddyMark({
  avatar,
  size = 'md',
  phase = 'idle',
  actionKind,
  animated = true,
  interactive = false,
  lookAt,
  clipOverride,
  replayNonce = 0,
  showShadow = true,
  showAura,
}: {
  avatar?: BuddyAvatar;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | 'fill';
  phase?: AssistantActivityPhase;
  actionKind?: BuddyActionKind;
  animated?: boolean;
  interactive?: boolean;
  lookAt?: boolean;
  clipOverride?: BuddyClipKey;
  replayNonce?: number;
  showShadow?: boolean;
  showAura?: boolean;
}) {
  const savedAvatar = useBuddyAvatar();
  const { kind, image, animations } = avatar ?? savedAvatar;
  const rootRef = useRef<HTMLSpanElement>(null);
  const [poked, setPoked] = useState(false);
  const [pokeCount, setPokeCount] = useState(0);
  const prefersReducedMotion = usePrefersReducedMotion();
  const isAnimated = animated && !prefersReducedMotion;
  const enableLookAt = (lookAt ?? interactive) && isAnimated && kind !== 'custom';
  const renderAura = showAura ?? size !== 'xs';

  useEffect(() => {
    if (!enableLookAt) {
      rootRef.current?.style.setProperty('--buddy-look-x', '0');
      rootRef.current?.style.setProperty('--buddy-look-y', '0');
      return undefined;
    }

    let rafId = 0;
    let latestX = 0;
    let latestY = 0;

    const flushLook = () => {
      rafId = 0;
      const el = rootRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = (latestX - cx) / 260;
      const dy = (latestY - cy) / 220;
      const clampedX = Math.max(-1, Math.min(1, dx));
      const clampedY = Math.max(-1, Math.min(1, dy));
      el.style.setProperty('--buddy-look-x', clampedX.toFixed(3));
      el.style.setProperty('--buddy-look-y', clampedY.toFixed(3));
    };

    const onPointerMove = (event: PointerEvent) => {
      latestX = event.clientX;
      latestY = event.clientY;
      if (!rafId) rafId = window.requestAnimationFrame(flushLook);
    };

    const onPointerLeave = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      rootRef.current?.style.setProperty('--buddy-look-x', '0');
      rootRef.current?.style.setProperty('--buddy-look-y', '0');
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('mouseleave', onPointerLeave);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('mouseleave', onPointerLeave);
    };
  }, [enableLookAt]);

  useEffect(() => {
    if (!poked) return undefined;
    const timer = window.setTimeout(() => setPoked(false), 3500);
    return () => window.clearTimeout(timer);
  }, [poked, pokeCount]);

  const handlePoke = () => {
    setPoked(true);
    setPokeCount((count) => count + 1);
  };

  const desiredClip = clipOverride ?? resolveClip(phase, poked);
  const clip = resolveAvailableBuddyClip(desiredClip, LOADED_CLIP_KEYS);
  const phaseClass = isAnimated ? `buddy-mark-${phase}` : 'buddy-mark-static';
  const actionClass = isAnimated && actionKind ? `buddy-mark-action-${actionKind}` : '';
  const replayKey = isAnimated ? [poked ? pokeCount : 0, replayNonce].join('-') : 'static';

  return (
    <span
      ref={rootRef}
      data-buddy-avatar={kind}
      data-buddy-clip={isAnimated ? clip : 'static'}
      onClick={interactive ? handlePoke : undefined}
      className={[
        'buddy-mark',
        phaseClass,
        actionClass,
        interactive || lookAt ? 'buddy-mark-interactive' : '',
        interactive ? 'cursor-pointer' : '',
        poked ? 'buddy-mark-poked' : '',
        'relative inline-flex shrink-0 items-center justify-center select-none',
        SIZE_CLASSES[size],
      ]
        .filter(Boolean)
        .join(' ')}
      aria-hidden
    >
      {renderAura && kind !== 'custom' ? <span className="buddy-mark-aura" aria-hidden /> : null}
      {showShadow ? <span className="buddy-mark-shadow" aria-hidden /> : null}
      <span
        className="buddy-mark-stage relative z-10 flex size-full items-center justify-center"
        style={
          kind === 'custom'
            ? { transform: 'none', scale: '1', rotate: 'none', animation: 'none' }
            : undefined
        }
      >
        {kind === 'cat' || kind === 'rabbit' || (kind === 'custom' && image) ? (
          <span
            key={replayKey}
            data-clip={isAnimated ? clip : 'idle'}
            className={`buddy-mark-media ${kind === 'custom' ? '' : 'buddy-pet'} size-full`}
          >
            {kind === 'custom' ? (
              <img
                src={resolveBuddyAvatarSource({ image: image!, animations }, clip, isAnimated)}
                onError={(event) => {
                  if (event.currentTarget.src !== image) event.currentTarget.src = image!;
                }}
                draggable={false}
                alt=""
                className="size-full rounded-full object-cover"
              />
            ) : (
              <BuddyPet kind={kind} clip={isAnimated ? clip : 'idle'} />
            )}
          </span>
        ) : (
          <BearMedia clip={clip} animated={isAnimated} replayKey={replayKey} />
        )}
      </span>
    </span>
  );
});

function BearMedia({
  clip,
  animated,
  replayKey,
}: {
  clip: BuddyClipKey;
  animated: boolean;
  replayKey: string;
}) {
  const { displayedSrc, exitingLayer, transitionId, stage, fgImgRef, markLoaded } =
    useCrossfadeClipMedia(animated ? CLIP_SOURCES[clip] : staticBear, animated);
  return (
    <>
      <img
        ref={fgImgRef}
        key={transitionId + '-' + replayKey}
        src={displayedSrc}
        alt=""
        draggable={false}
        decoding="sync"
        onLoad={() => markLoaded(transitionId)}
        onError={() => markLoaded(transitionId)}
        className={[
          'buddy-mark-media relative z-10 size-full object-contain',
          stage === 'fading' ? 'buddy-mark-media-enter' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      />
      {exitingLayer ? (
        <img
          key={`exit-${exitingLayer.id}`}
          src={exitingLayer.src}
          alt=""
          aria-hidden="true"
          draggable={false}
          className={[
            'buddy-mark-media pointer-events-none absolute inset-0 z-20 size-full object-contain',
            stage === 'fading' ? 'buddy-mark-media-exit' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        />
      ) : null}
    </>
  );
}

import { useEffect, useRef, useState } from 'react';

export function useChatMediaActivation(key: string | null, automatic: boolean) {
  const placeholderRef = useRef<HTMLButtonElement>(null);
  const [requested, setRequested] = useState<string | null>(null);
  const [nearby, setNearby] = useState<string | null>(null);
  const manual = key !== null && requested === key;

  useEffect(() => {
    if (!key || !automatic || manual || typeof IntersectionObserver === 'undefined') return;
    const element = placeholderRef.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (element.isConnected) setNearby(entry?.isIntersecting ? key : null);
    }, { root: element.closest('.mobile-scroll-pane'), rootMargin: '160px 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [automatic, key, manual]);

  return {
    placeholderRef,
    manual,
    enabled: key !== null && (manual || (automatic && nearby === key)),
    activate: () => setRequested(key),
  };
}

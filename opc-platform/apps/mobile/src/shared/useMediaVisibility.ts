import { useEffect, useRef, useState } from "react";
import { observeMediaVisibility } from "@opc/shared/mediaPlayback";

export function useMediaVisibility<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [visible, setVisible] = useState(
    () => typeof IntersectionObserver === "undefined",
  );
  useEffect(
    () =>
      ref.current
        ? observeMediaVisibility(ref.current, () => setVisible(true))
        : undefined,
    [],
  );
  return { ref, visible };
}

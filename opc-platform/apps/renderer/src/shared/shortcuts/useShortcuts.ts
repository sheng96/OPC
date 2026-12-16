import { resolveEffectiveBindings } from '@opc/shared/shortcuts';

const bindings = resolveEffectiveBindings({});

export function useEffectiveShortcuts() {
  return bindings;
}

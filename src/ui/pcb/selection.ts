/**
 * PCB selection arithmetic, kept pure so it can be tested apart from the
 * Konva event handlers:
 *   replace: plain click            -> exactly these
 *   toggle:  Shift+click            -> flip each id in or out
 *   add:     Shift+drag (box)       -> union (never removes)
 */
export type SelectMode = 'replace' | 'toggle' | 'add';

export function nextSelection(current: readonly string[], ids: readonly string[], mode: SelectMode): string[] {
  switch (mode) {
    case 'replace':
      return [...ids];
    case 'add':
      return [...current, ...ids.filter((id) => !current.includes(id))];
    case 'toggle':
      return [...current.filter((id) => !ids.includes(id)), ...ids.filter((id) => !current.includes(id))];
  }
}

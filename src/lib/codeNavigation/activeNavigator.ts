import type { SymbolQuestion } from './types';

type Navigator = (kind: SymbolQuestion) => boolean;

// One editor serves every file tab, so one slot is enough.
let navigator: Navigator | null = null;

/** The editor registers itself while it shows a code file, and null when it stops. */
export function registerCodeNavigator(next: Navigator | null): void {
  navigator = next;
}

/**
 * Asks for the declarations or usages of the name under the editor's caret.
 * False when no code file is open or the caret is on no name.
 */
export function navigateFromCaret(kind: SymbolQuestion): boolean {
  return navigator?.(kind) ?? false;
}

/** Whether the editor shows a code file right now. */
export function isCodeFileOpen(): boolean {
  return navigator !== null;
}

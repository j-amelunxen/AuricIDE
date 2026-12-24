import { syntaxTree } from '@codemirror/language';
import { Facet, type EditorState, type Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { isMarkdownPath } from '@/lib/markdown/markdownPath';
import { currentFilePathFacet, projectFilesFacet } from './editorFacets';
import { modifierHoverTarget, type HoverTarget } from './modifierHoverTarget';
import { onModifierPress } from './modifierPress';

type OpenMarkdownPath = (path: string) => void;

export const openMarkdownPathFacet = Facet.define<OpenMarkdownPath, OpenMarkdownPath | undefined>({
  combine: (values) => values[0],
});

/** The project file a relative Markdown link points at, if it is one that can be opened. */
function resolveMarkdownLink(state: EditorState, href: string): string | undefined {
  const source = state.facet(currentFilePathFacet).replaceAll('\\', '/');
  const target = href.startsWith('<') && href.endsWith('>') ? href.slice(1, -1) : href;
  if (!source || /^[\/\\?#]|^[a-z][a-z\d+.-]*:/i.test(target)) return undefined;

  let resolved: string;
  try {
    const base = new URL('file:///');
    base.pathname = source.split('/').map(encodeURIComponent).join('/');
    const destination = new URL(target, base);
    if (destination.protocol !== 'file:' || destination.host) return undefined;
    resolved = decodeURIComponent(destination.pathname);
    if (/^[A-Za-z]:\//.test(source)) resolved = resolved.slice(1);
  } catch {
    return undefined;
  }

  if (!isMarkdownPath(resolved)) return undefined;
  return state.facet(projectFilesFacet).find((path) => path.replaceAll('\\', '/') === resolved);
}

export function openMarkdownLink(state: EditorState, href: string): boolean {
  const open = state.facet(openMarkdownPathFacet);
  const path = open && resolveMarkdownLink(state, href);
  if (!open || !path) return false;
  open(path);
  return true;
}

function markdownLinkAt(state: EditorState, pos: number): (HoverTarget & { href: string }) | null {
  let node = syntaxTree(state).resolveInner(pos, 1);
  while (node.name !== 'Link' && node.parent) node = node.parent;
  const url = node.name === 'Link' ? node.getChild('URL') : null;
  return url ? { from: node.from, to: node.to, href: state.sliceDoc(url.from, url.to) } : null;
}

function openableLinkAt(view: EditorView, pos: number): HoverTarget | null {
  const link = markdownLinkAt(view.state, pos);
  const canOpen = link && view.state.facet(openMarkdownPathFacet);
  return canOpen && resolveMarkdownLink(view.state, link.href) ? link : null;
}

const openOnModifierPress = onModifierPress((view, pos) => {
  const link = markdownLinkAt(view.state, pos);
  return link !== null && openMarkdownLink(view.state, link.href);
});

export const markdownLinkExtension: Extension = [
  openOnModifierPress,
  modifierHoverTarget(openableLinkAt),
];

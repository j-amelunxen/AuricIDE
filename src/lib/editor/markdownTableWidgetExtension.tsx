import { syntaxTree } from '@codemirror/language';
import { StateField, type EditorState, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { createRoot, type Root } from 'react-dom/client';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useStore } from '@/lib/store';
import { openExternalUrl } from '@/lib/tauri/opener';
import { openMarkdownLink } from './markdownLinkExtension';
import { changesOpenBlocks, renderedBlockDecoration, renderedBlocks } from './renderedBlockWidget';

const tableRoots = new WeakMap<HTMLElement, Root>();
const TABLE_CONTAINERS = new Set([
  'Document',
  'Blockquote',
  'BulletList',
  'OrderedList',
  'ListItem',
]);

const isWebAddress = (href: string) => /^https?:\/\//i.test(href);

function openInSystemBrowser(url: string): void {
  openExternalUrl(url).catch((error: unknown) =>
    useStore
      .getState()
      .showToast(error instanceof Error ? error.message : 'Could not open the link.', 'error')
  );
}

class MarkdownTableWidget extends WidgetType {
  constructor(readonly source: string) {
    super();
  }

  eq(other: MarkdownTableWidget): boolean {
    return this.source === other.source;
  }

  toDOM(view: EditorView): HTMLElement {
    const region = document.createElement('div');
    region.className = 'cm-markdown-table markdown-table-scroll';
    region.setAttribute('role', 'region');
    region.setAttribute('aria-label', 'Markdown table');
    region.tabIndex = 0;
    const root = createRoot(region);
    tableRoots.set(region, root);
    root.render(
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          th({ node: _node, ...props }) {
            return <th scope="col" {...props} />;
          },
          a({ node: _node, href, children }) {
            return (
              <a
                href={href}
                onClick={(event) => {
                  // The window is the IDE, so the link is never followed in it: a
                  // project file opens in a tab, a web address in the system browser.
                  event.preventDefault();
                  if (!href) return;
                  if (isWebAddress(href)) openInSystemBrowser(href);
                  else openMarkdownLink(view.state, href);
                }}
                // The middle button comes as auxclick and would follow the link too.
                onAuxClick={(event) => event.preventDefault()}
              >
                {children}
              </a>
            );
          },
        }}
      >
        {this.source}
      </ReactMarkdown>
    );
    return region;
  }

  destroy(dom: HTMLElement): void {
    const root = tableRoots.get(dom);
    tableRoots.delete(dom);
    // CodeMirror can remove widgets while the editor's React tree is committing.
    queueMicrotask(() => root?.unmount());
  }
}

function tableDecorations(state: EditorState): DecorationSet {
  const decorations: Range<Decoration>[] = [];
  syntaxTree(state).iterate({
    enter(node) {
      // These are the Markdown blocks that can contain tables. Skip inline
      // syntax and code trees from other languages embedded in fences.
      if (node.name !== 'Table') return TABLE_CONTAINERS.has(node.name);
      const table = node.node;
      const rows = [
        table.getChild('TableHeader'),
        table.getChild('TableDelimiter'),
        ...table.getChildren('TableRow'),
      ];
      const source = rows
        .flatMap((row) => (row ? [state.sliceDoc(row.from, row.to)] : []))
        .join('\n');
      decorations.push(
        renderedBlockDecoration(state, node, new MarkdownTableWidget(source), 'Edit table source')
      );
      return false;
    },
  });
  return Decoration.set(decorations);
}

const renderedTables = StateField.define<DecorationSet>({
  create: tableDecorations,
  update(decorations, transaction) {
    if (
      transaction.docChanged ||
      changesOpenBlocks(transaction) ||
      syntaxTree(transaction.state) !== syntaxTree(transaction.startState)
    ) {
      return tableDecorations(transaction.state);
    }
    return decorations;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export const markdownTableWidgetExtension = [renderedBlocks, renderedTables];

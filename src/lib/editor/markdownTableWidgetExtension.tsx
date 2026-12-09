import { syntaxTree } from '@codemirror/language';
import { StateField, type EditorState, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { createRoot, type Root } from 'react-dom/client';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { openMarkdownLink } from './markdownLinkExtension';

const tableRoots = new WeakMap<HTMLElement, Root>();
const TABLE_CONTAINERS = new Set([
  'Document',
  'Blockquote',
  'BulletList',
  'OrderedList',
  'ListItem',
]);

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
                  if (href && openMarkdownLink(view.state, href)) event.preventDefault();
                }}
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
        Decoration.widget({
          block: true,
          side: 1,
          widget: new MarkdownTableWidget(source),
        }).range(node.to)
      );
      return false;
    },
  });
  return Decoration.set(decorations);
}

export const markdownTableWidgetExtension = StateField.define<DecorationSet>({
  create: tableDecorations,
  update(decorations, transaction) {
    if (
      transaction.docChanged ||
      syntaxTree(transaction.state) !== syntaxTree(transaction.startState)
    ) {
      return tableDecorations(transaction.state);
    }
    return decorations;
  },
  provide: (field) => EditorView.decorations.from(field),
});

'use client';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { MermaidPreview } from './MermaidPreview';

export interface MarkdownPreviewProps {
  content: string;
  onLinkClick?: (href: string) => boolean;
}

export function MarkdownPreview({ content, onLinkClick }: MarkdownPreviewProps): React.JSX.Element {
  return (
    <div
      data-testid="markdown-preview"
      className="h-full w-full overflow-auto bg-editor-bg px-5 pt-12 pb-6 sm:px-7"
    >
      <article className="markdown-reading-column">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            table({ node: _node, ...props }) {
              return (
                <div
                  className="markdown-table-scroll"
                  role="region"
                  aria-label="Markdown table"
                  tabIndex={0}
                >
                  <table {...props} />
                </div>
              );
            },
            th({ node: _node, ...props }) {
              return <th scope="col" {...props} />;
            },
            a({ node: _node, href, ...props }) {
              return (
                <a
                  {...props}
                  href={href}
                  onClick={(event) => {
                    if (href && onLinkClick?.(href)) event.preventDefault();
                  }}
                />
              );
            },
            pre({ children }) {
              return <>{children}</>;
            },
            code({ node, className, children, ...props }) {
              const match = /language-(\w+)/.exec(className || '');
              const language = match ? match[1] : '';
              const isBlock =
                (node?.position && node.position.start.line !== node.position.end.line) ||
                Boolean(match);
              const codeString = String(children).replace(/\n$/, '');

              if (isBlock && language === 'mermaid') {
                return <MermaidPreview code={codeString} />;
              }

              // Regular code blocks
              if (isBlock) {
                return (
                  <pre className="bg-background-dark rounded-lg p-4 overflow-x-auto">
                    <code className={className} {...props}>
                      {children}
                    </code>
                  </pre>
                );
              }

              // Inline code
              return (
                <code className="bg-background-dark px-1.5 py-0.5 rounded text-sm" {...props}>
                  {children}
                </code>
              );
            },
          }}
        >
          {content}
        </ReactMarkdown>
      </article>
    </div>
  );
}

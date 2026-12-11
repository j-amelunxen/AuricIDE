import { useEffect, useState } from 'react';
import type { LinkGraphNode } from '@/lib/graph/linkGraphLayout';
import { isMarkdownPath } from '@/lib/markdown/markdownPath';
import { readFile } from '@/lib/tauri/fs';

const SEARCH_DELAY_MS = 250;
const READ_CONCURRENCY = 8;

interface ContentMatches {
  nodes: LinkGraphNode[];
  query: string;
  ids: Set<string>;
  unreadable: boolean;
}

/** Search only the notes in the graph and discard each body after checking it. */
export function useLinkGraphContentMatches(nodes: LinkGraphNode[], query: string) {
  const [result, setResult] = useState<ContentMatches | null>(null);
  useEffect(() => {
    if (!query || nodes.length === 0) return;
    let active = true;

    const timer = setTimeout(async () => {
      const ids = new Set<string>();
      let unreadable = false;
      const candidates = nodes.filter(
        ({ data }) =>
          data.fullPath &&
          isMarkdownPath(data.fullPath) &&
          !data.label.toLowerCase().includes(query)
      );
      for (let i = 0; active && i < candidates.length; i += READ_CONCURRENCY) {
        await Promise.all(
          candidates.slice(i, i + READ_CONCURRENCY).map(async ({ id, data }) => {
            if (!data.fullPath) return;
            try {
              const content = await readFile(data.fullPath);
              if (content.toLowerCase().includes(query)) ids.add(id);
            } catch {
              unreadable = true;
            }
          })
        );
      }
      if (active) setResult({ nodes, query, ids, unreadable });
    }, SEARCH_DELAY_MS);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [nodes, query]);

  return result?.query === query && result.nodes === nodes ? result : null;
}

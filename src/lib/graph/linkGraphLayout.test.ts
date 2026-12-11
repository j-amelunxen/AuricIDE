import { describe, expect, it } from 'vitest';
import { layoutLinkGraph, type LinkGraphInput } from './linkGraphLayout';

function makeInput(overrides: Partial<LinkGraphInput> = {}): LinkGraphInput {
  return {
    linkIndex: overrides.linkIndex ?? new Map(),
    brokenLinks: overrides.brokenLinks ?? new Map(),
    allFilePaths: overrides.allFilePaths ?? [],
    activeFilePath: overrides.activeFilePath ?? null,
  };
}

describe('layoutLinkGraph', () => {
  it('returns empty result for empty input', () => {
    const result = layoutLinkGraph(makeInput());
    expect(result.nodes).toHaveLength(0);
    expect(result.edges).toHaveLength(0);
  });

  it('creates a node for each file with links', () => {
    const linkIndex = new Map([
      ['/project/a.md', { outgoingLinks: [], targets: ['b.md'], fragmentLinks: [], headings: [] }],
      ['/project/b.md', { outgoingLinks: [], targets: [], fragmentLinks: [], headings: [] }],
    ]);
    const result = layoutLinkGraph(
      makeInput({
        linkIndex,
        allFilePaths: ['/project/a.md', '/project/b.md'],
      })
    );
    expect(result.nodes.length).toBeGreaterThanOrEqual(2);
  });

  it('creates edges for outgoing links', () => {
    const linkIndex = new Map([
      ['/project/a.md', { outgoingLinks: [], targets: ['b.md'], fragmentLinks: [], headings: [] }],
      ['/project/b.md', { outgoingLinks: [], targets: [], fragmentLinks: [], headings: [] }],
    ]);
    const result = layoutLinkGraph(
      makeInput({
        linkIndex,
        allFilePaths: ['/project/a.md', '/project/b.md'],
      })
    );
    expect(result.edges.length).toBeGreaterThanOrEqual(1);
    const edge = result.edges[0];
    expect(edge.source).toContain('a.md');
    expect(edge.target).toContain('b.md');
  });

  it('creates ghost nodes for broken link targets', () => {
    const linkIndex = new Map([
      [
        '/project/a.md',
        { outgoingLinks: [], targets: ['missing.md'], fragmentLinks: [], headings: [] },
      ],
    ]);
    const brokenLinks = new Map([['/project/a.md', ['missing.md']]]);
    const result = layoutLinkGraph(
      makeInput({
        linkIndex,
        brokenLinks,
        allFilePaths: ['/project/a.md'],
      })
    );
    const ghostNode = result.nodes.find((n) => n.data.isBroken);
    expect(ghostNode).toBeDefined();
    expect(ghostNode!.data.label).toBe('missing.md');
  });

  it('marks the active file node', () => {
    const linkIndex = new Map([
      ['/project/a.md', { outgoingLinks: [], targets: [], fragmentLinks: [], headings: [] }],
    ]);
    const result = layoutLinkGraph(
      makeInput({
        linkIndex,
        allFilePaths: ['/project/a.md'],
        activeFilePath: '/project/a.md',
      })
    );
    const activeNode = result.nodes.find((n) => n.data.isActive);
    expect(activeNode).toBeDefined();
  });

  it('positions all nodes with non-negative coordinates', () => {
    const linkIndex = new Map([
      ['/project/a.md', { outgoingLinks: [], targets: ['b.md'], fragmentLinks: [], headings: [] }],
      ['/project/b.md', { outgoingLinks: [], targets: ['c.md'], fragmentLinks: [], headings: [] }],
      ['/project/c.md', { outgoingLinks: [], targets: [], fragmentLinks: [], headings: [] }],
    ]);
    const result = layoutLinkGraph(
      makeInput({
        linkIndex,
        allFilePaths: ['/project/a.md', '/project/b.md', '/project/c.md'],
      })
    );
    for (const node of result.nodes) {
      expect(node.position.x).toBeGreaterThanOrEqual(0);
      expect(node.position.y).toBeGreaterThanOrEqual(0);
    }
  });

  it('computes link and backlink counts in node data', () => {
    const linkIndex = new Map([
      ['/project/a.md', { outgoingLinks: [], targets: ['b.md'], fragmentLinks: [], headings: [] }],
      ['/project/b.md', { outgoingLinks: [], targets: ['a.md'], fragmentLinks: [], headings: [] }],
    ]);
    const result = layoutLinkGraph(
      makeInput({
        linkIndex,
        allFilePaths: ['/project/a.md', '/project/b.md'],
      })
    );
    const nodeA = result.nodes.find((n) => n.data.label === 'a.md');
    expect(nodeA).toBeDefined();
    expect(nodeA!.data.linkCount).toBe(1);
    expect(nodeA!.data.backlinkCount).toBe(1);
  });

  it('places unlinked notes around a connected core in two dimensions', () => {
    const empty = { outgoingLinks: [], targets: [], fragmentLinks: [], headings: [] };
    const linkIndex = new Map([
      ['/project/core.md', { ...empty, targets: ['a.md', 'b.md', 'c.md'] }],
      ...['a.md', 'b.md', 'c.md'].map((name) => [`/project/${name}`, empty] as const),
      ...Array.from({ length: 12 }, (_, i) => [`/project/isolated-${i}.md`, empty] as const),
    ]);
    const input = makeInput({ linkIndex, allFilePaths: [...linkIndex.keys()] });
    const { nodes, edges } = layoutLinkGraph(input);
    const connected = nodes.filter((node) => !node.data.label.startsWith('isolated-'));
    const isolated = nodes.filter((node) => node.data.label.startsWith('isolated-'));
    expect(edges).toHaveLength(3);

    for (const axis of ['x', 'y'] as const) {
      const core = connected.map((node) => node.position[axis]);
      const outside = isolated.map((node) => node.position[axis]);
      expect(Math.min(...outside)).toBeLessThan(Math.min(...core));
      expect(Math.max(...outside)).toBeGreaterThan(Math.max(...core));
    }
    expect(layoutLinkGraph(input).nodes).toEqual(nodes);
  });

  it('keeps same-named notes distinct and connects path-qualified targets to the right file', () => {
    const empty = { outgoingLinks: [], targets: [], fragmentLinks: [], headings: [] };
    const linkIndex = new Map([
      ['/project/index.md', { ...empty, targets: ['architecture/readme.md'] }],
      ['/project/architecture/readme.md', empty],
      ['/project/testing/readme.md', empty],
    ]);
    const { nodes, edges } = layoutLinkGraph(
      makeInput({
        linkIndex,
        allFilePaths: [...linkIndex.keys()],
        brokenLinks: new Map([['/project/index.md', ['architecture/readme.md']]]),
        activeFilePath: '/project/testing/readme.md',
      })
    );
    const readmes = nodes.filter((node) => node.data.label === 'readme.md');
    expect(readmes.map(({ data }) => data.fullPath).sort()).toEqual([
      '/project/architecture/readme.md',
      '/project/testing/readme.md',
    ]);
    expect(nodes.filter(({ data }) => data.isActive).map(({ data }) => data.fullPath)).toEqual([
      '/project/testing/readme.md',
    ]);
    expect(edges).toHaveLength(1);
    expect(nodes.find(({ id }) => id === edges[0].target)?.data.fullPath).toBe(
      '/project/architecture/readme.md'
    );
    expect(nodes.some(({ data }) => data.isBroken)).toBe(false);
  });

  it('does not duplicate nodes', () => {
    const linkIndex = new Map([
      [
        '/project/a.md',
        { outgoingLinks: [], targets: ['b.md', 'b.md'], fragmentLinks: [], headings: [] },
      ],
      ['/project/b.md', { outgoingLinks: [], targets: [], fragmentLinks: [], headings: [] }],
    ]);
    const result = layoutLinkGraph(
      makeInput({
        linkIndex,
        allFilePaths: ['/project/a.md', '/project/b.md'],
      })
    );
    const bNodes = result.nodes.filter((n) => n.data.label === 'b.md');
    expect(bNodes).toHaveLength(1);
  });
});

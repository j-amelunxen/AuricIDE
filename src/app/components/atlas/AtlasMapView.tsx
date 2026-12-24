'use client';

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  MarkerType,
  ReactFlow,
  type NodeTypes,
  type ReactFlowInstance,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  ATLAS_BOX_HEIGHT,
  ATLAS_BOX_WIDTH,
  ATLAS_MIN_ZOOM,
  ATLAS_MORE_HEIGHT,
  atlasExtent,
  atlasShapeFor,
  layoutAtlasMap,
  viewFromTheTop,
  type AtlasBox,
  type AtlasMap,
  type AtlasMore,
} from '@/lib/codeNavigation/atlasMap';
import { AtlasBoxNode, AtlasMoreNode, type AtlasBoxData, type AtlasMoreData } from './AtlasBox';

const nodeTypes: NodeTypes = {
  // XYFlow requires NodeTypes to accept generic node props
  atlasBox: memo(AtlasBoxNode) as NodeTypes[string],
  atlasMore: memo(AtlasMoreNode) as NodeTypes[string],
};

// The whole map is always in view: small maps at their own size, large ones scaled down.
const FIT = { padding: 0.08, minZoom: ATLAS_MIN_ZOOM, maxZoom: 1 };

interface AtlasMapViewProps {
  map: AtlasMap;
  /** The id of the box whose places are listed, if any. */
  listedBoxId: string | null;
  onActivate: (box: AtlasBox, byPointer: boolean) => void;
  onFocusChange: (box: AtlasBox | null) => void;
  onShowList: (more: AtlasMore) => void;
}

// The library gives every drawing the role "application", which takes the
// reading keys of a screen reader away. This drawing is a group of buttons,
// and the library has no setting for that.
const asGroup = (drawing: HTMLDivElement | null) => drawing?.setAttribute('role', 'group');

// Side by side, each line is a curve that ends in an arrow at the declaration.
const CURVE = {
  markerEnd: {
    type: MarkerType.ArrowClosed,
    width: 14,
    height: 14,
    color: 'rgba(255, 255, 255, 0.35)',
  },
};
// In one column a line leaves its box on the left and joins the others on
// their way up to the declaration, the way the lines of a file tree do.
const ELBOW = { type: 'smoothstep' as const, pathOptions: { offset: 0, borderRadius: 8 } };

/**
 * The drawing: the boxes of a map, laid out and connected. It is drawn again
 * only for another map, shape or listed box, not for what goes on around it.
 */
export const AtlasMapView = memo(function AtlasMapView({
  map,
  listedBoxId,
  onActivate,
  onFocusChange,
  onShowList,
}: AtlasMapViewProps) {
  const frame = useRef<HTMLDivElement>(null);
  const flow = useRef<ReactFlowInstance | null>(null);
  const [panel, setPanel] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => setPanel({ width: element.clientWidth, height: element.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    // The divider was dragged or the window resized.
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const shape = atlasShapeFor(panel.width);
  const positions = useMemo(() => layoutAtlasMap(map, shape), [map, shape]);
  const at = (id: string) => positions.get(id)!;

  // Two columns sit in the middle of the panel. One column reads from the top, as a list does.
  const { x, y, zoom } = useMemo(
    () => viewFromTheTop(atlasExtent(map, positions), panel),
    [map, positions, panel]
  );
  // The map fills the room again when the panel changes its size.
  useEffect(() => {
    if (shape === 'below') void flow.current?.setViewport({ x, y, zoom });
    else void flow.current?.fitView(FIT);
  }, [shape, x, y, zoom]);

  // Every box says its size. The library hides a box it has not measured, and
  // it takes each new list of boxes as not measured: a press that also changes
  // the list would lose its box between going down and coming up.
  const nodes = [
    ...map.boxes.map((box) => ({
      id: box.id,
      type: 'atlasBox' as const,
      position: at(box.id),
      width: ATLAS_BOX_WIDTH,
      height: ATLAS_BOX_HEIGHT,
      data: {
        box,
        shape,
        listed: box.id === listedBoxId,
        onActivate,
        onFocusChange,
      } satisfies AtlasBoxData,
    })),
    ...map.more.map((more) => ({
      id: more.id,
      type: 'atlasMore' as const,
      position: at(more.id),
      width: ATLAS_BOX_WIDTH,
      height: ATLAS_MORE_HEIGHT,
      data: { more, shape, onShowList } satisfies AtlasMoreData,
    })),
  ];
  const edges = map.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    className: `atlas-edge atlas-edge--${edge.kind}`,
    // The lines say nothing the boxes do not say: "Used in", "Mentioned in".
    domAttributes: { 'aria-hidden': true },
    ...(shape === 'below' ? ELBOW : CURVE),
  }));

  // The same boxes at the same places are the same drawing: it stays mounted
  // and keeps its view. Other boxes, or another shape, are drawn and fitted anew.
  const drawing = [shape, ...nodes.map((node) => node.id)].join('\n');

  return (
    <div ref={frame} className="atlas-map h-full w-full">
      <ReactFlow
        key={drawing}
        ref={asGroup}
        aria-label={`Map of ${map.symbol.name}`}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onInit={(instance) => {
          flow.current = instance as unknown as ReactFlowInstance;
        }}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        disableKeyboardA11y
        panOnScroll
        zoomOnDoubleClick={false}
        proOptions={{ hideAttribution: true }}
        fitView={shape === 'beside'}
        fitViewOptions={FIT}
        defaultViewport={{ x, y, zoom }}
        minZoom={FIT.minZoom}
        maxZoom={1.5}
      >
        <Background color="rgba(255, 255, 255, 0.07)" gap={20} />
      </ReactFlow>
    </div>
  );
});

/** The relation graph canvas: pans and zooms, lays itself out again when what
 *  it shows changes, and picks out a line, a relation or a path on request.
 *  A click on a line picks it out; again, every line of its relation; again,
 *  nothing. Escape or a click on empty canvas lets go of whatever is picked. */
'use client';

import '@xyflow/react/dist/base.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  MarkerType,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type CoordinateExtent,
  type FitViewOptions,
  type NodeMouseHandler,
  type ReactFlowInstance,
} from '@xyflow/react';
import { CircleAlert, X } from 'lucide-react';
import { ALERT_STYLES } from '@/lib/feedback';
import { VN_RELATION } from '@/lib/enums';
import { display } from '@/lib/format';
import { cn } from '@/lib/utils';
import { still } from '@/lib/viewTransitions';
import { Callout } from '@/components/ui/Callout';
import { floating } from '@/components/ui/Surface';
import { useNavigate } from '@/hooks/useNavigate';
import { usePrefs } from '@/hooks/usePrefs';
import {
  directOnly,
  isSymmetric,
  pathUnion,
  relationCounts,
  subgraph,
  tidyEdges,
  type RelationGraph as Graph,
} from '@/lib/graph';
import type { Laid } from '@/lib/graphLayout';
import { GraphCard, type CardNode } from './GraphCard';
import { GraphLine, PickLine, type Line } from './GraphLine';
import { GraphPanel, type Switches } from './GraphPanel';
import { Overview } from './Overview';
import { relationStyle } from './style';

const NODE_TYPES = { card: GraphCard };
const EDGE_TYPES = { line: GraphLine };

type Focus =
  | { kind: 'edge'; key: string }
  | { kind: 'relation'; relation: string }
  | { kind: 'path'; edges: Set<string>; ends: [string, string] };

/** `heading` is the page's title block, shown at the top of the floating card. */
export function RelationGraph({
  graph,
  heading,
  unofficial = false,
  unofficialHref,
}: {
  graph: Graph;
  heading: React.ReactNode;
  unofficial?: boolean;
  unofficialHref?: string;
}) {
  return (
    <ReactFlowProvider>
      <Canvas
        graph={graph}
        heading={heading}
        unofficial={unofficial}
        unofficialHref={unofficialHref}
      />
    </ReactFlowProvider>
  );
}

function Canvas({
  graph,
  heading,
  unofficial,
  unofficialHref,
}: {
  graph: Graph;
  heading: React.ReactNode;
  unofficial: boolean;
  unofficialHref?: string;
}) {
  const { original, graphCovers, graphYears, graphOverview, set } = usePrefs();
  const navigate = useNavigate();
  const flow = useReactFlow();
  const all = useMemo(() => tidyEdges(graph.edges), [graph]);

  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [labels, setLabels] = useState(true);
  const [direct, setDirect] = useState(false);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [start, setStart] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // Counts "locate" presses, so a second press restarts the ring's timer.
  const [pulse, setPulse] = useState(0);
  const [laid, setLaid] = useState<Laid | null>(null);
  const [failed, setFailed] = useState(false);
  const [layoutAttempt, setLayoutAttempt] = useState(0);
  const retryLayout = () => {
    setFailed(false);
    setLayoutAttempt(n => n + 1);
  };

  // Reachable from root under the current official/unofficial boundary, before
  // per-relation hides: the legend counts only lines that can actually appear
  // on the canvas, while still showing what a hidden relation hides.
  const reachable = useMemo(
    () => subgraph(graph, all, e => unofficial || e.official),
    [graph, all, unofficial],
  );
  const kinds = useMemo(
    () => relationCounts((direct ? directOnly(graph.root, reachable) : reachable).edges),
    [graph.root, reachable, direct],
  );
  const part = useMemo(() => {
    const kept = subgraph(graph, reachable.edges, e => !hidden.has(e.relation));
    return direct ? directOnly(graph.root, kept) : kept;
  }, [graph, reachable.edges, hidden, direct]);

  // Drop a picked path start if a depth or filter change removed it from view.
  const activeStart = useMemo(
    () => (start && part.nodes.some(n => n.id === start) ? start : null),
    [start, part.nodes],
  );

  // ELK is loaded with the first layout rather than with the page; the last
  // layout stays up while the next is worked out.
  useEffect(() => {
    let live = true;
    import('@/lib/graphLayout')
      .then(m => m.layoutGraph(part.nodes, part.edges, { covers: graphCovers, years: graphYears }))
      .then(
        next => {
          if (!live) return;
          setLaid(next);
          setFailed(false);
        },
        () => live && setFailed(true),
      );
    return () => {
      live = false;
    };
  }, [part, graphCovers, graphYears, layoutAttempt]);

  useEffect(() => {
    if (!pulse) return;
    const timer = window.setTimeout(() => setPulse(0), 2000);
    return () => window.clearTimeout(timer);
  }, [pulse]);

  // The first layout is framed at once and shown only then (animated, it slid
  // in from the canvas origin); later ones animate from the current view.
  const framedOnce = useRef(false);
  const [framed, setFramed] = useState(false);
  useEffect(() => {
    if (!laid) return;
    const raf = requestAnimationFrame(() => {
      const first = !framedOnce.current;
      framedOnce.current = true;
      void frame(flow, first ? 0 : 250).then(() => first && setFramed(true));
    });
    return () => cancelAnimationFrame(raf);
  }, [laid, flow]);

  // What is picked out, among what is drawn; a filter that removed it all
  // lets go of it without anything having to clear it.
  const lit = useMemo(() => {
    if (!focus || !laid) return null;
    const edges = new Set<string>();
    const nodes = new Set<string>();
    for (const e of laid.edges) {
      const on =
        focus.kind === 'edge'
          ? e.key === focus.key
          : focus.kind === 'relation'
            ? e.edge.relation === focus.relation
            : focus.edges.has(e.key);
      if (!on) continue;
      edges.add(e.key);
      nodes.add(e.edge.from);
      nodes.add(e.edge.to);
    }
    return edges.size ? { edges, nodes } : null;
  }, [focus, laid]);

  // Viewport stacking order (scoped inside .react-flow__viewport, below panels):
  //   0: dimmed / default edges, dimmed cards
  //   1: focused edges, default edge labels
  //   2: default / focused cards
  //   3: focused edge labels (always above focused lines and adjacent cards)
  const nodes = useMemo<CardNode[]>(() => {
    if (!laid) return [];
    return laid.nodes.map(n => {
      const dim = !!lit && !lit.nodes.has(n.node.id);
      return {
        id: n.node.id,
        type: 'card',
        position: { x: n.x, y: n.y },
        width: laid.card.w,
        height: laid.card.h,
        zIndex: dim ? 0 : 2,
        draggable: false,
        data: {
          node: n.node,
          root: n.node.id === graph.root,
          covers: laid.covers,
          size: laid.card,
          dim,
          picked: n.node.id === activeStart,
          pulse: pulse > 0 && n.node.id === graph.root,
          choosing,
        },
      };
    });
  }, [laid, graph.root, lit, activeStart, pulse, choosing]);

  const edges = useMemo<Line[]>(
    () =>
      (laid?.edges ?? []).map(e => {
        const { colour, dashed } = relationStyle(e.edge.relation);
        const on = !lit || lit.edges.has(e.key);
        const picked = !!lit && on;
        const name = VN_RELATION[e.edge.relation] ?? e.edge.relation;
        return {
          id: e.key,
          source: e.edge.from,
          target: e.edge.to,
          type: 'line',
          zIndex: picked ? 1 : 0,
          markerEnd: isSymmetric(e.edge.relation)
            ? undefined
            : { type: MarkerType.ArrowClosed, color: colour },
          style: {
            stroke: colour,
            strokeWidth: picked ? 2.5 : 1.75,
            strokeDasharray: dashed ? '6 5' : undefined,
            opacity: on ? (e.edge.official ? 0.9 : 0.45) : 0.08,
            transition: 'opacity 200ms',
          },
          data: {
            points: e.points,
            label: e.label,
            text: e.edge.official ? name : `${name} (unofficial)`,
            colour,
            // Crowded labels are hidden, but never on a line that is picked out.
            showLabel: labels && on && (!!lit || e.labelFits),
            lit: picked,
          },
        };
      }),
    [laid, lit, labels],
  );

  // Room to pan the graph's far corners to the middle, and no further.
  const extent = useMemo<CoordinateExtent | undefined>(() => {
    if (!laid || laid.nodes.length === 0) return undefined;
    const margin = 600;
    const xs = laid.nodes.map(n => n.x);
    const ys = laid.nodes.map(n => n.y);
    return [
      [Math.min(...xs) - margin, Math.min(...ys) - margin],
      [Math.max(...xs) + laid.card.w + margin, Math.max(...ys) + laid.card.h + margin],
    ];
  }, [laid]);

  const relationOf = useMemo(
    () => new Map((laid?.edges ?? []).map(e => [e.key, e.edge.relation])),
    [laid],
  );
  const pickLine = useCallback(
    (key: string) => {
      const relation = relationOf.get(key);
      if (!relation) return;
      setFocus(f =>
        f?.kind === 'edge' && f.key === key
          ? { kind: 'relation', relation }
          : f?.kind === 'relation' && f.relation === relation
            ? null
            : { kind: 'edge', key },
      );
    },
    [relationOf],
  );

  const stopChoosing = useCallback(() => {
    setChoosing(false);
    setStart(null);
  }, []);

  const hasLaid = laid !== null;
  const letGo = useCallback(() => {
    setFocus(null);
    setNote(null);
    if (hasLaid) setFailed(false);
    stopChoosing();
  }, [hasLaid, stopChoosing]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== 'Escape') return;
      letGo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [letGo]);

  const onNodeClick: NodeMouseHandler<CardNode> = (_, n) => {
    if (!choosing) return;
    if (!activeStart || activeStart === n.id) {
      setStart(activeStart ? null : n.id);
      setNote(null);
      return;
    }
    const found = pathUnion(part.edges, activeStart, n.id);
    stopChoosing();
    if (found) {
      setFocus({ kind: 'path', edges: found.edges, ends: [activeStart, n.id] });
      setNote(null);
    } else {
      setNote('Those two are not connected by the lines shown.');
    }
  };

  const togglePath = () => {
    if (choosing) {
      stopChoosing();
      setNote(null);
    } else {
      setChoosing(true);
      setFocus(null);
      setNote(null);
    }
  };

  const locate = () => {
    const root = laid?.nodes.find(n => n.node.id === graph.root);
    if (!laid || !root) return;
    void flow.setCenter(root.x + laid.card.w / 2, root.y + laid.card.h / 2, {
      zoom: Math.max(flow.getZoom(), 0.9),
      duration: 400,
    });
    setPulse(p => p + 1);
  };

  const switches: Switches = {
    covers: graphCovers,
    labels,
    years: graphYears,
    direct,
    unofficial,
    overview: graphOverview,
  };
  const onSwitch = (key: keyof Switches) => {
    if (key === 'covers') set({ graphCovers: !graphCovers });
    else if (key === 'years') set({ graphYears: !graphYears });
    else if (key === 'overview') set({ graphOverview: !graphOverview });
    else if (key === 'labels') setLabels(!labels);
    else if (key === 'direct') setDirect(!direct);
    else if (unofficialHref) navigate.push(unofficialHref);
  };

  const toggleRelation = (relation: string) => {
    const next = new Set(hidden);
    if (!next.delete(relation)) next.add(relation);
    setHidden(next);
  };

  const titleOf = (id: string) => {
    const n = graph.nodes.find(x => x.id === id);
    return n ? display(n.title, n.original, original) || id : id;
  };
  const layoutFailed = failed && !!laid;
  // Derive the choosing prompt from `activeStart` so filtering away the picked
  // start immediately reverts the prompt to asking for a start node.
  const choosingNote = choosing
    ? activeStart
      ? 'Now pick where it ends.'
      : 'Pick where the path starts.'
    : null;
  const status =
    (layoutFailed ? 'Re-layout failed — showing previous graph.' : null) ??
    choosingNote ??
    note ??
    (lit && focus ? describe(focus, laid, titleOf) : null);

  return (
    // Still across a change of depth: the new graph arrives by its own
    // re-layout rather than a page fade.
    <div style={still(`graph/${graph.root}/rg`)} className="relative h-full w-full">
      <PickLine.Provider value={pickLine}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          onNodeClick={onNodeClick}
          // As Escape: the path's start and the note about it go too, or a
          // half-picked path stayed, and the next card picked finished it.
          onPaneClick={letGo}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          // Every card stays mounted: culling (onlyRenderVisibleElements)
          // unmounted cards that a new layout moved off screen for a moment, so
          // their covers loaded again; the opening frame shows them all anyway.
          translateExtent={extent}
          minZoom={0.1}
          maxZoom={2}
          colorMode="dark"
          attributionPosition="bottom-left"
          aria-label={`${graph.nodes.length} related visual novels`}
          className={cn(choosing && 'cursor-crosshair', !framed && 'graph-unframed')}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={24}
            size={1}
            color="rgba(255, 255, 255, 0.07)"
          />

          <Panel position="top-left" className="!m-3">
            <GraphPanel
              heading={heading}
              shown={part.nodes.length}
              total={graph.nodes.length}
              switches={switches}
              onSwitch={onSwitch}
              kinds={kinds}
              hidden={hidden}
              onRelation={toggleRelation}
              onShowAll={() => setHidden(new Set())}
              choosing={choosing}
              onPath={togglePath}
              onLocate={locate}
              onFit={() => void frame(flow, 300)}
              onZoomIn={() => void flow.zoomIn({ duration: 200 })}
              onZoomOut={() => void flow.zoomOut({ duration: 200 })}
            />
          </Panel>

          {laid && graphOverview && (
            <Panel position="bottom-right" className="!m-3 hidden md:block">
              <Overview laid={laid} root={graph.root} lit={lit} />
            </Panel>
          )}

          {status && (
            <Panel position="bottom-center" className="!mb-4">
              <div
                role={layoutFailed ? 'alert' : 'status'}
                className={floating(
                  cn(
                    'flex max-w-[min(32rem,calc(100vw-2rem))] items-center gap-2 rounded-full py-1.5 pl-4 pr-1.5 text-xs animate-slide-up-fade',
                    layoutFailed
                      ? cn(ALERT_STYLES.danger.border, ALERT_STYLES.danger.text)
                      : 'text-white',
                  ),
                )}
              >
                {layoutFailed && (
                  <CircleAlert
                    className={cn('size-3.5 shrink-0', ALERT_STYLES.danger.icon)}
                    aria-hidden
                  />
                )}
                <span className="truncate">{status}</span>
                {layoutFailed && (
                  <button
                    type="button"
                    onClick={retryLayout}
                    className="shrink-0 rounded-full bg-white/10 px-2.5 py-0.5 text-2xs font-medium text-white transition-colors hover:bg-white/20"
                  >
                    Try again
                  </button>
                )}
                <button
                  type="button"
                  onClick={letGo}
                  aria-label="Clear"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            </Panel>
          )}
        </ReactFlow>
      </PickLine.Provider>

      {!laid &&
        (failed ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
            <Callout
              layout="panel"
              tone="danger"
              title="The graph could not be laid out"
              onRetry={retryLayout}
              className="pointer-events-auto w-full max-w-sm backdrop-blur-md"
            >
              The layout worker stopped unexpectedly.
            </Callout>
          </div>
        ) : (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted">
            Laying out the graph…
          </p>
        ))}
    </div>
  );
}

/** The whole graph in view, at most life size: the opening frame and Fit agree. */
function frame(flow: Pick<ReactFlowInstance, 'fitView'>, duration: number) {
  return flow.fitView({ padding: fitPadding(), maxZoom: 1, duration });
}

/** Room for the floating card when fitting the graph to the view: beside it
 *  on a wide screen, below it on a phone, where it spans the top. */
function fitPadding(): FitViewOptions['padding'] {
  const card = document.querySelector('[data-graph-card]')?.getBoundingClientRect();
  if (!card) return 0.12;
  return window.matchMedia('(min-width: 768px)').matches
    ? { top: '32px', right: '32px', bottom: '32px', left: `${card.right + 32}px` }
    : { top: `${card.height + 32}px`, right: '16px', bottom: '16px', left: '16px' };
}

function describe(focus: Focus, laid: Laid | null, titleOf: (id: string) => string): string {
  if (focus.kind === 'path') {
    return `Every way from ${titleOf(focus.ends[0])} to ${titleOf(focus.ends[1])}`;
  }
  if (focus.kind === 'relation') {
    return `All lines: ${VN_RELATION[focus.relation] ?? focus.relation} — click again to let go`;
  }
  const e = laid?.edges.find(x => x.key === focus.key)?.edge;
  if (!e) return '';
  const name = VN_RELATION[e.relation] ?? e.relation;
  if (isSymmetric(e.relation)) return `${name}: ${titleOf(e.from)} and ${titleOf(e.to)}`;
  return `${titleOf(e.to)} is a ${name.toLowerCase()} of ${titleOf(e.from)}`;
}

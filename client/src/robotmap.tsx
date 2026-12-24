// The wiring map, built into chat mode (2026-12-12). It first
// shipped as its own Space (Interface Robot Map) — the user's call
// was that it belongs in chat: ask the robot how it works and it
// pulls up the diagram of its own brain, lighting the pieces the
// answer is about. This component is that diagram, docked over
// the chat conversation: pan / pinch-zoom, tap a piece for what
// it does and what it connects to, ask the robot about a piece,
// filter by kind, search — and edit it right there (drag, rename,
// rewire, add, delete, or the raw JSON underneath), saved to the
// same map_doc document every brain pass loads its instruction
// sets from. The map is LIVE (2026-12-12): instruction pieces
// (and library tools) carry their actual guide text in the
// document — tap one in Edit mode to rewrite the real set —
// and the wires from an instruction set into a pass decide
// which passes receive it, so editing the diagram edits what
// the robot runs. The chat page owns when the map
// is open and which pieces an answer lights (focusIds); everything
// else — the document, the view, the editing — lives here.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FIELDS } from "./generated-field-props";
import { api, type ApiResponse } from "./api";


type MapDoc = NonNullable<ApiResponse<typeof api, "getMap">["map"]>;
type MapNode = MapDoc["nodes"][number];
type MapEdge = MapDoc["edges"][number];
type Kind = MapNode["kind"];

const KINDS: { kind: Kind; label: string; plural: string }[] = [
  { kind: "instruction", label: "Instruction set", plural: "Instructions" },
  { kind: "pass", label: "Brain pass", plural: "Brain passes" },
  { kind: "sense", label: "Sense", plural: "Senses" },
  { kind: "tool", label: "Tool", plural: "Tools" },
  { kind: "foundation", label: "Foundation", plural: "Foundation" },
  { kind: "storage", label: "Storage", plural: "Storage" },
];
const kindLabel = (k: Kind) => KINDS.find((x) => x.kind === k)?.label ?? k;
const kindColor = (k: Kind) => `var(--kind-${k})`;

const NODE_W = 212;
const NODE_H = 58;

interface View { x: number; y: number; k: number }

export function RobotMap(props: {
  /** Pieces the latest chat answer is about — lit and centered. */
  focusIds: string[];
  /** Bumps every time an answer (or a "show on the map" tap)
   *  asks the diagram to light its pieces, so the same pieces
   *  can be re-lit and re-centered. */
  focusNonce: number;
  /** Ask the robot about a tapped piece, in the chat below. */
  onAskAbout: (label: string, kind: string) => void;
  expanded: boolean;
  onToggleExpanded: () => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["robot-map"], queryFn: () => api.getMap({}) });
  const server = query.data;

  const [working, setWorking] = useState<MapDoc | null>(null);
  const [baseVersion, setBaseVersion] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [jsonText, setJsonText] = useState("");
  const [jsonError, setJsonError] = useState("");
  const [hiddenKinds, setHiddenKinds] = useState<Set<Kind>>(new Set());
  const [search, setSearch] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [view, setView] = useState<View>({ x: 24, y: 64, k: 0.5 });
  const stageRef = useRef<HTMLDivElement>(null);
  const fittedFor = useRef(0);

  // Adopt the server document whenever it changes and we have no
  // unsaved edits of our own in flight.
  useEffect(() => {
    if (server?.map && server.version !== baseVersion && !dirty) {
      setWorking(server.map);
      setBaseVersion(server.version);
    }
  }, [server, baseVersion, dirty]);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["robot-map"] });
  const adopt = (res: ApiResponse<typeof api, "getMap">) => {
    if (res.map) {
      setWorking(res.map);
      setBaseVersion(res.version);
      setDirty(false);
    }
    invalidate();
  };
  const seed = useMutation({
    mutationFn: () => api.seedMap({}),
    onSuccess: (res) => { adopt(res); setNotice("Map loaded — the robot as it stands."); },
    onError: (e) => setNotice(`Couldn't load the map: ${e.message}`),
  });
  const save = useMutation({
    // baseVersion is the loaded document's version: saving over a
    // newer stored version (another tab/device saved first) is
    // rejected server-side instead of silently overwriting it.
    mutationFn: (map: MapDoc) => api.saveMap({ map, baseVersion }),
    onSuccess: (res) => { adopt(res); setNotice("Saved — and live. The robot runs this map now: instruction text and wires included."); },
    onError: (e) => setNotice(`Couldn't save: ${e.message}`),
  });
  const reset = useMutation({
    mutationFn: () => api.resetMap({}),
    onSuccess: (res) => {
      adopt(res);
      setConfirmReset(false);
      setSelectedId(null);
      setNotice("Reset to the extracted robot map.");
    },
    onError: (e) => setNotice(`Couldn't reset: ${e.message}`),
  });

  // First open in the app: load the extracted map by itself —
  // the diagram just appears in chat, no separate load step.
  // seedMap only inserts when nothing is stored, so this can
  // never overwrite edits; a failure leaves the retry below.
  const seedTried = useRef(false);
  useEffect(() => {
    if (server && !server.map && !seedTried.current && !seed.isPending) {
      seedTried.current = true;
      seed.mutate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server]);

  const map = working;
  const focusSet = useMemo(() => new Set(props.focusIds), [props.focusIds]);
  const focusNeighbors = useMemo(() => {
    const out = new Set<string>();
    if (!map) return out;
    for (const e of map.edges) {
      if (focusSet.has(e.from)) out.add(e.to);
      if (focusSet.has(e.to)) out.add(e.from);
    }
    return out;
  }, [map, focusSet]);
  const selected = map?.nodes.find((n) => n.id === selectedId) ?? null;
  const neighbors = useMemo(() => {
    if (!map || !selectedId) return new Set<string>();
    const s = new Set<string>([selectedId]);
    for (const e of map.edges) {
      if (e.from === selectedId) s.add(e.to);
      if (e.to === selectedId) s.add(e.from);
    }
    return s;
  }, [map, selectedId]);
  const searchHits = useMemo(() => {
    if (!map || !search.trim()) return new Set<string>();
    const q = search.trim().toLowerCase();
    return new Set(map.nodes.filter((n) => n.label.toLowerCase().includes(q) || n.id.includes(q)).map((n) => n.id));
  }, [map, search]);

  const fit = (doc: MapDoc) => {
    const stage = stageRef.current;
    if (!stage || doc.nodes.length === 0) return;
    const minX = Math.min(...doc.nodes.map((n) => n.x));
    const minY = Math.min(...doc.nodes.map((n) => n.y)) - 44;
    const maxX = Math.max(...doc.nodes.map((n) => n.x)) + NODE_W;
    const maxY = Math.max(...doc.nodes.map((n) => n.y)) + NODE_H;
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    const k = Math.max(0.08, Math.min((w - 24) / (maxX - minX), (h - 24) / (maxY - minY), 1));
    setView({ k, x: (w - (maxX - minX) * k) / 2 - minX * k, y: (h - (maxY - minY) * k) / 2 - minY * k });
  };

  useEffect(() => {
    if (map && fittedFor.current !== baseVersion) {
      fittedFor.current = baseVersion;
      fit(map);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, baseVersion]);

  const centerOn = (node: MapNode) => {
    const stage = stageRef.current;
    if (!stage) return;
    const k = Math.max(view.k, 0.7);
    setView({ k, x: stage.clientWidth / 2 - (node.x + NODE_W / 2) * k, y: stage.clientHeight / 2 - (node.y + NODE_H / 2) * k });
  };

  /** Frame a set of pieces: fit their bounding box in the stage
   *  (a single piece centers at a readable zoom). */
  const centerOnNodes = (nodes: MapNode[]) => {
    const stage = stageRef.current;
    if (!stage || nodes.length === 0) return;
    const minX = Math.min(...nodes.map((n) => n.x));
    const minY = Math.min(...nodes.map((n) => n.y));
    const maxX = Math.max(...nodes.map((n) => n.x)) + NODE_W;
    const maxY = Math.max(...nodes.map((n) => n.y)) + NODE_H;
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    // A broad lighting (pieces across every column) would fit
    // only at a zoom where nothing reads; floor it at a
    // readable zoom centered on the lit pieces — the glow and
    // wires carry the eye, pan/pinch does the rest.
    const k = Math.max(
      0.34,
      clampK(Math.min((w - 48) / (maxX - minX), (h - 48) / (maxY - minY), 0.85)),
    );
    setView({
      k,
      x: w / 2 - ((minX + maxX) / 2) * k,
      y: h / 2 - ((minY + maxY) / 2) * k,
    });
  };

  // An answer lit its pieces: clear any tapped selection and
  // frame the lit pieces, once the document is in hand (the map
  // may still be seeding when the answer lands).
  const appliedFocus = useRef(0);
  useEffect(() => {
    if (!map || props.focusNonce === 0) return;
    if (appliedFocus.current === props.focusNonce) return;
    appliedFocus.current = props.focusNonce;
    setSelectedId(null);
    const lit = map.nodes.filter((n) => focusSet.has(n.id));
    if (lit.length > 0) centerOnNodes(lit);
    else fit(map);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, props.focusNonce, focusSet]);

  // Expanding over the chat (or shrinking back) rescales the
  // diagram around its center by the stage's height change, so
  // the map actually grows into the room instead of sitting at
  // the small panel's zoom in a bigger frame.
  const viewRef = useRef(view);
  viewRef.current = view;
  const stageSizeRef = useRef<{ w: number; h: number; expanded: boolean } | null>(null);
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const prev = stageSizeRef.current;
    stageSizeRef.current = {
      w: stage.clientWidth,
      h: stage.clientHeight,
      expanded: props.expanded,
    };
    if (!prev || prev.expanded === props.expanded || prev.h === 0) return;
    const v = viewRef.current;
    const k = clampK(v.k * (stage.clientHeight / prev.h));
    const wx = (prev.w / 2 - v.x) / v.k;
    const wy = (prev.h / 2 - v.y) / v.k;
    setView({
      k,
      x: stage.clientWidth / 2 - wx * k,
      y: stage.clientHeight / 2 - wy * k,
    });
  }, [props.expanded, map]);

  const mutate = (next: MapDoc) => {
    setWorking(next);
    setDirty(true);
    setNotice("");
  };

  // ---- pan / pinch / node-drag ----
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    mode: "pan" | "node" | "pinch";
    startX: number; startY: number;
    view: View;
    nodeId?: string;
    nodeStart?: { x: number; y: number };
    moved: boolean;
    pinchDist?: number;
  } | null>(null);

  const onPointerDown = (e: RPointerEvent, nodeId?: string) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      if (a && b) {
        gesture.current = {
          mode: "pinch", startX: (a.x + b.x) / 2, startY: (a.y + b.y) / 2,
          view, moved: true, pinchDist: Math.hypot(a.x - b.x, a.y - b.y),
        };
      }
      return;
    }
    const node = nodeId ? map?.nodes.find((n) => n.id === nodeId) : undefined;
    gesture.current = {
      mode: editMode && node ? "node" : "pan",
      startX: e.clientX, startY: e.clientY, view,
      nodeId, nodeStart: node ? { x: node.x, y: node.y } : undefined,
      moved: false,
    };
  };

  const onPointerMove = (e: RPointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;
    if (g.mode === "pinch" && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      if (!a || !b || !g.pinchDist) return;
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const k = clampK(g.view.k * (dist / g.pinchDist));
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const stage = stageRef.current;
      const rect = stage?.getBoundingClientRect();
      const ox = rect ? g.startX - rect.left : g.startX;
      const oy = rect ? g.startY - rect.top : g.startY;
      const wx = (ox - g.view.x) / g.view.k;
      const wy = (oy - g.view.y) / g.view.k;
      setView({ k, x: cx - (rect?.left ?? 0) - wx * k, y: cy - (rect?.top ?? 0) - wy * k });
      return;
    }
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (Math.hypot(dx, dy) > 5) g.moved = true;
    if (!g.moved) return;
    if (g.mode === "pan") {
      setView({ ...g.view, x: g.view.x + dx, y: g.view.y + dy });
    } else if (g.mode === "node" && g.nodeId && g.nodeStart && map) {
      const nx = Math.round(g.nodeStart.x + dx / view.k);
      const ny = Math.round(g.nodeStart.y + dy / view.k);
      setWorking({
        ...map,
        nodes: map.nodes.map((n) => (n.id === g.nodeId ? { ...n, x: nx, y: ny } : n)),
      });
      setDirty(true);
    }
  };

  const onPointerUp = (e: RPointerEvent) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (pointers.current.size === 0) gesture.current = null;
    if (!g || g.moved) return;
    if (g.nodeId) setSelectedId(g.nodeId === selectedId ? null : g.nodeId);
    else setSelectedId(null);
  };

  const zoomBy = (factor: number) => {
    const stage = stageRef.current;
    if (!stage) return;
    const cx = stage.clientWidth / 2;
    const cy = stage.clientHeight / 2;
    const k = clampK(view.k * factor);
    const wx = (cx - view.x) / view.k;
    const wy = (cy - view.y) / view.k;
    setView({ k, x: cx - wx * k, y: cy - wy * k });
  };

  // ---- editing helpers ----
  const addNode = () => {
    if (!map) return;
    const stage = stageRef.current;
    const cx = stage ? (stage.clientWidth / 2 - view.x) / view.k - NODE_W / 2 : 0;
    const cy = stage ? (stage.clientHeight / 2 - view.y) / view.k - NODE_H / 2 : 0;
    let i = map.nodes.length + 1;
    while (map.nodes.some((n) => n.id === `node-${i}`)) i++;
    const node: MapNode = {
      id: `node-${i}`, label: "New piece", kind: "foundation",
      detail: "", x: Math.round(cx), y: Math.round(cy),
    };
    mutate({ ...map, nodes: [...map.nodes, node] });
    setSelectedId(node.id);
  };

  const patchNode = (id: string, patch: Partial<MapNode>) => {
    if (!map) return;
    mutate({ ...map, nodes: map.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) });
  };

  const deleteNode = (id: string) => {
    if (!map) return;
    mutate({
      ...map,
      nodes: map.nodes.filter((n) => n.id !== id),
      edges: map.edges.filter((e) => e.from !== id && e.to !== id),
    });
    setSelectedId(null);
  };

  const applyJson = () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch (err) {
      setJsonError(`Not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    const doc = parsed as MapDoc;
    if (!doc || !Array.isArray(doc.nodes) || !Array.isArray(doc.edges)) {
      setJsonError('The document needs "nodes" and "edges" arrays.');
      return;
    }
    setJsonError("");
    setWorking(doc);
    setDirty(true);
    save.mutate(doc);
  };

  const openJson = () => {
    if (map) setJsonText(JSON.stringify(map, null, 2));
    setJsonError("");
    setShowJson(true);
  };

  if (query.isPending || (!map && !query.error && (seed.isPending || !seedTried.current))) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-[var(--stage)] p-6 text-center">
        <div aria-hidden className="h-12 w-12 rounded-full border-2 border-[var(--accent)] shadow-[0_0_32px_var(--accent)]" style={{ animation: "track-pulse 1.2s ease-in-out infinite" }} />
        <p className="text-sm text-[var(--dim)]">Wiring up the map…</p>
      </div>
    );
  }
  if (query.error || !map) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-[var(--stage)] p-6 text-center">
        <p className="text-sm text-[var(--text)]">
          Couldn't load the map{query.error ? `: ${query.error.message}` : ""}.
        </p>
        <button
          type="button"
          className="rounded-full bg-[var(--accent)] px-4 py-2 font-semibold text-[var(--on-accent)]"
          onClick={() => {
            seedTried.current = false;
            if (query.error) void query.refetch();
            else seed.mutate();
          }}
        >
          Try again
        </button>
        <button type="button" className={btn(false)} onClick={props.onClose}>
          Close the map
        </button>
      </div>
    );
  }

  const counts = KINDS.map(({ kind, plural }) => ({
    kind, plural, n: map.nodes.filter((x) => x.kind === kind).length,
  })).filter((c) => c.n > 0);
  const colHeaders = KINDS.map(({ kind, plural }) => {
    const nodes = map.nodes.filter((n) => n.kind === kind);
    if (!nodes.length) return null;
    return { kind, plural, x: Math.min(...nodes.map((n) => n.x)), y: Math.min(...nodes.map((n) => n.y)) - 40 };
  }).filter((h): h is NonNullable<typeof h> => h !== null);

  const nodeById = new Map(map.nodes.map((n) => [n.id, n]));
  const edgePath = (e: MapEdge) => {
    const a = nodeById.get(e.from);
    const b = nodeById.get(e.to);
    if (!a || !b) return "";
    const forward = b.x >= a.x;
    const x1 = forward ? a.x + NODE_W : a.x;
    const y1 = a.y + NODE_H / 2;
    const x2 = forward ? b.x : b.x + NODE_W;
    const y2 = b.y + NODE_H / 2;
    const bend = Math.max(40, Math.abs(x2 - x1) / 2);
    const dir = forward ? 1 : -1;
    return `M ${x1} ${y1} C ${x1 + bend * dir} ${y1}, ${x2 - bend * dir} ${y2}, ${x2} ${y2}`;
  };
  const edgeLit = (e: MapEdge) =>
    selectedId !== null
      ? e.from === selectedId || e.to === selectedId
      : focusSet.has(e.from) || focusSet.has(e.to);
  const edgeDim = (e: MapEdge) => {
    const a = nodeById.get(e.from);
    const b = nodeById.get(e.to);
    if (a && hiddenKinds.has(a.kind)) return true;
    if (b && hiddenKinds.has(b.kind)) return true;
    if (selectedId && !edgeLit(e)) return true;
    if (!selectedId && focusSet.size > 0 && !edgeLit(e)) return true;
    return false;
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--stage)]">
        {/* Toolbar */}
        <header className="z-20 shrink-0 border-b border-[var(--border)] bg-[var(--surface)] px-3 pb-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 pt-2">
            <p className="text-sm font-bold text-[var(--text)]">My wiring</p>
            <p className="hidden font-mono text-[11px] text-[var(--dim)] min-[430px]:block" aria-label="Map counts">
              {map.nodes.length} pieces · {map.edges.length} wires
              {dirty ? " · unsaved" : ""}
            </p>
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <button type="button" aria-pressed={editMode} onClick={() => setEditMode(!editMode)}
                className={btn(editMode)}>
                {editMode ? "Done editing" : "Edit"}
              </button>
              {editMode && (
                <button type="button" onClick={addNode} className={btn(false)}>+ Piece</button>
              )}
              <button type="button" aria-pressed={showJson} onClick={() => (showJson ? setShowJson(false) : openJson())}
                className={btn(showJson)}>
                JSON
              </button>
              <button type="button" aria-pressed={showFilters} aria-label="Toggle kind filters and piece search" onClick={() => setShowFilters((f) => !f)} className={btn(showFilters)}>
                Filter
              </button>
              {dirty && (
                <button type="button" disabled={save.isPending} onClick={() => save.mutate(map)}
                  className="min-h-9 rounded-full bg-[var(--accent)] px-4 font-semibold text-[var(--on-accent)] disabled:opacity-50">
                  {save.isPending ? "Saving…" : "Save"}
                </button>
              )}
            </div>
          </div>
          {showFilters && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {counts.map(({ kind, plural, n }) => (
              <button key={kind} type="button" aria-pressed={!hiddenKinds.has(kind)}
                aria-label={`Toggle ${plural}`}
                onClick={() => {
                  const next = new Set(hiddenKinds);
                  if (next.has(kind)) next.delete(kind); else next.add(kind);
                  setHiddenKinds(next);
                }}
                className="font-mono min-h-8 rounded-full border px-2.5 text-xs"
                style={{
                  borderColor: kindColor(kind),
                  color: hiddenKinds.has(kind) ? "var(--dim)" : kindColor(kind),
                  opacity: hiddenKinds.has(kind) ? 0.45 : 1,
                }}>
                ● {plural} {n}
              </button>
            ))}
            <input
              aria-label="Search pieces"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                const first = map.nodes.find((n) => searchHits.has(n.id));
                if (first) { setSelectedId(first.id); centerOn(first); }
              }}
              placeholder="Search…"
              className="ml-auto min-h-8 w-32 rounded-full border border-[var(--border)] bg-[var(--panel)] px-3 text-sm text-[var(--text)]"
            />
          </div>
          )}
          {notice && <p role="status" className="mt-1.5 text-sm text-[var(--dim)]">{notice}</p>}
          {editMode && (
            <p className="mt-1 text-xs text-[var(--dim)]">
              Drag pieces to move them. Tap one to rename it, rewire it, or delete it — instruction pieces carry their real guide text, editable right there. Then Save: edits go live on the robot's next pass.
            </p>
          )}
        </header>

        <div className="relative flex min-h-0 flex-1">
          {/* Stage */}
          <div
            ref={stageRef}
            role="application"
            aria-label="Interface Robot wiring diagram. Drag to pan, pinch or use zoom buttons, tap a piece for details."
            className="relative min-w-0 flex-1 touch-none overflow-hidden"
            style={{ background: "var(--stage)" }}
            onPointerDown={(e) => onPointerDown(e)}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onWheel={(e) => {
              const rect = stageRef.current?.getBoundingClientRect();
              if (!rect) return;
              const cx = e.clientX - rect.left;
              const cy = e.clientY - rect.top;
              const k = clampK(view.k * Math.exp(-e.deltaY * 0.0015));
              const wx = (cx - view.x) / view.k;
              const wy = (cy - view.y) / view.k;
              setView({ k, x: cx - wx * k, y: cy - wy * k });
            }}
          >
            <div
              className="absolute left-0 top-0 origin-top-left"
              style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, width: 1, height: 1 }}
            >
              {colHeaders.map((h) => (
                <div key={h.kind} aria-hidden className="font-mono absolute whitespace-nowrap text-[15px] font-bold uppercase tracking-widest"
                  style={{ left: h.x, top: h.y, color: kindColor(h.kind), opacity: hiddenKinds.has(h.kind) ? 0.25 : 0.9 }}>
                  {h.plural}
                </div>
              ))}
              <svg className="absolute left-0 top-0 overflow-visible" width="1" height="1" aria-hidden>
                {map.edges.map((e, i) => (
                  <path key={i} d={edgePath(e)} fill="none"
                    stroke={edgeLit(e) ? "var(--accent)" : "var(--wire)"}
                    strokeWidth={edgeLit(e) ? 2.6 : 1.4}
                    opacity={edgeDim(e) ? 0.07 : edgeLit(e) ? 0.95 : 0.55} />
                ))}
                {map.edges.filter(edgeLit).map((e, i) => {
                  const b = nodeById.get(e.to);
                  if (!b) return null;
                  return <circle key={i} cx={b.x} cy={b.y + NODE_H / 2} r={4} fill="var(--accent)" />;
                })}
              </svg>
              {map.edges.filter((e) => edgeLit(e) && e.label).map((e, i) => {
                const a = nodeById.get(e.from);
                const b = nodeById.get(e.to);
                if (!a || !b) return null;
                return (
                  <div key={i} aria-hidden className="font-mono absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-[var(--panel)] px-2 py-0.5 text-[11px] text-[var(--accent)]"
                    style={{ left: (a.x + b.x + NODE_W) / 2, top: (a.y + b.y) / 2 + NODE_H / 2 }}>
                    {e.label}
                  </div>
                );
              })}
              {map.nodes.map((n) => {
                const isSel = n.id === selectedId;
                const isLit = !isSel && selectedId === null && focusSet.has(n.id);
                const dimmed =
                  hiddenKinds.has(n.kind) ||
                  (selectedId !== null && !neighbors.has(n.id)) ||
                  (selectedId === null && focusSet.size > 0 && !focusSet.has(n.id) && !focusNeighbors.has(n.id)) ||
                  (searchHits.size > 0 && !searchHits.has(n.id));
                return (
                  <button
                    key={n.id}
                    type="button"
                    aria-label={`${n.label}, ${kindLabel(n.kind)}${isLit ? ", lit by the answer" : ""}`}
                    aria-pressed={isSel}
                    onPointerDown={(e) => { e.stopPropagation(); onPointerDown(e, n.id); }}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={onPointerUp}
                    className={`absolute flex flex-col justify-center rounded-xl border-2 px-3 text-left${isLit ? " map-focus-lit" : ""}`}
                    style={{
                      left: n.x, top: n.y, width: NODE_W, height: NODE_H,
                      background: "var(--surface)",
                      borderColor: kindColor(n.kind),
                      opacity: dimmed ? 0.14 : 1,
                      boxShadow: isSel
                        ? `0 0 0 2px var(--bg), 0 0 22px ${kindColor(n.kind)}`
                        : `0 0 10px color-mix(in srgb, ${kindColor(n.kind)} 35%, transparent)`,
                      ["--map-glow" as string]: kindColor(n.kind),
                      cursor: editMode ? "grab" : "pointer",
                      touchAction: "none",
                    } as CSSProperties}
                  >
                    <span className="truncate text-[15px] font-semibold leading-tight text-[var(--text)]">{n.label}</span>
                    <span className="font-mono truncate text-[11px] uppercase tracking-wide" style={{ color: kindColor(n.kind) }}>
                      {kindLabel(n.kind)} · {n.id}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* View controls float on the stage, so the toolbar
              stays one row and the diagram keeps the height. */}
          <div className="absolute bottom-2 left-2 z-[5] flex flex-col items-start gap-1.5">
            <button type="button" aria-pressed={props.expanded} aria-label={props.expanded ? "Shrink the map back over the chat" : "Expand the map over the chat"} onClick={props.onToggleExpanded}
              className="min-h-9 rounded-full border border-[var(--border)] bg-[var(--surface)]/90 px-3 text-[13px] font-medium text-[var(--text)] shadow-lg backdrop-blur-sm">
              {props.expanded ? "Shrink" : "Expand"}
            </button>
            <button type="button" aria-label="Close the map" onClick={props.onClose}
              className="flex min-h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)]/90 text-[13px] text-[var(--text)] shadow-lg backdrop-blur-sm">
              ✕
            </button>
            <button type="button" aria-label="Fit the whole map" onClick={() => fit(map)}
              className="min-h-9 rounded-full border border-[var(--border)] bg-[var(--surface)]/90 px-3 text-[13px] font-medium text-[var(--text)] shadow-lg backdrop-blur-sm">
              Fit
            </button>
            <button type="button" aria-label="Zoom in" onClick={() => zoomBy(1.3)}
              className="flex min-h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)]/90 text-base text-[var(--text)] shadow-lg backdrop-blur-sm">
              +
            </button>
            <button type="button" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.3)}
              className="flex min-h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)]/90 text-base text-[var(--text)] shadow-lg backdrop-blur-sm">
              −
            </button>
          </div>

          {/* Detail / editor panel */}
          {selected && !showJson && (
            <aside aria-label={`Details for ${selected.label}`}
              className="absolute inset-x-0 bottom-0 z-10 max-h-[68%] overflow-y-auto border-t border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-lg font-bold text-[var(--text)]">{selected.label}</h2>
                  <p className="font-mono text-xs uppercase tracking-wide" style={{ color: kindColor(selected.kind) }}>
                    {kindLabel(selected.kind)} · {selected.id}
                  </p>
                </div>
                <button type="button" aria-label="Close details" onClick={() => setSelectedId(null)} className={btn(false)}>✕</button>
              </div>
              {selected.detail && <p className="mt-2 text-sm leading-relaxed text-[var(--text)]">{selected.detail}</p>}
              {(selected.kind === "instruction" || selected.kind === "tool") && (
                <details className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--panel)] px-3 py-2">
                  <summary className="cursor-pointer text-sm font-semibold text-[var(--text)]">
                    The actual instruction text
                    {selected.text?.trim() ? "" : " — cleared, switched off"}
                  </summary>
                  {selected.text?.trim() ? (
                    <p className="font-mono mt-2 whitespace-pre-wrap text-xs leading-relaxed text-[var(--dim)]">
                      {selected.text}
                    </p>
                  ) : (
                    <p className="mt-2 text-sm text-[var(--dim)]">
                      This set's text is empty, so no pass receives it. Edit the piece to write it back in.
                    </p>
                  )}
                </details>
              )}
              <button
                type="button"
                onClick={() => props.onAskAbout(selected.label, kindLabel(selected.kind))}
                className="mt-3 min-h-10 rounded-full bg-[var(--accent)] px-4 font-semibold text-[var(--on-accent)]"
              >
                Ask about this piece
              </button>

              <ConnectionList
                title="Feeds into"
                edges={map.edges.filter((e) => e.from === selected.id)}
                other={(e) => e.to}
                map={map}
                editMode={editMode}
                onJump={(id) => { setSelectedId(id); const n = nodeById.get(id); if (n) centerOn(n); }}
                onRemove={(e) => mutate({ ...map, edges: map.edges.filter((x) => x !== e) })}
              />
              <ConnectionList
                title="Fed by"
                edges={map.edges.filter((e) => e.to === selected.id)}
                other={(e) => e.from}
                map={map}
                editMode={editMode}
                onJump={(id) => { setSelectedId(id); const n = nodeById.get(id); if (n) centerOn(n); }}
                onRemove={(e) => mutate({ ...map, edges: map.edges.filter((x) => x !== e) })}
              />

              {editMode ? (
                <NodeEditor
                  node={selected}
                  map={map}
                  onPatch={(patch) => patchNode(selected.id, patch)}
                  onDelete={() => deleteNode(selected.id)}
                  onConnect={(toId, label) =>
                    mutate({ ...map, edges: [...map.edges, label ? { from: selected.id, to: toId, label } : { from: selected.id, to: toId }] })
                  }
                />
              ) : (
                <p className="mt-3 text-xs text-[var(--dim)]">
                  Tap Edit up top to move, rename, or rewire this piece
                  {selected.kind === "instruction" || selected.kind === "tool"
                    ? " — and to rewrite its actual instruction text. Edits go live when you Save."
                    : "."}
                </p>
              )}
            </aside>
          )}

          {/* JSON panel */}
          {showJson && (
            <aside aria-label="Map JSON editor"
              className="absolute inset-0 z-10 flex flex-col bg-[var(--panel)] p-4">
              <div className="flex items-center gap-2">
                <h2 className="flex-1 text-lg font-bold text-[var(--text)]">The JSON underneath</h2>
                <button type="button" aria-label="Close JSON editor" onClick={() => setShowJson(false)} className={btn(false)}>✕</button>
              </div>
              <p className="mt-1 text-sm text-[var(--dim)]">
                Nodes, edges, positions, instruction texts — this document <em>is</em> the diagram, and the robot's instruction ledger. Edit it, apply it: the picture follows, and so does the robot.
              </p>
              <textarea
                aria-label="Map JSON"
                value={jsonText}
                onChange={(e) => setJsonText(e.target.value)}
                spellCheck={false}
                className="font-mono mt-3 min-h-0 flex-1 resize-none rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-xs leading-relaxed text-[var(--text)]"
              />
              {jsonError && <p role="alert" className="mt-2 text-sm text-red-500">{jsonError}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" disabled={save.isPending} onClick={applyJson}
                  className="min-h-10 rounded-full bg-[var(--accent)] px-5 font-semibold text-[var(--on-accent)] disabled:opacity-50">
                  {save.isPending ? "Applying…" : "Apply & save"}
                </button>
                <button type="button" className={btn(false)}
                  onClick={() => {
                    void navigator.clipboard?.writeText(jsonText).then(
                      () => setNotice("JSON copied."),
                      () => setNotice("Copy didn't work here — select the text and copy it manually."),
                    );
                  }}>
                  Copy JSON
                </button>
                {confirmReset ? (
                  <>
                    <button type="button" disabled={reset.isPending} onClick={() => reset.mutate()}
                      className="min-h-10 rounded-full bg-red-600 px-4 font-semibold text-white disabled:opacity-50">
                      Yes, reset it
                    </button>
                    <button type="button" className={btn(false)} onClick={() => setConfirmReset(false)}>Keep mine</button>
                  </>
                ) : (
                  <button type="button" className={btn(false)} onClick={() => setConfirmReset(true)}>
                    Reset to extracted map
                  </button>
                )}
              </div>
              {confirmReset && (
                <p className="mt-2 text-sm text-[var(--dim)]">Reset throws away your edits — instruction texts and wiring included — and reloads the robot map as extracted from its source.</p>
              )}
            </aside>
          )}
        </div>
    </div>
  );
}

function clampK(k: number) {
  return Math.min(2.5, Math.max(0.06, k));
}

function btn(active: boolean) {
  return `min-h-8 rounded-full border px-3 text-[13px] font-medium ${
    active
      ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]"
      : "border-[var(--border)] bg-[var(--panel)] text-[var(--text)]"
  }`;
}

function ConnectionList(props: {
  title: string;
  edges: MapEdge[];
  other: (e: MapEdge) => string;
  map: MapDoc;
  editMode: boolean;
  onJump: (id: string) => void;
  onRemove: (e: MapEdge) => void;
}) {
  if (props.edges.length === 0) return null;
  return (
    <div className="mt-3">
      <h3 className="font-mono text-xs uppercase tracking-widest text-[var(--dim)]">{props.title}</h3>
      <ul className="mt-1.5 space-y-1">
        {props.edges.map((e, i) => {
          const id = props.other(e);
          const node = props.map.nodes.find((n) => n.id === id);
          return (
            <li key={i} className="flex items-center gap-1.5">
              <button type="button" onClick={() => props.onJump(id)}
                className="min-h-9 flex-1 truncate rounded-lg border border-[var(--border)] bg-[var(--panel)] px-2.5 text-left text-sm text-[var(--text)]">
                <span aria-hidden style={{ color: node ? kindColor(node.kind) : undefined }}>● </span>
                {node?.label ?? id}
                {e.label ? <span className="text-[var(--dim)]"> — {e.label}</span> : null}
              </button>
              {props.editMode && (
                <button type="button" aria-label={`Remove wire to ${node?.label ?? id}`}
                  onClick={() => props.onRemove(e)} className={btn(false)}>✕</button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function NodeEditor(props: {
  node: MapNode;
  map: MapDoc;
  onPatch: (patch: Partial<MapNode>) => void;
  onDelete: () => void;
  onConnect: (toId: string, label: string) => void;
}) {
  const [connectTo, setConnectTo] = useState("");
  const [wireLabel, setWireLabel] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const others = props.map.nodes.filter((n) => n.id !== props.node.id);
  return (
    <div className="mt-4 space-y-3 border-t border-[var(--border)] pt-3">
      <div>
        <label htmlFor="node-label" className="font-mono text-xs uppercase tracking-widest text-[var(--dim)]">Name</label>
        <input id="node-label" {...FIELDS.saveMap.map.nodes.label} value={props.node.label}
          onChange={(e) => props.onPatch({ label: e.target.value })}
          className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--panel)] px-3 py-2 text-[var(--text)]" />
      </div>
      <div>
        <label htmlFor="node-kind" className="font-mono text-xs uppercase tracking-widest text-[var(--dim)]">Kind</label>
        <select id="node-kind" value={props.node.kind}
          onChange={(e) => props.onPatch({ kind: e.target.value as Kind })}
          className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--panel)] px-3 py-2 text-[var(--text)]">
          {KINDS.map(({ kind, label }) => (
            <option key={kind} value={kind}>{label}</option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="node-detail" className="font-mono text-xs uppercase tracking-widest text-[var(--dim)]">What it does</label>
        <textarea id="node-detail" {...FIELDS.saveMap.map.nodes.detail} value={props.node.detail} rows={4}
          onChange={(e) => props.onPatch({ detail: e.target.value })}
          className="mt-1 w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--panel)] px-3 py-2 text-sm text-[var(--text)]" />
      </div>
      {(props.node.kind === "instruction" || props.node.kind === "tool") && (
        <div>
          <label htmlFor="node-text" className="font-mono text-xs uppercase tracking-widest text-[var(--dim)]">
            Instruction text — the real set
          </label>
          <textarea id="node-text" {...FIELDS.saveMap.map.nodes.text} value={props.node.text ?? ""} rows={10}
            onChange={(e) => props.onPatch({ text: e.target.value })}
            placeholder="Write the instruction set the robot should run…"
            className="font-mono mt-1 w-full resize-y rounded-lg border border-[var(--kind-instruction)] bg-[var(--panel)] px-3 py-2 text-xs leading-relaxed text-[var(--text)]" />
          <p className="mt-1 text-xs text-[var(--dim)]">
            {props.node.kind === "tool"
              ? "This is the app's full instruction set, handed to the robot whenever the app is in play. Rewrite it and Save — the robot runs your version."
              : "This exact text is handed to every brain pass this piece is wired into. Rewrite it, rewire it, or clear it to switch the set off — then Save, and the robot runs your version."}
            {props.node.id === "ins-library"
              ? " The {{app pointers}} line is where the app catalog's one-line pointers are spliced in."
              : ""}
          </p>
        </div>
      )}
      <div>
        <label htmlFor="wire-to" className="font-mono text-xs uppercase tracking-widest text-[var(--dim)]">Wire this piece into…</label>
        <div className="mt-1 flex gap-1.5">
          <select id="wire-to" value={connectTo} onChange={(e) => setConnectTo(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--panel)] px-2 py-2 text-sm text-[var(--text)]">
            <option value="">Pick a piece…</option>
            {others.map((n) => (
              <option key={n.id} value={n.id}>{n.label} ({kindLabel(n.kind)})</option>
            ))}
          </select>
          <button type="button" disabled={!connectTo}
            onClick={() => { props.onConnect(connectTo, wireLabel.trim()); setConnectTo(""); setWireLabel(""); }}
            className="min-h-10 shrink-0 rounded-full bg-[var(--accent)] px-4 font-semibold text-[var(--on-accent)] disabled:opacity-40">
            Wire
          </button>
        </div>
        <input aria-label="Wire label (optional)" {...FIELDS.saveMap.map.edges.label} value={wireLabel}
          onChange={(e) => setWireLabel(e.target.value)} placeholder="Wire label (optional)"
          className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--panel)] px-3 py-2 text-sm text-[var(--text)]" />
      </div>
      {confirmDelete ? (
        <div className="flex gap-1.5">
          <button type="button" onClick={props.onDelete}
            className="min-h-10 rounded-full bg-red-600 px-4 font-semibold text-white">
            Delete piece + its wires
          </button>
          <button type="button" className={btn(false)} onClick={() => setConfirmDelete(false)}>Keep it</button>
        </div>
      ) : (
        <button type="button" className={btn(false)} onClick={() => setConfirmDelete(true)}>
          Delete this piece
        </button>
      )}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { validateAndNormalizeDiagram } from "./diagram/diagramValidator";
import { computeDiagramLayout } from "./diagram/layoutEngine";
import { routeDiagramEdges } from "./diagram/connectorRouter";
import { DiagramRenderer } from "./diagram/DiagramRenderer";

const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:8000";
const CANVAS_WIDTH = 1000;
const CANVAS_HEIGHT = 700;

async function readApiResponse(response) {
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("The whiteboard API returned an unreadable response.");
  }
  if (!response.ok) {
    const detail = Array.isArray(data.detail)
      ? data.detail.map((issue) => issue.msg).join("; ")
      : data.detail;
    console.error("Whiteboard API error response", response.status, data);
    throw new Error(detail || "The whiteboard request failed.");
  }
  return data;
}

function WhiteboardDrawing({ drawing, order }) {
  const {
    type, x, y, x2, y2, width, height, radius, control_x, control_y,
    points, path, label, text, fill, stroke, strokeWidth, opacity, borderRadius,
  } = drawing;
  const animationDelay = `${order * 140}ms`;
  const shapeStyle = {
    animationDelay,
    ...(fill ? { fill } : {}),
    ...(stroke ? { stroke } : {}),
    ...(strokeWidth !== null && strokeWidth !== undefined ? { strokeWidth } : {}),
    ...(opacity !== null && opacity !== undefined ? { opacity } : {}),
  };
  const common = { className: "drawing-shape", style: { animationDelay } };

  if (type === "rectangle" || type === "rounded_rectangle") {
    return (
      <g {...common}>
        <rect x={x} y={y} width={width} height={height} rx={borderRadius ?? (type === "rounded_rectangle" ? 16 : 0)} className="shape-box" style={shapeStyle} />
        {label && <text x={x + width / 2} y={y + height / 2} className="shape-label">{label}</text>}
      </g>
    );
  }
  if (type === "circle") {
    return (
      <g {...common}>
        <circle cx={x + radius} cy={y + radius} r={radius} className="shape-box" style={shapeStyle} />
        {label && <text x={x + radius} y={y + radius} className="shape-label">{label}</text>}
      </g>
    );
  }
  if (type === "ellipse") {
    return (
      <g {...common}>
        <ellipse cx={x + width / 2} cy={y + height / 2} rx={width / 2} ry={height / 2} className="shape-box" style={shapeStyle} />
        {label && <text x={x + width / 2} y={y + height / 2} className="shape-label">{label}</text>}
      </g>
    );
  }
  if (type === "polygon") {
    const centerX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
    const centerY = points.reduce((sum, point) => sum + point.y, 0) / points.length;
    return (
      <g {...common}>
        <polygon points={points.map((point) => `${point.x},${point.y}`).join(" ")} className="shape-box" style={shapeStyle} />
        {label && <text x={centerX} y={centerY} className="shape-label">{label}</text>}
      </g>
    );
  }
  if (type === "path") {
    return (
      <g {...common}>
        <path d={path} className="shape-box" style={shapeStyle} />
        {label && <text x={x ?? 0} y={y ?? 0} className="shape-label">{label}</text>}
      </g>
    );
  }
  if (type === "arrow" || type === "line") {
    return (
      <g {...common}>
        <line x1={x} y1={y} x2={x2} y2={y2} className="connector" markerEnd={type === "arrow" ? "url(#arrowhead)" : undefined} style={shapeStyle} />
        {label && <text x={(x + x2) / 2} y={(y + y2) / 2 - 8} className="connector-label">{label}</text>}
      </g>
    );
  }
  if (type === "curved_line") {
    return (
      <g {...common}>
        <path d={`M ${x} ${y} Q ${control_x} ${control_y} ${x2} ${y2}`} className="connector" style={shapeStyle} />
        {label && <text x={(x + x2) / 2} y={(y + y2) / 2 - 8} className="connector-label">{label}</text>}
      </g>
    );
  }
  return <text {...common} x={x} y={y} className="free-text" style={shapeStyle}>{text}</text>;
}

function DrawingCanvas({ steps, diagramType, visibleStepCount, cleared, redrawKey }) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [layoutResult, setLayoutResult] = useState(null);
  const [nodeOverrides, setNodeOverrides] = useState({});
  const drag = useRef(null);
  const nodeDrag = useRef(null);
  const svgRef = useRef(null);

  const validated = useMemo(
    () => validateAndNormalizeDiagram({ steps, visibleStepCount, diagramType }),
    [steps, visibleStepCount, diagramType],
  );

  const layoutKey = useMemo(
    () =>
      JSON.stringify({
        diagramType: validated.diagramType,
        nodes: validated.allNodes.map((n) => [n.id, n.label, n.type, n.level, n.width, n.height]),
        connections: validated.allConnections.map((c) => [c.from, c.to, c.relationship, c.type]),
      }),
    [validated.diagramType, validated.allNodes, validated.allConnections],
  );

  useEffect(() => {
    let cancelled = false;
    if (!validated.hasSemanticDiagram) {
      setLayoutResult(null);
      setNodeOverrides({});
      return undefined;
    }
    computeDiagramLayout({
      diagramType: validated.diagramType,
      nodes: validated.allNodes,
      connections: validated.allConnections,
    }).then((result) => {
      if (!cancelled) {
        setLayoutResult(result);
        setNodeOverrides({});
      }
    });
    return () => {
      cancelled = true;
    };
  }, [layoutKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, [steps]);

  const { visibleNodes, routedEdges, fitTransform } = useMemo(() => {
    if (!layoutResult || !validated.hasSemanticDiagram) {
      return {
        visibleNodes: [],
        routedEdges: [],
        fitTransform: { scale: 1, x: 0, y: 0 },
      };
    }

    const hasManualOverrides = Object.keys(nodeOverrides).length > 0;
    const positionedMap = new Map();
    for (const [id, node] of layoutResult.nodesMap.entries()) {
      if (!validated.visibleNodeIds.has(id)) continue;
      const override = nodeOverrides[id];
      positionedMap.set(id, override ? { ...node, x: override.x, y: override.y } : node);
    }

    const visibleEdgeIds = new Set(validated.visibleConnections.map((c) => c.id));
    const visibleEdges = layoutResult.edges.filter(
      (e) => visibleEdgeIds.has(e.id) && positionedMap.has(e.from) && positionedMap.has(e.to),
    );

    const edges = routeDiagramEdges({
      edges: visibleEdges,
      nodesMap: positionedMap,
      diagramType: validated.diagramType,
      useElkSections: !hasManualOverrides,
    });

    const { bounds } = layoutResult;
    const pad = 44;
    const availW = CANVAS_WIDTH - pad * 2;
    const availH = CANVAS_HEIGHT - pad * 2;
    const fitScale = Math.min(1.15, availW / bounds.width, availH / bounds.height);
    const fitX = (CANVAS_WIDTH - bounds.width * fitScale) / 2 - bounds.minX * fitScale;
    const fitY = (CANVAS_HEIGHT - bounds.height * fitScale) / 2 - bounds.minY * fitScale;

    return {
      visibleNodes: Array.from(positionedMap.values()),
      routedEdges: edges,
      fitTransform: { scale: fitScale, x: fitX, y: fitY },
    };
  }, [layoutResult, nodeOverrides, validated]);

  function clientToSvgDelta(dx, dy) {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: dx, y: dy };
    return {
      x: (dx / rect.width) * CANVAS_WIDTH,
      y: (dy / rect.height) * CANVAS_HEIGHT,
    };
  }

  function onNodePointerDown(event, node) {
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    nodeDrag.current = {
      id: node.id,
      startClientX: event.clientX,
      startClientY: event.clientY,
      origX: node.x,
      origY: node.y,
    };
  }

  function onPointerDown(event) {
    if (event.target.closest(".drawing-shape")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      startClientX: event.clientX,
      startClientY: event.clientY,
      origOffsetX: offset.x,
      origOffsetY: offset.y,
    };
  }

  function onPointerMove(event) {
    if (nodeDrag.current) {
      const delta = clientToSvgDelta(
        event.clientX - nodeDrag.current.startClientX,
        event.clientY - nodeDrag.current.startClientY,
      );
      const effectiveScale = scale * fitTransform.scale;
      setNodeOverrides((prev) => ({
        ...prev,
        [nodeDrag.current.id]: {
          x: nodeDrag.current.origX + delta.x / effectiveScale,
          y: nodeDrag.current.origY + delta.y / effectiveScale,
        },
      }));
      return;
    }
    if (drag.current) {
      const delta = clientToSvgDelta(
        event.clientX - drag.current.startClientX,
        event.clientY - drag.current.startClientY,
      );
      setOffset({
        x: drag.current.origOffsetX + delta.x,
        y: drag.current.origOffsetY + delta.y,
      });
    }
  }

  function onPointerUp() {
    drag.current = null;
    nodeDrag.current = null;
  }

  function onWheel(event) {
    event.preventDefault();
    setScale((current) => Math.min(2.2, Math.max(0.45, current + (event.deltaY < 0 ? 0.08 : -0.08))));
  }

  const hasContent = visibleNodes.length > 0 || validated.illustrations.length > 0;

  return (
    <div className="canvas-frame" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onWheel={onWheel}>
      <svg ref={svgRef} viewBox={`0 0 ${CANVAS_WIDTH} ${CANVAS_HEIGHT}`} role="img" aria-label="Progressively drawn topic diagrams">
        <defs>
          <pattern id="dot-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1.2" fill="#dce3ee" />
          </pattern>
          <marker id="arrowhead" markerWidth="10" markerHeight="8" refX="8.5" refY="4" orient="auto">
            <path d="M0,0 L0,8 L9,4 z" fill="#576a85" />
          </marker>
          <marker id="arrowhead-start" markerWidth="10" markerHeight="8" refX="0.5" refY="4" orient="auto">
            <path d="M9,0 L9,8 L0,4 z" fill="#576a85" />
          </marker>
          <marker id="arrow-extends" markerWidth="11" markerHeight="9" refX="9.5" refY="4.5" orient="auto">
            <path d="M0.5,0.5 L0.5,8.5 L9.5,4.5 z" fill="#ffffff" stroke="#576a85" strokeWidth="1.5" />
          </marker>
        </defs>
        <rect width="1000" height="700" fill="url(#dot-grid)" />
        <g transform={`translate(${offset.x} ${offset.y}) scale(${scale})`}>
          {!cleared && validated.hasSemanticDiagram && (
            <g transform={`translate(${fitTransform.x} ${fitTransform.y}) scale(${fitTransform.scale})`}>
              <DiagramRenderer
                nodes={visibleNodes}
                edges={routedEdges}
                redrawKey={redrawKey}
                onNodePointerDown={onNodePointerDown}
              />
            </g>
          )}
          {!cleared && validated.illustrations.map(({ drawing, stepIndex }, idx) => (
            <WhiteboardDrawing
              key={`${stepIndex}-${drawing.id}-${redrawKey}`}
              drawing={drawing}
              order={idx}
            />
          ))}
        </g>
        {cleared && <text x="500" y="350" className="empty-canvas">Canvas cleared · redraw to restore this lesson</text>}
        {!cleared && !hasContent && <text x="500" y="350" className="empty-canvas">Your lesson begins here</text>}
      </svg>
      <div className="zoom-controls" aria-label="Zoom controls">
        <button type="button" onClick={() => setScale((value) => Math.min(2.2, value + 0.1))} aria-label="Zoom in">＋</button>
        <button type="button" onClick={() => setScale((value) => Math.max(0.45, value - 0.1))} aria-label="Zoom out">−</button>
      </div>
      <div className="canvas-hint">Scroll to zoom · Drag canvas to pan · Drag nodes to adjust</div>
    </div>
  );
}

export default function App() {
  const [topic, setTopic] = useState("");
  const [result, setResult] = useState(null);
  const [input, setInput] = useState("");
  const [question, setQuestion] = useState("");
  const [error, setError] = useState("");
  const [questionError, setQuestionError] = useState("");
  const [loading, setLoading] = useState(false);
  const [asking, setAsking] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [speechAvailable, setSpeechAvailable] = useState(false);
  const [speechNotice, setSpeechNotice] = useState("");
  const [canvasCleared, setCanvasCleared] = useState(false);
  const [redrawAll, setRedrawAll] = useState(false);
  const [redrawKey, setRedrawKey] = useState(0);
  const playback = useRef({ playing: false, paused: false, timer: null, deadline: 0, remaining: 0 });
  const speechAvailableRef = useRef(false);
  const speedRef = useRef(speed);
  const segmentsRef = useRef([]);

  const segments = useMemo(() => {
    if (!result) return [];
    const lessonSegments = [{ kind: "introduction", title: "Introduction", text: result.introduction }];
    result.steps.forEach((step, stepIndex) => {
      if ((step.nodes?.length ?? 0) > 0 || (step.connections?.length ?? 0) > 0 || (step.drawings?.length ?? 0) > 0) {
        lessonSegments.push({
          kind: "drawing",
          title: `Drawing: ${step.title}`,
          text: `Watch the diagram for ${step.title.toLowerCase()} take shape.`,
          stepIndex,
          speak: false,
        });
      }
      lessonSegments.push({
        kind: "step",
        title: step.title,
        text: step.explanation,
        stepIndex,
        speak: true,
      });
    });
    lessonSegments.push({ kind: "conclusion", title: "Conclusion", text: result.conclusion });
    return lessonSegments;
  }, [result]);
  segmentsRef.current = segments;
  speedRef.current = speed;

  useEffect(() => {
    const supported = typeof window !== "undefined" &&
      "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
    speechAvailableRef.current = supported;
    setSpeechAvailable(supported);
    if (!supported) setSpeechNotice("Speech synthesis is unavailable in this browser. Visual step playback is still available.");
    return () => {
      if (playback.current.timer) window.clearTimeout(playback.current.timer);
      if (supported) window.speechSynthesis.cancel();
    };
  }, []);

  function stopPlayback() {
    const state = playback.current;
    state.playing = false;
    state.paused = false;
    if (state.timer) window.clearTimeout(state.timer);
    state.timer = null;
    state.remaining = 0;
    if (speechAvailableRef.current) window.speechSynthesis.cancel();
    setIsPlaying(false);
    setIsPaused(false);
  }

  function speakSegment(index) {
    const state = playback.current;
    const currentSegments = segmentsRef.current;
    if (!state.playing || state.paused) return;
    if (index >= currentSegments.length) {
      stopPlayback();
      return;
    }
    setCurrentIndex(index);
    const segment = currentSegments[index];
    if (segment.speak === false) {
      const duration = Math.max(1000, segment.text.length * 22 / speedRef.current);
      state.remaining = duration;
      state.deadline = Date.now() + duration;
      state.timer = window.setTimeout(() => speakSegment(index + 1), duration);
      return;
    }
    if (speechAvailableRef.current) {
      const utterance = new window.SpeechSynthesisUtterance(segment.text);
      utterance.rate = speedRef.current;
      utterance.onend = () => {
        if (state.playing && !state.paused) speakSegment(index + 1);
      };
      utterance.onerror = (event) => {
        if (event.error !== "canceled" && event.error !== "interrupted" && state.playing) {
          setSpeechNotice("Voice playback stopped unexpectedly. You can continue with the visual controls.");
          stopPlayback();
        }
      };
      window.speechSynthesis.speak(utterance);
      return;
    }
    const duration = Math.max(2200, Math.min(9000, segment.text.length * 55 / speedRef.current));
    state.remaining = duration;
    state.deadline = Date.now() + duration;
    state.timer = window.setTimeout(() => speakSegment(index + 1), duration);
  }

  function playExplanation() {
    if (!result) return;
    const state = playback.current;
    if (state.playing && state.paused) {
      state.paused = false;
      setIsPaused(false);
      if (speechAvailableRef.current) {
        window.speechSynthesis.resume();
      } else {
        const delay = state.remaining || 2200;
        state.deadline = Date.now() + delay;
        state.timer = window.setTimeout(() => speakSegment(currentIndex + 1), delay);
      }
      return;
    }
    if (state.playing) return;
    state.playing = true;
    state.paused = false;
    setIsPlaying(true);
    setIsPaused(false);
    setSpeechNotice(speechAvailable ? "" : "Speech synthesis is unavailable. Visual step playback is running.");
    speakSegment(currentIndex);
  }

  function pauseExplanation() {
    const state = playback.current;
    if (!state.playing || state.paused) return;
    state.paused = true;
    if (speechAvailableRef.current) {
      window.speechSynthesis.pause();
    } else {
      state.remaining = Math.max(0, state.deadline - Date.now());
      if (state.timer) window.clearTimeout(state.timer);
      state.timer = null;
    }
    setIsPaused(true);
  }

  function selectStep(index) {
    stopPlayback();
    setCurrentIndex(Math.max(0, Math.min(index, segmentsRef.current.length - 1)));
    setRedrawAll(false);
  }

  async function generate(event) {
    event.preventDefault();
    const requestedTopic = input.trim();
    if (!requestedTopic || loading) return;
    stopPlayback();
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`${API_URL}/api/whiteboard/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic: requestedTopic }),
      });
      const data = await readApiResponse(response);
      setResult(data);
      setTopic(data.topic);
      setCurrentIndex(0);
      setCanvasCleared(false);
      setRedrawAll(false);
      setSpeechNotice(speechAvailableRef.current ? "" : "Speech synthesis is unavailable. Visual step playback is still available.");
    } catch (requestError) {
      console.error("Whiteboard generation request failed", requestError);
      setError(requestError instanceof Error ? requestError.message : "The whiteboard could not be generated.");
    } finally {
      setLoading(false);
    }
  }

  async function askFollowUp(event) {
    event.preventDefault();
    if (!result || asking) return;
    const requestedQuestion = question.trim();
    if (!requestedQuestion) {
      setQuestionError("Enter a question about this lesson to continue.");
      return;
    }
    stopPlayback();
    setAsking(true);
    setQuestionError("");
    setError("");
    const existingDrawingIds = result.steps
      .flatMap((step) => [
        ...(step.nodes || []).map((node) => node.id),
        ...(step.drawings || []).map((drawing) => drawing.id),
      ])
      .slice(-192);
    try {
      const response = await fetch(`${API_URL}/api/whiteboard/follow-up`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: result.topic,
          question: requestedQuestion,
          introduction: result.introduction,
          previous_steps: result.steps.slice(-8).map(({ title, explanation }) => ({ title, explanation })),
          important_concepts: result.important_concepts,
          existing_drawing_ids: existingDrawingIds,
        }),
      });
      const data = await readApiResponse(response);
      const appendedStep = {
        title: `Your question: ${requestedQuestion}`,
        explanation: data.answer,
        nodes: data.nodes || [],
        connections: data.connections || [],
        drawings: data.drawings || [],
      };
      const nextResult = {
        ...result,
        steps: [...result.steps, appendedStep],
        important_concepts: [...new Set([...result.important_concepts, ...data.important_concepts])].slice(0, 12),
      };
      setResult(nextResult);
      setCurrentIndex(1 + result.steps.reduce(
        (count, step) => count + 1 + (((step.nodes?.length ?? 0) > 0 || (step.connections?.length ?? 0) > 0 || (step.drawings?.length ?? 0) > 0) ? 1 : 0),
        0,
      ));
      setQuestion("");
      setCanvasCleared(false);
      setRedrawAll(false);
    } catch (requestError) {
      console.error("Whiteboard follow-up request failed", requestError);
      setError(requestError instanceof Error ? requestError.message : "The follow-up question could not be answered.");
    } finally {
      setAsking(false);
    }
  }

  function clearCanvas() {
    setCanvasCleared(true);
  }

  function redrawDiagram() {
    setCanvasCleared(false);
    setRedrawAll(true);
    setRedrawKey((value) => value + 1);
  }

  function clearWhiteboard() {
    stopPlayback();
    setResult(null);
    setTopic("");
    setError("");
    setQuestionError("");
    setQuestion("");
    setCanvasCleared(false);
    setRedrawAll(false);
    setCurrentIndex(0);
  }

  const currentSegment = segments[currentIndex];
  const visibleStepCount = redrawAll
    ? result?.steps.length ?? 0
    : currentSegment?.stepIndex === undefined
      ? currentSegment?.kind === "conclusion" ? result?.steps.length ?? 0 : 0
      : currentSegment.stepIndex + 1;

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Focusly AI Whiteboard home">
          <span className="brand-mark">F</span>
          <span>Focusly <strong>AI Whiteboard</strong></span>
        </a>
        <div className="topic-status"><span className="status-dot" /><span>{topic || "Ready to explore"}</span></div>
        <button className="clear-button" onClick={clearWhiteboard} disabled={!result && !error}>Clear whiteboard</button>
      </header>

      <section className="workspace">
        <section className="whiteboard-card" aria-label="Interactive whiteboard">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">VISUAL LEARNING SPACE</span>
              <h1>Whiteboard</h1>
            </div>
            <span className="canvas-badge">SVG CANVAS</span>
          </div>
          <div className="canvas-toolbar" aria-label="Canvas controls">
            <button type="button" onClick={redrawDiagram} disabled={!result}>Redraw diagram</button>
            <button type="button" onClick={clearCanvas} disabled={!result || canvasCleared}>Clear canvas</button>
          </div>
          {error && <div className="error-banner" role="alert">{error}</div>}
          {speechNotice && result && <div className="speech-notice" role="status">{speechNotice}</div>}
          <DrawingCanvas steps={result?.steps ?? []} diagramType={result?.diagram_type} visibleStepCount={visibleStepCount} cleared={canvasCleared} redrawKey={redrawKey} />
          <div className="teaching-controls" aria-label="Explanation navigation">
            <button type="button" className="control-button" onClick={() => selectStep(currentIndex - 1)} disabled={!result || currentIndex <= 0} aria-label="Previous step">← Previous</button>
            <button type="button" className="control-button primary-control" onClick={playExplanation} disabled={!result || isPlaying && !isPaused}>
              {isPaused ? "Resume" : isPlaying ? "Playing…" : "▶ Play explanation"}
            </button>
            <button type="button" className="control-button" onClick={pauseExplanation} disabled={!isPlaying || isPaused}>Ⅱ Pause</button>
            <button type="button" className="control-button" onClick={() => selectStep(currentIndex + 1)} disabled={!result || currentIndex >= segments.length - 1}>Next →</button>
            <button type="button" className="control-button" onClick={() => selectStep(0)} disabled={!result}>↺ Restart</button>
            <label className="speed-control">Speed
              <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))} aria-label="Speaking speed">
                <option value="0.75">0.75×</option><option value="1">1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option>
              </select>
            </label>
          </div>
          {result && <div className="step-counter" aria-live="polite">{currentIndex + 1} / {segments.length}</div>}
        </section>
      </section>

      <form className="input-dock" onSubmit={generate}>
        <div className="input-wrap">
          <span className="input-symbol" aria-hidden="true">⌕</span>
          <input type="text" value={input} onChange={(event) => setInput(event.target.value)} placeholder="Enter a concept you want to understand..." aria-label="Topic to explain" maxLength={160} />
          <span className="model-indicator"><span className="status-dot" /> Gemma 3 4B</span>
        </div>
        <button className="generate-button" type="submit" disabled={loading || !input.trim()}>
          {loading ? <><span className="spinner" /> Teaching…</> : <>Generate lesson <span aria-hidden="true">↗</span></>}
        </button>
      </form>
    </main>
  );
}

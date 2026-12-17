function getMarkerProps(connectionType) {
  switch (connectionType) {
    case "extends":
      return { markerEnd: "url(#arrow-extends)" };
    case "implements":
    case "dashed":
      return { markerEnd: "url(#arrowhead)", strokeDasharray: "6 4" };
    case "bidirectional":
      return { markerStart: "url(#arrowhead-start)", markerEnd: "url(#arrowhead)" };
    case "association":
      return {};
    case "directed":
    case "flow":
    case "contains":
    default:
      return { markerEnd: "url(#arrowhead)" };
  }
}

function getNodePalette(type, fill, stroke) {
  const palettes = {
    interface: { fill: "#eef6ff", stroke: "#4a86e8" },
    abstract_class: { fill: "#f4f1ff", stroke: "#7b68ee" },
    class: { fill: "#f3f1ff", stroke: "#8c81e5" },
    decision: { fill: "#fff7e8", stroke: "#e09b3d" },
    start_end: { fill: "#eefaf4", stroke: "#4aa87a" },
    database: { fill: "#eef8fb", stroke: "#3b8ea5" },
    server: { fill: "#f2f4fa", stroke: "#5c6bc0" },
    client: { fill: "#f4f9ff", stroke: "#4b89dc" },
    cloud: { fill: "#f0f7ff", stroke: "#5b9bd5" },
    layer: { fill: "#f6f4ff", stroke: "#7d71df" },
    location: { fill: "#fff3f0", stroke: "#d96b52" },
    process: { fill: "#f3f1ff", stroke: "#7d71df" },
    concept: { fill: "#f3f1ff", stroke: "#8c81e5" },
  };
  const base = palettes[type] || palettes.concept;
  return {
    fill: fill || base.fill,
    stroke: stroke || base.stroke,
  };
}

function NodeShape({ node, order, onNodePointerDown }) {
  const { id, x, y, width, height, lines, type, fill, stroke } = node;
  const palette = getNodePalette(type, fill, stroke);
  const animationDelay = `${order * 110}ms`;
  const shapeStyle = {
    animationDelay,
    fill: palette.fill,
    stroke: palette.stroke,
  };
  const cx = x + width / 2;
  const cy = y + height / 2;
  const lineHeight = 18;
  const startTextY = cy - ((lines.length - 1) * lineHeight) / 2;

  const renderGeometry = () => {
    if (type === "location") {
      const r = Math.min(width, height) / 2;
      return <circle cx={cx} cy={cy} r={r} className="shape-box" style={shapeStyle} />;
    }
    if (type === "decision") {
      const pts = `${cx},${y} ${x + width},${cy} ${cx},${y + height} ${x},${cy}`;
      return <polygon points={pts} className="shape-box" style={shapeStyle} />;
    }
    if (type === "database") {
      const ry = 8;
      const bodyPath = [
        `M ${x} ${y + ry}`,
        `A ${width / 2} ${ry} 0 0 1 ${x + width} ${y + ry}`,
        `L ${x + width} ${y + height - ry}`,
        `A ${width / 2} ${ry} 0 0 1 ${x} ${y + height - ry}`,
        "Z",
      ].join(" ");
      const topRim = `M ${x} ${y + ry} A ${width / 2} ${ry} 0 0 0 ${x + width} ${y + ry}`;
      return (
        <>
          <path d={bodyPath} className="shape-box" style={shapeStyle} />
          <path d={topRim} fill="none" stroke={palette.stroke} strokeWidth="2" />
        </>
      );
    }
    const rx = type === "start_end" ? height / 2 : 12;
    return (
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx={rx}
        className="shape-box"
        style={{
          ...shapeStyle,
          ...(type === "interface" ? { strokeDasharray: "none" } : {}),
        }}
      />
    );
  };

  return (
    <g
      className="drawing-shape diagram-node"
      style={{ animationDelay, cursor: "grab" }}
      data-node-id={id}
      onPointerDown={(event) => onNodePointerDown?.(event, node)}
    >
      {renderGeometry()}
      <text x={cx} y={startTextY} className="shape-label diagram-node-label">
        {lines.map((line, index) => (
          <tspan key={index} x={cx} dy={index === 0 ? 0 : lineHeight}>
            {line}
          </tspan>
        ))}
      </text>
    </g>
  );
}

function DiagramEdge({ edge, order }) {
  const animationDelay = `${order * 110}ms`;
  const markerProps = getMarkerProps(edge.type);
  const labelText = edge.label || "";
  const labelWidth = labelText ? Math.max(36, labelText.length * 6.8 + 14) : 0;

  return (
    <g className="drawing-shape diagram-edge" style={{ animationDelay }} data-edge-id={edge.id}>
      <path
        d={edge.pathD}
        className="connector"
        style={{
          animationDelay,
          ...(markerProps.strokeDasharray ? { strokeDasharray: markerProps.strokeDasharray } : {}),
        }}
        markerEnd={markerProps.markerEnd}
        markerStart={markerProps.markerStart}
      />
      {labelText && (
        <g transform={`translate(${edge.labelPos.x}, ${edge.labelPos.y})`}>
          <rect
            x={-labelWidth / 2}
            y={-10}
            width={labelWidth}
            height={20}
            rx={6}
            className="connector-label-bg"
          />
          <text x={0} y={1} className="connector-label">
            {labelText}
          </text>
        </g>
      )}
    </g>
  );
}

export function DiagramRenderer({ nodes, edges, redrawKey, onNodePointerDown }) {
  return (
    <g className="diagram-layer">
      <g className="diagram-edges">
        {edges.map((edge, index) => (
          <DiagramEdge
            key={`edge-${edge.id}-${redrawKey}`}
            edge={edge}
            order={index}
          />
        ))}
      </g>
      <g className="diagram-nodes">
        {nodes.map((node, index) => (
          <NodeShape
            key={`node-${node.id}-${redrawKey}`}
            node={node}
            order={index}
            onNodePointerDown={onNodePointerDown}
          />
        ))}
      </g>
    </g>
  );
}

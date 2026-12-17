import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

CANVAS_WIDTH = 1000
CANVAS_HEIGHT = 700
DiagramType = Literal[
    "hierarchy",
    "flowchart_td",
    "flowchart_lr",
    "network",
    "concept_map",
    "mind_map",
    "relationship",
    "illustration",
]
NodeType = Literal[
    "concept",
    "class",
    "interface",
    "abstract_class",
    "process",
    "decision",
    "start_end",
    "database",
    "server",
    "client",
    "cloud",
    "layer",
    "location",
    "group",
    "node",
]
ConnectionType = Literal[
    "directed",
    "extends",
    "implements",
    "bidirectional",
    "dashed",
    "association",
    "flow",
    "contains",
]
SVG_PATH_PATTERN = re.compile(r"^[MmLlHhVvCcSsQqTtAaZz0-9eE+,\.\-\s]+$")
SVG_PAINT_PATTERN = re.compile(
    r"^(?:none|transparent|currentColor|#[0-9a-fA-F]{3,8}|[a-zA-Z]{1,24}|"
    r"rgba?\([\d.,%\s+-]+\)|hsla?\([\d.,%\s+-]+\))$",
    re.IGNORECASE,
)
DRAWING_GEOMETRY = {
    "rectangle": ("x", "y", "width", "height"),
    "rounded_rectangle": ("x", "y", "width", "height"),
    "circle": ("x", "y", "radius"),
    "ellipse": ("x", "y", "width", "height"),
    "arrow": ("x", "y", "x2", "y2"),
    "line": ("x", "y", "x2", "y2"),
    "polygon": ("points",),
    "path": ("path",),
    "curved_line": ("x", "y", "control_x", "control_y", "x2", "y2"),
    "text": ("x", "y", "text"),
}
DRAWING_OPTIONAL_FIELDS = (
    "label",
    "text",
    "from_id",
    "to_id",
    "fill",
    "stroke",
    "strokeWidth",
    "opacity",
    "borderRadius",
)


def _drawing_instruction_json_schema(schema: dict[str, Any]) -> None:
    properties = schema.get("properties", {})
    title = schema.get("title", "DrawingInstruction")

    def required_property(name: str) -> dict[str, Any]:
        property_schema = dict(properties[name])
        if "anyOf" in property_schema:
            non_nullable = [
                option for option in property_schema["anyOf"]
                if option.get("type") != "null"
            ]
            if len(non_nullable) == 1:
                property_schema.pop("anyOf")
                property_schema.update(non_nullable[0])
            else:
                property_schema["anyOf"] = non_nullable
        if isinstance(property_schema.get("type"), list):
            property_schema["type"] = [
                value for value in property_schema["type"] if value != "null"
            ]
        property_schema.pop("default", None)
        return property_schema

    variants = []
    for drawing_type, geometry_fields in DRAWING_GEOMETRY.items():
        variant_properties = {"id": required_property("id")}
        variant_properties.update({
            name: required_property(name)
            for name in geometry_fields
        })
        variant_properties.update({
            name: properties[name]
            for name in DRAWING_OPTIONAL_FIELDS
            if name in properties
        })
        variant_properties["type"] = {"const": drawing_type, "type": "string"}
        required_fields = ["id", "type", *geometry_fields]
        if drawing_type in ("rectangle", "rounded_rectangle"):
            variant_properties["label"] = required_property("label")
            required_fields.append("label")
        variants.append({
            "type": "object",
            "properties": variant_properties,
            "required": required_fields,
            "additionalProperties": False,
        })
    schema.clear()
    schema.update({"title": title, "oneOf": variants})


def _paint_rgb(paint: str | None) -> tuple[float, float, float] | None:
    if paint is None:
        return None
    named_colors = {
        "red": (255, 0, 0),
        "crimson": (220, 20, 60),
        "firebrick": (178, 34, 34),
        "green": (0, 128, 0),
        "lime": (0, 255, 0),
        "forestgreen": (34, 139, 34),
        "brown": (139, 69, 19),
        "saddlebrown": (139, 69, 19),
        "sienna": (160, 82, 45),
        "chocolate": (210, 105, 30),
    }
    color = paint.casefold().strip()
    if color in named_colors:
        return named_colors[color]
    if color.startswith("#"):
        hex_value = color[1:]
        if len(hex_value) in (3, 4):
            hex_value = "".join(component * 2 for component in hex_value[:3])
        elif len(hex_value) == 8:
            hex_value = hex_value[:6]
        if len(hex_value) == 6:
            return tuple(int(hex_value[index:index + 2], 16) for index in (0, 2, 4))
    rgb_match = re.fullmatch(r"rgba?\(([^)]+)\)", color)
    if rgb_match:
        components = [float(value.strip().rstrip("%")) for value in rgb_match.group(1).split(",")[:3]]
        if len(components) == 3:
            if "%" in rgb_match.group(1):
                components = [value * 2.55 for value in components]
            return tuple(components)
    return None


def _has_color_family(paint: str | None, family: str) -> bool:
    rgb = _paint_rgb(paint)
    if rgb is None:
        return False
    red, green, blue = rgb
    if family == "red":
        return red >= 80 and red > green * 1.25 and red > blue * 1.25
    if family == "green":
        return green >= 60 and green > red * 1.15 and green >= blue * 0.9
    return red >= 70 and red > green > blue and green < 180 and blue < 130


class TopicRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    topic: str = Field(min_length=2, max_length=160)

    @field_validator("topic")
    @classmethod
    def strip_topic(cls, topic: str) -> str:
        topic = topic.strip()
        if len(topic) < 2:
            raise ValueError("Topic must contain at least two non-space characters")
        return topic


class PreviousStep(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=120)
    explanation: str = Field(min_length=1, max_length=1200)


class FollowUpRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    topic: str = Field(min_length=2, max_length=160)
    question: str = Field(min_length=1, max_length=500)
    introduction: str = Field(min_length=1, max_length=1200)
    previous_steps: list["PreviousStep"] = Field(max_length=8)
    important_concepts: list[str] = Field(max_length=12)
    existing_drawing_ids: list[str] = Field(max_length=192)

    @field_validator("topic", "question")
    @classmethod
    def strip_non_empty_text(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("This field must not be empty")
        return value


class DrawingPoint(BaseModel):
    model_config = ConfigDict(extra="forbid")

    x: float = Field(ge=0, le=CANVAS_WIDTH)
    y: float = Field(ge=0, le=CANVAS_HEIGHT)


class DrawingInstruction(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
        json_schema_extra=_drawing_instruction_json_schema,
    )

    id: str = Field(min_length=1, max_length=64)
    type: Literal[
        "rectangle",
        "rounded_rectangle",
        "circle",
        "ellipse",
        "arrow",
        "line",
        "polygon",
        "path",
        "curved_line",
        "text",
    ]
    x: float | None = Field(default=None, ge=0, le=CANVAS_WIDTH)
    y: float | None = Field(default=None, ge=0, le=CANVAS_HEIGHT)
    x2: float | None = Field(default=None, ge=0, le=CANVAS_WIDTH)
    y2: float | None = Field(default=None, ge=0, le=CANVAS_HEIGHT)
    width: float | None = Field(default=None, gt=0, le=CANVAS_WIDTH)
    height: float | None = Field(default=None, gt=0, le=CANVAS_HEIGHT)
    radius: float | None = Field(default=None, gt=0, le=CANVAS_WIDTH / 2)
    control_x: float | None = Field(default=None, ge=0, le=CANVAS_WIDTH)
    control_y: float | None = Field(default=None, ge=0, le=CANVAS_HEIGHT)
    points: list[DrawingPoint] | None = Field(default=None, min_length=3, max_length=40)
    path: str | None = Field(default=None, max_length=1600)
    label: str | None = Field(default=None, max_length=120)
    text: str | None = Field(default=None, max_length=240)
    from_id: str | None = Field(default=None, max_length=64)
    to_id: str | None = Field(default=None, max_length=64)
    fill: str | None = Field(default=None, max_length=48)
    stroke: str | None = Field(default=None, max_length=48)
    stroke_width: float | None = Field(default=None, alias="strokeWidth", ge=0, le=32)
    opacity: float | None = Field(default=None, ge=0, le=1)
    border_radius: float | None = Field(default=None, alias="borderRadius", ge=0, le=200)

    @field_validator("fill", "stroke")
    @classmethod
    def validate_svg_paint(cls, paint: str | None) -> str | None:
        if paint is not None and not SVG_PAINT_PATTERN.fullmatch(paint.strip()):
            raise ValueError("SVG paint must be a color name, hex value, or rgb/hsl color")
        return paint.strip() if paint is not None else None

    @field_validator("path")
    @classmethod
    def validate_svg_path(cls, path: str | None) -> str | None:
        if path is None:
            return None
        path = path.strip()
        if not path or path[0] not in "Mm" or not SVG_PATH_PATTERN.fullmatch(path):
            raise ValueError("SVG path must start with M and contain only path commands and coordinates")
        without_exponents = re.sub(r"(?<=\d)[eE][+-]?\d+", "0", path)
        supported_commands = set("MmLlHhVvCcSsQqTtAaZz")
        if any(command not in supported_commands for command in re.findall(r"[A-Za-z]", without_exponents)):
            raise ValueError("SVG path contains an unsupported command")
        return path

    @model_validator(mode="after")
    def validate_geometry(self):
        required = DRAWING_GEOMETRY[self.type]
        missing = [field for field in required if getattr(self, field) is None]
        if missing:
            raise ValueError(f"{self.type} requires: {', '.join(missing)}")
        if self.type in ("rectangle", "rounded_rectangle") and not (self.label and self.label.strip()):
            raise ValueError(f"{self.type} requires a non-empty label")
        if self.type in ("rectangle", "rounded_rectangle", "ellipse"):
            if self.x + self.width > CANVAS_WIDTH or self.y + self.height > CANVAS_HEIGHT:
                raise ValueError("Shape must fit within the whiteboard canvas")
        if self.type == "circle":
            if self.x + 2 * self.radius > CANVAS_WIDTH or self.y + 2 * self.radius > CANVAS_HEIGHT:
                raise ValueError("Circle must fit within the whiteboard canvas")
        if self.type == "polygon" and len(self.points) < 3:
            raise ValueError("A polygon requires at least three points")
        return self


class DiagramNode(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    label: str = Field(min_length=1, max_length=120)
    type: NodeType = "concept"
    level: int | None = Field(default=None, ge=0, le=20)
    group: str | None = Field(default=None, max_length=64)
    fill: str | None = Field(default=None, max_length=48)
    stroke: str | None = Field(default=None, max_length=48)

    @field_validator("label")
    @classmethod
    def strip_label(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Node label must not be empty")
        return value

    @field_validator("fill", "stroke")
    @classmethod
    def validate_node_paint(cls, paint: str | None) -> str | None:
        if paint is not None and not SVG_PAINT_PATTERN.fullmatch(paint.strip()):
            raise ValueError("SVG paint must be a color name, hex value, or rgb/hsl color")
        return paint.strip() if paint is not None else None


class DiagramConnection(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    id: str | None = Field(default=None, max_length=64)
    from_id: str = Field(alias="from", min_length=1, max_length=64)
    to_id: str = Field(alias="to", min_length=1, max_length=64)
    relationship: str = Field(min_length=1, max_length=80)
    type: ConnectionType = "directed"
    label: str | None = Field(default=None, max_length=80)
    allow_self: bool = Field(default=False)

    @model_validator(mode="after")
    def validate_connection(self):
        if self.from_id == self.to_id and not self.allow_self:
            raise ValueError(f"Self-connection is not allowed for node '{self.from_id}'")
        return self


class ExplanationStep(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=120)
    explanation: str = Field(min_length=1, max_length=1200)
    nodes: list[DiagramNode] = Field(default_factory=list, max_length=24)
    connections: list[DiagramConnection] = Field(default_factory=list, max_length=36)
    drawings: list[DrawingInstruction] = Field(default_factory=list, max_length=24)


class WhiteboardResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    topic: str = Field(min_length=1, max_length=160)
    diagram_type: DiagramType = "relationship"
    introduction: str = Field(min_length=1, max_length=1200)
    steps: list[ExplanationStep] = Field(min_length=1, max_length=8)
    important_concepts: list[str] = Field(min_length=1, max_length=12)
    conclusion: str = Field(min_length=1, max_length=1200)

    @model_validator(mode="after")
    def validate_steps_and_drawing_relationships(self):
        if not any(step.nodes or step.drawings for step in self.steps):
            raise ValueError("A lesson must include at least one diagram node or drawing")
        if not self.important_concepts:
            raise ValueError("At least one important concept is required")

        all_node_ids: list[str] = []
        for step in self.steps:
            all_node_ids.extend(node.id for node in step.nodes)
        if len(all_node_ids) != len(set(all_node_ids)):
            raise ValueError("Diagram node IDs must be unique across the lesson")

        known_drawing_ids = {drawing.id for step in self.steps for drawing in step.drawings}
        known_ids = set(all_node_ids) | known_drawing_ids
        seen_connections: set[tuple[str, str, str]] = set()

        for step in self.steps:
            ids = [drawing.id for drawing in step.drawings]
            if len(ids) != len(set(ids)):
                raise ValueError("Drawing IDs must be unique within each step")
            for drawing in step.drawings:
                for reference in (drawing.from_id, drawing.to_id):
                    if reference is not None and reference not in known_ids:
                        raise ValueError(f"Unknown drawing relationship ID: {reference}")
            for conn in step.connections:
                if conn.from_id not in known_ids:
                    raise ValueError(f"Unknown connection source node ID: {conn.from_id}")
                if conn.to_id not in known_ids:
                    raise ValueError(f"Unknown connection target node ID: {conn.to_id}")
                conn_key = (conn.from_id, conn.to_id, conn.relationship.casefold().strip())
                if conn_key in seen_connections:
                    raise ValueError(
                        f"Duplicate connection: {conn.from_id} -> {conn.to_id} ({conn.relationship})"
                    )
                seen_connections.add(conn_key)

        drawings = [drawing for step in self.steps for drawing in step.drawings]
        nodes = [node for step in self.steps for node in step.nodes]
        connections = [conn for step in self.steps for conn in step.connections]
        if "inherit" in self.topic.casefold():
            class_boxes = [
                drawing for drawing in drawings
                if drawing.type in ("rectangle", "rounded_rectangle") and drawing.label
            ]
            class_ids = {drawing.id for drawing in class_boxes}
            has_legacy_relationship = any(
                drawing.type == "arrow"
                and drawing.from_id in class_ids
                and drawing.to_id in class_ids
                for drawing in drawings
            )
            node_ids = {node.id for node in nodes}
            has_semantic_relationship = len(nodes) >= 2 and any(
                conn.from_id in node_ids and conn.to_id in node_ids
                for conn in connections
            )
            if not (has_semantic_relationship or (len(class_boxes) >= 2 and has_legacy_relationship)):
                raise ValueError(
                    "Inheritance diagrams require at least two labeled class nodes/boxes and a connection between them by ID"
                )
        if "apple" in self.topic.casefold():
            tags = lambda drawing: f"{drawing.id} {drawing.label or ''}".casefold()
            body = next(
                (drawing for drawing in drawings if drawing.type == "path" and "apple" in tags(drawing)),
                None,
            )
            leaf = next((drawing for drawing in drawings if "leaf" in tags(drawing)), None)
            stem = next((drawing for drawing in drawings if "stem" in tags(drawing)), None)
            if (
                body is None
                or not body.path
                or not re.search(r"[CcQq]", body.path)
                or not re.search(r"[Zz]", body.path)
                or not _has_color_family(body.fill, "red")
            ):
                raise ValueError("Apple body must be a closed, curved red SVG path")
            if leaf is None or leaf.type not in ("path", "polygon", "ellipse") or not _has_color_family(leaf.fill, "green"):
                raise ValueError("Apple illustration must include a filled green leaf")
            if stem and stem.type in ("line", "curved_line"):
                stem_paint = stem.stroke
            elif stem and stem.type == "path":
                stem_paint = stem.stroke or stem.fill
            else:
                stem_paint = stem.fill if stem else None
            if stem is None or not _has_color_family(stem_paint, "brown"):
                raise ValueError("Apple illustration must include a brown stem")
        return self


class FollowUpResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    answer: str = Field(min_length=1, max_length=1200)
    nodes: list[DiagramNode] = Field(default_factory=list, max_length=24)
    connections: list[DiagramConnection] = Field(default_factory=list, max_length=36)
    drawings: list[DrawingInstruction] = Field(default_factory=list, max_length=24)
    important_concepts: list[str] = Field(default_factory=list, max_length=12)


class LessonFallbackStep(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    explanation: str = Field(min_length=1, max_length=1200)
    nodes: list[DiagramNode] = Field(default_factory=list, max_length=24)
    connections: list[DiagramConnection] = Field(default_factory=list, max_length=36)
    drawings: list[DrawingInstruction] = Field(default_factory=list, max_length=24)


class LessonFallbackResponse(BaseModel):
    introduction: str = Field(default="", max_length=1200)
    steps: list[LessonFallbackStep] = Field(default_factory=list, max_length=8)
    important_concepts: list[str] = Field(default_factory=list, max_length=12)
    conclusion: str = Field(default="", max_length=1200)

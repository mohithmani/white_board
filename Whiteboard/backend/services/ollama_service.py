import json
import logging
import os
import re
from collections.abc import Callable
from typing import Any, TypeVar

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, ValidationError

from schemas.whiteboard_schema import (
    FollowUpRequest,
    FollowUpResponse,
    LessonFallbackResponse,
    WhiteboardResponse,
)
from services.prompt_builder import build_follow_up_prompt, build_whiteboard_prompt

OLLAMA_CHAT_URL = os.getenv("OLLAMA_CHAT_URL", "http://localhost:11434/api/chat")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "gemma3:4b")
OLLAMA_TIMEOUT = float(os.getenv("OLLAMA_TIMEOUT_SECONDS", "180"))
logger = logging.getLogger(__name__)
ResponseT = TypeVar("ResponseT", bound=BaseModel)


class ModelOutputError(ValueError):
    def __init__(
        self,
        stage: str,
        raw_response: str,
        extracted_json: str | None,
        detail: str,
    ) -> None:
        super().__init__(detail)
        self.stage = stage
        self.raw_response = raw_response
        self.extracted_json = extracted_json


def _extract_json(content: str) -> tuple[str, Any]:
    candidate = content.strip()
    try:
        return candidate, json.loads(candidate)
    except json.JSONDecodeError as original_error:
        decoder = json.JSONDecoder()
        extraction_error = original_error
        for start, character in enumerate(candidate):
            if character != "{":
                continue
            try:
                payload, end = decoder.raw_decode(candidate, start)
                return candidate[start:end], payload
            except json.JSONDecodeError as error:
                extraction_error = error
        raise ModelOutputError(
            "JSON extraction/parsing",
            content,
            None,
            f"Raw JSON parse failed: {original_error}; JSON object extraction failed: {extraction_error}",
        ) from original_error


def _parse_response(content: str, response_model: type[ResponseT]) -> ResponseT:
    try:
        extracted_json, payload = _extract_json(content)
    except ModelOutputError:
        raise
    try:
        return response_model.model_validate(payload)
    except ValidationError as error:
        raise ModelOutputError(
            "Pydantic schema validation",
            content,
            extracted_json,
            str(error),
        ) from error


async def _request_response(
    messages: list[dict[str, str]],
    parser: Callable[[str], ResponseT],
    schema_model: type[BaseModel] = WhiteboardResponse,
    retry_instruction: str | None = None,
) -> ResponseT:
    try:
        async with httpx.AsyncClient(timeout=OLLAMA_TIMEOUT) as client:
            for attempt in range(2):
                request_payload = {
                    "model": OLLAMA_MODEL,
                    "stream": False,
                    "format": schema_model.model_json_schema(),
                    "options": {"temperature": 0.2},
                    "messages": messages,
                }
                response = await client.post(OLLAMA_CHAT_URL, json=request_payload)
                response.raise_for_status()
                result = response.json()
                content = result["message"]["content"]
                if not isinstance(content, str):
                    raise TypeError("Ollama message content must be text")
                try:
                    extracted_json, _ = _extract_json(content)
                except ModelOutputError as extraction_error:
                    extracted_json = extraction_error.extracted_json
                logger.debug("Raw Gemma response: %s", content)
                logger.debug("Extracted Gemma JSON: %s", extracted_json)
                try:
                    return parser(content)
                except (ModelOutputError, json.JSONDecodeError, ValidationError, ValueError) as exc:
                    if isinstance(exc, ModelOutputError):
                        stage = exc.stage
                        extracted_json = exc.extracted_json
                        error_detail = str(exc)
                    else:
                        stage = "response/schema validation"
                        error_detail = str(exc)
                    logger.error(
                        "Gemma response rejected at %s.\n"
                        "JSON/schema error: %s\n"
                        "Raw Gemma response:\n%s\n"
                        "Extracted JSON:\n%s",
                        stage,
                        error_detail,
                        content,
                        extracted_json if extracted_json is not None else "<no JSON object extracted>",
                    )
                    if attempt == 0:
                        correction = retry_instruction or (
                            "Correct the invalid response shown immediately above. "
                            "Return strictly valid JSON only, matching the exact requested schema. "
                            "Do not use Markdown fences or add fields."
                        )
                        messages.extend(
                            [
                                {"role": "assistant", "content": content},
                                {
                                    "role": "user",
                                    "content": (
                                        f"{correction}\n"
                                        f"Failure stage: {stage}\n"
                                        f"Original parsing/schema error:\n{error_detail}"
                                    ),
                                },
                            ]
                        )
                    else:
                        raise HTTPException(
                            status_code=502,
                            detail=(
                                f"Gemma response failed {stage} after two attempts: "
                                f"{error_detail[:900]}. See backend logs for the complete "
                                "raw response and extracted JSON."
                            ),
                        ) from exc
    except httpx.TimeoutException as exc:
        raise HTTPException(
            status_code=504,
            detail="Ollama did not respond before the model request timed out.",
        ) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Ollama is unavailable or returned an HTTP error: {exc}",
        ) from exc
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Ollama returned an invalid response: {exc}",
        ) from exc

    raise HTTPException(status_code=502, detail="Ollama returned no whiteboard data.")


async def generate_whiteboard(topic: str) -> WhiteboardResponse:
    return await _request_response(
        [{"role": "user", "content": build_whiteboard_prompt(topic)}],
        lambda content: _parse_response(content, WhiteboardResponse),
    )


def _parse_follow_up(
    content: str,
    existing_drawing_ids: set[str],
    question: str = "",
) -> FollowUpResponse:
    try:
        response = _parse_response(content, FollowUpResponse)
    except (json.JSONDecodeError, ValidationError, ValueError) as follow_up_error:
        logger.info("Model used a non-follow-up response shape: %s", follow_up_error)
        lesson = _parse_response(content, LessonFallbackResponse)
        answer = lesson.conclusion or next(
            (step.explanation for step in reversed(lesson.steps) if step.explanation),
            "",
        )
        answer = _select_relevant_answer(
            question,
            answer,
            [step.explanation for step in lesson.steps],
        )
        if not answer:
            raise ValueError("Model did not include a follow-up answer")
        new_drawings = []
        new_nodes = []
        new_connections = []
        seen_ids = set(existing_drawing_ids)
        for step in lesson.steps:
            for node in step.nodes:
                if node.id not in seen_ids:
                    new_nodes.append(node)
                    seen_ids.add(node.id)
            for drawing in step.drawings:
                if drawing.id not in seen_ids:
                    new_drawings.append(drawing)
                    seen_ids.add(drawing.id)
            new_connections.extend(step.connections)
        response = FollowUpResponse(
            answer=answer,
            nodes=new_nodes,
            connections=new_connections,
            drawings=new_drawings,
            important_concepts=lesson.important_concepts,
        )
    response.answer = _select_relevant_answer(question, response.answer, [])
    new_node_ids = [node.id for node in response.nodes]
    if len(new_node_ids) != len(set(new_node_ids)):
        raise ValueError("Follow-up node IDs must be unique")
    new_drawing_ids = [drawing.id for drawing in response.drawings]
    if len(new_drawing_ids) != len(set(new_drawing_ids)):
        raise ValueError("Follow-up drawing IDs must be unique")
    all_new_ids = set(new_node_ids) | set(new_drawing_ids)
    if all_new_ids & existing_drawing_ids:
        raise ValueError("Follow-up drawing IDs must not reuse existing IDs")
    known_ids = existing_drawing_ids | all_new_ids
    for drawing in response.drawings:
        for reference in (drawing.from_id, drawing.to_id):
            if reference is not None and reference not in known_ids:
                raise ValueError(f"Unknown drawing relationship ID: {reference}")
    seen_connections: set[tuple[str, str, str]] = set()
    for conn in response.connections:
        if conn.from_id not in known_ids:
            raise ValueError(f"Unknown connection source node ID: {conn.from_id}")
        if conn.to_id not in known_ids:
            raise ValueError(f"Unknown connection target node ID: {conn.to_id}")
        conn_key = (conn.from_id, conn.to_id, conn.relationship.casefold().strip())
        if conn_key in seen_connections:
            raise ValueError(f"Duplicate connection: {conn.from_id} -> {conn.to_id}")
        seen_connections.add(conn_key)
    return response


def _select_relevant_answer(question: str, fallback: str, candidates: list[str]) -> str:
    def normalize_terms(text: str) -> set[str]:
        terms = re.findall(r"[a-z0-9]+", text.casefold())
        return {term[:-1] if term.endswith("s") and len(term) > 4 else term for term in terms}

    question_terms = {
        term
        for term in normalize_terms(question)
        if len(term) > 2 and term not in {"why", "does", "what", "how", "the", "and", "for", "from"}
    }
    if not question_terms:
        return fallback
    ranked = sorted(candidates, key=lambda answer: len(question_terms & normalize_terms(answer)), reverse=True)
    if ranked:
        score = len(question_terms & normalize_terms(ranked[0]))
        if score >= min(2, len(question_terms)):
            return ranked[0]
    fallback_score = len(question_terms & normalize_terms(fallback))
    if fallback_score < min(2, len(question_terms)):
        raise ValueError("Model did not answer the specific follow-up question")
    return fallback


async def answer_follow_up(request: FollowUpRequest) -> FollowUpResponse:
    existing_ids = set(request.existing_drawing_ids)
    prompt = build_follow_up_prompt(
        topic=request.topic,
        question=request.question,
        introduction=request.introduction,
        previous_steps=[
            {"title": step.title, "explanation": step.explanation}
            for step in request.previous_steps
        ],
        important_concepts=request.important_concepts,
        existing_drawing_ids=request.existing_drawing_ids,
    )
    return await _request_response(
        [{"role": "user", "content": prompt}],
        lambda content: _parse_follow_up(content, existing_ids, request.question),
        schema_model=FollowUpResponse,
        retry_instruction=(
            "Your previous output did not answer the requested follow-up format. "
            "Answer the student's exact question directly in one or two clear sentences. "
            "Return only JSON with keys answer, drawings, important_concepts. "
            "Do not return a new lesson, topic, introduction, steps, or conclusion. "
            f"Student question: {request.question}"
        ),
    )

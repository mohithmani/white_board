from fastapi import APIRouter

from schemas.whiteboard_schema import (
    FollowUpRequest,
    FollowUpResponse,
    TopicRequest,
    WhiteboardResponse,
)
from services.ollama_service import answer_follow_up, generate_whiteboard

router = APIRouter()


@router.post("/generate", response_model=WhiteboardResponse)
async def create_whiteboard(request: TopicRequest) -> WhiteboardResponse:
    return await generate_whiteboard(request.topic)


@router.post("/follow-up", response_model=FollowUpResponse)
async def create_follow_up(request: FollowUpRequest) -> FollowUpResponse:
    return await answer_follow_up(request)

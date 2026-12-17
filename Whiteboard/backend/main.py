from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from routes.whiteboard import router as whiteboard_router


@asynccontextmanager
async def lifespan(_: FastAPI):
    yield


app = FastAPI(title="Focusly AI Whiteboard API", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)
app.include_router(whiteboard_router, prefix="/api/whiteboard", tags=["whiteboard"])


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}

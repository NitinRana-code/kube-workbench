from __future__ import annotations

import asyncio
import contextlib
import os
from contextlib import asynccontextmanager
from typing import Any, Dict, Optional

import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel

load_dotenv()

from k8s_mcp_backend.k8s_service import k8s_service
from k8s_mcp_backend.mcp_orchestrator import (
    extract_api_error_info,
    handle_mcp_chat,
    handle_mcp_elicitation_response,
)
from k8s_mcp_backend.mcp_server import mcp as mcp_server_instance


async def _telemetry_tick_loop() -> None:
    while True:
        await asyncio.sleep(2.0)
        k8s_service.tick()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    tick_task = asyncio.create_task(_telemetry_tick_loop())
    try:
        yield
    finally:
        tick_task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await tick_task


app = FastAPI(
    title="KubeContext K8s Client API & MCP Server",
    version="1.0.0",
    lifespan=lifespan,
)

cors_origins = [
    origin.strip()
    for origin in os.environ.get("CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class McpChatRequest(BaseModel):
    sessionId: str
    clusterId: str
    namespace: str
    selectedPodId: Optional[str] = None
    message: str


class McpRespondRequest(BaseModel):
    sessionId: str
    requestId: str
    submitted: bool
    values: Optional[Dict[str, Any]] = None


@app.get("/api/health")
async def health() -> Dict[str, Any]:
    return {
        "ok": True,
        "backend": "k8s-mcp-backend",
        "k8sMode": k8s_service.mode,
        "mcpServer": mcp_server_instance.name,
    }


@app.post("/api/clusters/reload")
async def reload_kubeconfig() -> Dict[str, Any]:
    mode = await asyncio.to_thread(k8s_service.reload_kubeconfig)
    return {"ok": True, "k8sMode": mode}


@app.get("/api/clusters")
async def list_clusters() -> Dict[str, Any]:
    clusters = await asyncio.to_thread(k8s_service.get_cluster_summaries)
    return {"clusters": clusters, "k8sMode": k8s_service.mode}


@app.get("/api/clusters/{cluster_id}")
async def get_cluster(cluster_id: str, namespace: Optional[str] = Query(default=None)) -> Dict[str, Any]:
    cluster = await asyncio.to_thread(k8s_service.get_cluster_state, cluster_id, namespace)
    if not cluster:
        raise HTTPException(status_code=404, detail=f'Cluster "{cluster_id}" not found.')
    return {"cluster": cluster, "k8sMode": k8s_service.mode}


@app.get("/api/clusters/{cluster_id}/namespaces/{namespace}/pods/{pod_id}/telemetry")
async def get_pod_telemetry(cluster_id: str, namespace: str, pod_id: str) -> Dict[str, Any]:
    pod = await asyncio.to_thread(k8s_service.get_pod_by_id, cluster_id, namespace, pod_id)
    if not pod:
        raise HTTPException(status_code=404, detail=f'Pod "{pod_id}" not found in {cluster_id}/{namespace}.')
    logs = await asyncio.to_thread(k8s_service.get_pod_logs, cluster_id, namespace, pod["id"])
    return {"pod": pod, "logs": logs, "k8sMode": k8s_service.mode}


@app.post("/api/mcp/chat")
async def mcp_chat(body: McpChatRequest):
    if not body.sessionId or not body.clusterId or not body.namespace or not body.message:
        raise HTTPException(
            status_code=400,
            detail="Missing required fields: sessionId, clusterId, namespace, message.",
        )
    try:
        return await asyncio.to_thread(
            handle_mcp_chat,
            session_id=body.sessionId,
            cluster_id=body.clusterId,
            namespace=body.namespace,
            message=body.message,
            selected_pod_id=body.selectedPodId,
        )
    except Exception as err:
        status, message = extract_api_error_info(err)
        print(f"[k8s-mcp-backend Chat Error] {status}: {message}")
        return JSONResponse(status_code=status, content={"error": message})


@app.post("/api/mcp/respond")
async def mcp_respond(body: McpRespondRequest):
    if not body.sessionId or not body.requestId:
        raise HTTPException(
            status_code=400,
            detail="Missing required fields: sessionId, requestId, submitted.",
        )
    try:
        return await asyncio.to_thread(
            handle_mcp_elicitation_response,
            session_id=body.sessionId,
            request_id=body.requestId,
            submitted=body.submitted,
            values=body.values,
        )
    except ValueError as err:
        return JSONResponse(status_code=400, content={"error": str(err)})
    except Exception as err:
        status, message = extract_api_error_info(err)
        print(f"[k8s-mcp-backend Respond Error] {status}: {message}")
        return JSONResponse(status_code=status, content={"error": message})


def run() -> None:
    port = int(os.environ.get("PORT", "8001"))
    uvicorn.run("k8s_mcp_backend.api:app", host="0.0.0.0", port=port, reload=False)


if __name__ == "__main__":
    run()

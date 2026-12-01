import asyncio
from contextlib import asynccontextmanager
import json
from pathlib import Path
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import Dict, Any

from app.simulation.virtual_iot import farm_manager
from app.simulation.what_if_engine import WhatIfSimulationEngine
from app.models.schemas import WhatIfScenarioRequest, WhatIfScenarioResponse, PondState
from app.twin_worker import handle_request as handle_stateless_twin_request

# Connected WebSocket clients
active_connections: list[WebSocket] = []


async def simulation_background_clock():
    while True:
        try:
            # Advance simulation by 2 virtual minutes every 2 wall-clock seconds
            farm_manager.tick_simulation(dt_minutes=2.0)

            # Broadcast to all live connected dashboards
            if active_connections:
                payload = {p_id: (p.model_dump() if hasattr(p, "model_dump") else p.dict()) for p_id, p in farm_manager.ponds.items()}
                json_str = json.dumps(payload)
                for conn in active_connections[:]:
                    try:
                        await conn.send_text(json_str)
                    except Exception:
                        if conn in active_connections:
                            active_connections.remove(conn)
        except asyncio.CancelledError:
            break
        except Exception as e:
            print(f"Error in simulation ticker: {e}")
        await asyncio.sleep(2.0)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    task = asyncio.create_task(simulation_background_clock())
    try:
        yield
    finally:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass


app = FastAPI(
    title="Digital Aqua Farm API",
    description="Virtual IoT & Digital Twin Backend for Prawn Aquaculture",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ActuatorCommand(BaseModel):
    actuator: str  # "aerator", "feeder", "pump"
    state: bool
    mode: str = "AUTO"


@app.get("/health")
def health():
    return {
        "status": "ok",
        "ponds": len(farm_manager.ponds),
        "websocket_clients": len(active_connections),
        "simulation_hour": round(farm_manager.simulation_hour, 2),
    }


@app.post("/api/twin/what-if")
def run_stateless_what_if(payload: Dict[str, Any]):
    return handle_stateless_twin_request({"mode": "what_if", **payload})


@app.post("/api/twin/forecast")
def run_stateless_forecast(payload: Dict[str, Any]):
    return handle_stateless_twin_request({"mode": "forecast", **payload})

frontend_dir = Path(__file__).resolve().parent.parent.parent / "frontend"
if frontend_dir.exists():
    app.mount("/static", StaticFiles(directory=str(frontend_dir)), name="static")

@app.get("/")
def root():
    index_path = frontend_dir / "index.html"
    if index_path.exists():
        return FileResponse(index_path)
    return {
        "system": "Digital Aqua Farm - Digital Twin Simulation Engine",
        "status": "ONLINE",
        "total_ponds": len(farm_manager.ponds),
        "docs": "/docs"
    }

@app.get("/api/ponds", response_model=Dict[str, PondState])
def get_all_ponds():
    return farm_manager.ponds

@app.get("/api/ponds/{pond_id}", response_model=PondState)
def get_pond(pond_id: str):
    pond = farm_manager.ponds.get(pond_id)
    if not pond:
        raise HTTPException(status_code=404, detail="Pond not found")
    return pond

@app.post("/api/ponds/{pond_id}/actuator")
def control_actuator(pond_id: str, cmd: ActuatorCommand):
    try:
        updated_pond = farm_manager.set_actuator(
            pond_id=pond_id,
            actuator=cmd.actuator,
            state=cmd.state,
            mode=cmd.mode
        )
        return updated_pond
    except KeyError:
        raise HTTPException(status_code=404, detail="Pond not found")

@app.post("/api/ponds/what-if", response_model=WhatIfScenarioResponse)
def run_what_if_analysis(req: WhatIfScenarioRequest):
    pond = farm_manager.ponds.get(req.pond_id)
    if not pond:
        raise HTTPException(status_code=404, detail="Pond not found")
    return WhatIfSimulationEngine.run_scenario(pond, req)

@app.websocket("/ws/live")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    active_connections.append(websocket)
    # Send immediate snapshot
    await websocket.send_text(json.dumps({p_id: (p.model_dump() if hasattr(p, "model_dump") else p.dict()) for p_id, p in farm_manager.ponds.items()}))
    try:
        while True:
            # Listen for client command messages
            data = await websocket.receive_text()
            cmd = json.loads(data)
            if "action" in cmd and cmd["action"] == "set_actuator":
                farm_manager.set_actuator(
                    pond_id=cmd.get("pond_id", "Pond_A"),
                    actuator=cmd.get("actuator"),
                    state=cmd.get("state"),
                    mode=cmd.get("mode")
                )
    except WebSocketDisconnect:
        if websocket in active_connections:
            active_connections.remove(websocket)

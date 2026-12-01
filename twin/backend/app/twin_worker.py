"""
Persistent line-delimited JSON-RPC worker for Digital Aqua Farm Python AI & ODE simulation.
Keeps Pydantic models and bioenergetic/ODE engines warm in memory so requests execute in milliseconds.
"""
import datetime
import json
import sys

from app.ai.predictors import AIPredictorEngine
from app.models.schemas import (
    ActuatorMode,
    ActuatorStatus,
    AIInsights,
    HarvestEconomics,
    PondMetrics,
    PondState,
    SensorTelemetry,
    SpeciesType,
    WhatIfScenarioRequest,
)
from app.simulation.what_if_engine import WhatIfSimulationEngine


def dump_model(obj):
    return obj.model_dump() if hasattr(obj, "model_dump") else obj.dict()


def to_pond_state(p):
    sp = SpeciesType(p["species"])
    sensors = SensorTelemetry(
        temperature=p["temp_c"],
        dissolved_oxygen=p["do_mg_l"],
        ph=p["ph"],
        salinity=p["salinity_ppt"],
        ammonia=p["ammonia_mg_l"],
        nitrite=p.get("nitrite_mg_l", 0.015),
        water_level_m=p["water_level_m"],
        timestamp=datetime.datetime.now().strftime("%I:%M %p"),
    )
    actuators = ActuatorStatus(
        mode=ActuatorMode.AUTO,
        aerator_on=p["aerator_on"],
        feeder_on=p["feeder_on"],
        water_pump_on=p["pump_on"],
    )
    metrics = PondMetrics(
        pond_id=p["pond_id"],
        pond_name=p["pond_name"],
        species=sp,
        area_acres=p["area_acres"],
        stocking_count=p["stocking_count"],
        current_population=p["current_population"],
        culture_day=p["culture_day"],
        avg_weight_g=p["avg_weight_g"],
        total_biomass_kg=p["total_biomass_kg"],
        accumulated_feed_kg=p["accumulated_feed_kg"],
        accumulated_energy_kwh=p["accumulated_energy_kwh"],
    )
    insights = AIPredictorEngine.generate_insights(
        sensors=sensors,
        species=sp,
        culture_day=p["culture_day"],
        avg_weight_g=p["avg_weight_g"],
        population=p["current_population"],
        aerator_on=p["aerator_on"],
    )
    econ = HarvestEconomics(
        expected_harvest_date="Calculated",
        expected_yield_kg=p["total_biomass_kg"],
        farmgate_price_per_kg=340.0,
        projected_revenue=0.0,
        operational_costs={},
        total_costs=0.0,
        expected_profit=0.0,
    )
    return PondState(
        metrics=metrics,
        sensors=sensors,
        actuators=actuators,
        ai_insights=insights,
        economics=econ,
        active_alerts=[],
    )


def handle_request(raw):
    mode = raw.get("mode")
    if mode == "ping":
        return {"pong": True}
    if mode == "what_if":
        ps = to_pond_state(raw["pond"])
        sc = raw["scenario"]
        req = WhatIfScenarioRequest(
            pond_id=ps.metrics.pond_id,
            stop_aeration_hours=sc["stop_aeration_hours"],
            feed_adjustment_pct=sc["feed_adjustment_pct"],
            water_exchange_pct=sc["water_exchange_pct"],
            temperature_shift_c=sc["temperature_shift_c"],
        )
        res = WhatIfSimulationEngine.run_scenario(ps, req)
        return {"scenario": dump_model(res), "insights": dump_model(ps.ai_insights)}
    if mode == "forecast":
        out = []
        for p in raw.get("ponds", []):
            ps = to_pond_state(p)
            out.append({
                "pond_name": p["pond_name"],
                "pond_id": p["raw_id"],
                "insights": dump_model(ps.ai_insights),
            })
        return {"forecasts": out}
    raise ValueError(f"Unsupported worker mode: {mode}")


def main():
    # Signal readiness once imports are complete
    sys.stdout.write(json.dumps({"ready": True}) + "\n")
    sys.stdout.flush()

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req_id = None
        try:
            raw = json.loads(line)
            req_id = raw.get("id")
            result = handle_request(raw)
            sys.stdout.write(json.dumps({"id": req_id, "ok": True, "result": result}) + "\n")
        except Exception as exc:
            sys.stdout.write(json.dumps({"id": req_id, "ok": False, "error": str(exc)}) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()

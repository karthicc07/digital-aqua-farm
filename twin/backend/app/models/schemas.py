from pydantic import BaseModel, Field
from typing import Optional, List, Dict
from enum import Enum

class SpeciesType(str, Enum):
    VANNAMEI = "Pacific White Shrimp (L. vannamei)"
    MONODON = "Black Tiger Shrimp (P. monodon)"

class ActuatorMode(str, Enum):
    AUTO = "AUTO"
    MANUAL = "MANUAL"

class SensorTelemetry(BaseModel):
    temperature: float = Field(..., description="Water temperature in deg C")
    dissolved_oxygen: float = Field(..., description="Dissolved oxygen in mg/L")
    ph: float = Field(..., description="Water pH")
    salinity: float = Field(..., description="Salinity in ppt")
    ammonia: float = Field(..., description="Total un-ionized ammonia NH3 in mg/L")
    nitrite: float = Field(..., description="Nitrite NO2- in mg/L")
    water_level_m: float = Field(..., description="Water depth in meters")
    timestamp: str

class ActuatorStatus(BaseModel):
    mode: ActuatorMode = ActuatorMode.AUTO
    aerator_on: bool = True
    feeder_on: bool = False
    water_pump_on: bool = False
    aerator_power_kw: float = 1.5
    feeder_rate_kg_h: float = 25.0
    pump_rate_m3_h: float = 120.0

class PondMetrics(BaseModel):
    pond_id: str
    pond_name: str
    species: SpeciesType
    area_acres: float = 1.0
    water_volume_m3: float = 4047.0 # 1 acre * 1 meter average depth
    stocking_count: int
    current_population: int
    culture_day: int
    avg_weight_g: float
    total_biomass_kg: float
    accumulated_feed_kg: float
    accumulated_energy_kwh: float

class AIInsights(BaseModel):
    water_quality_grade: str # Good / Moderate / Critical
    predicted_do_in_6h: float
    projected_weight_14d_g: float
    disease_risk_pct: float
    disease_risk_factors: List[str]
    suggested_feed_today_kg: float

class HarvestEconomics(BaseModel):
    expected_harvest_date: str
    expected_yield_kg: float
    farmgate_price_per_kg: float
    projected_revenue: float
    operational_costs: Dict[str, float]
    total_costs: float
    expected_profit: float

class PondState(BaseModel):
    metrics: PondMetrics
    sensors: SensorTelemetry
    actuators: ActuatorStatus
    ai_insights: AIInsights
    economics: HarvestEconomics
    active_alerts: List[str]

class WhatIfScenarioRequest(BaseModel):
    pond_id: str
    stop_aeration_hours: float = 0.0
    feed_adjustment_pct: float = 0.0 # e.g. +20% or -20%
    water_exchange_pct: float = 0.0   # e.g. 15% exchange
    temperature_shift_c: float = 0.0 # climate heatwave or cold drop

class WhatIfScenarioResponse(BaseModel):
    projected_min_do: float
    projected_max_ammonia: float
    projected_growth_change_pct: float
    projected_mortality_risk_pct: float
    economic_impact_net_rs: float
    recommended_action: str
    is_safe: bool

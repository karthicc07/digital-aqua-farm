import datetime
from typing import Dict, List
from app.models.schemas import (
    PondState, PondMetrics, SensorTelemetry, ActuatorStatus,
    SpeciesType, ActuatorMode, AIInsights, HarvestEconomics
)
from app.simulation.physics_ode import WaterPhysicsODE
from app.simulation.bioenergetics import SpeciesBioenergetics
from app.ai.predictors import AIPredictorEngine

class VirtualFarmManager:
    """
    Orchestrates the entire digital farm consisting of 5 ponds.
    Runs the virtual IoT simulation loop, updates digital twin state,
    and dispatches closed-loop control commands.
    """

    def __init__(self):
        self.ponds: Dict[str, PondState] = {}
        self.simulation_hour = 14.0 # 2:00 PM start
        self.init_default_ponds()

    def init_default_ponds(self):
        # Create 5 virtual ponds as in Karthik's specification
        default_configs = [
            ("Pond_A", "Pond A", SpeciesType.VANNAMEI, 100000, 30, 5.2, 4.8, True),
            ("Pond_B", "Pond B", SpeciesType.VANNAMEI, 95000, 45, 9.8, 5.2, True),
            ("Pond_C", "Pond C", SpeciesType.MONODON, 60000, 60, 18.5, 4.4, True),
            ("Pond_D", "Pond D", SpeciesType.VANNAMEI, 110000, 20, 2.8, 5.5, False),
            ("Pond_E", "Pond E", SpeciesType.MONODON, 55000, 75, 26.0, 3.9, True),
        ]

        for p_id, p_name, species, stocking, day, avg_g, init_do, aerator_on in default_configs:
            biomass = round((stocking * avg_g) / 1000.0, 1)
            params = SpeciesBioenergetics.SPECIES_PARAMS[species]

            sensors = SensorTelemetry(
                temperature=29.5,
                dissolved_oxygen=init_do,
                ph=7.8,
                salinity=18.0 if species == SpeciesType.VANNAMEI else 24.0,
                ammonia=0.03,
                nitrite=0.015,
                water_level_m=1.1,
                timestamp=datetime.datetime.now().strftime("%I:%M %p")
            )

            actuators = ActuatorStatus(
                mode=ActuatorMode.AUTO,
                aerator_on=aerator_on,
                feeder_on=False,
                water_pump_on=False
            )

            metrics = PondMetrics(
                pond_id=p_id,
                pond_name=p_name,
                species=species,
                area_acres=1.0,
                stocking_count=stocking,
                current_population=int(stocking * 0.96), # 96% survival
                culture_day=day,
                avg_weight_g=avg_g,
                total_biomass_kg=biomass,
                accumulated_feed_kg=round(biomass * 1.3, 1),
                accumulated_energy_kwh=120.0 + day * 12.0
            )

            ai_insights = AIPredictorEngine.generate_insights(
                sensors=sensors,
                species=species,
                culture_day=day,
                avg_weight_g=avg_g,
                population=metrics.current_population,
                aerator_on=actuators.aerator_on
            )

            est_yield = round((metrics.current_population * params["w_inf"] * 0.6) / 1000.0, 0)
            revenue = round(est_yield * params["market_price_per_kg"], 0)
            costs = {
                "Feed": round(metrics.accumulated_feed_kg * 85.0, 0),
                "Electricity": round(metrics.accumulated_energy_kwh * 7.0, 0),
                "Seed": round(stocking * 0.45, 0),
                "Labor & Probiotics": round(day * 150.0, 0)
            }
            total_cost = sum(costs.values())
            profit = max(0.0, revenue - total_cost)

            economics = HarvestEconomics(
                expected_harvest_date=f"in {params['target_harvest_day'] - day} Days",
                expected_yield_kg=est_yield,
                farmgate_price_per_kg=params["market_price_per_kg"],
                projected_revenue=revenue,
                operational_costs=costs,
                total_costs=total_cost,
                expected_profit=profit
            )

            alerts = []
            if init_do < 4.2:
                alerts.append(f"Low DO Level Detected ({init_do} mg/L)! Aerator turned ON automatically.")

            self.ponds[p_id] = PondState(
                metrics=metrics,
                sensors=sensors,
                actuators=actuators,
                ai_insights=ai_insights,
                economics=economics,
                active_alerts=alerts
            )

    def tick_simulation(self, dt_minutes: float = 1.0):
        """Advances all 5 ponds by dt_minutes."""
        self.simulation_hour = (self.simulation_hour + (dt_minutes / 60.0)) % 24.0
        now_str = datetime.datetime.now().strftime("%I:%M %p")

        for p_id, pond in self.ponds.items():
            # Step physics ODE
            new_do, new_temp, new_ph, new_sal, new_tan, new_no2 = WaterPhysicsODE.step_simulation(
                current_do=pond.sensors.dissolved_oxygen,
                current_temp=pond.sensors.temperature,
                current_ph=pond.sensors.ph,
                current_salinity=pond.sensors.salinity,
                current_tan=pond.sensors.ammonia,
                current_no2=pond.sensors.nitrite,
                biomass_kg=pond.metrics.total_biomass_kg,
                aerator_on=pond.actuators.aerator_on,
                feeder_on=pond.actuators.feeder_on,
                pump_on=pond.actuators.water_pump_on,
                hour_of_day=self.simulation_hour,
                dt_minutes=dt_minutes
            )

            pond.sensors.dissolved_oxygen = new_do
            pond.sensors.temperature = new_temp
            pond.sensors.ph = new_ph
            pond.sensors.salinity = new_sal
            pond.sensors.ammonia = new_tan
            pond.sensors.nitrite = new_no2
            pond.sensors.timestamp = now_str

            # Closed Loop Automation (Virtual PLC)
            if pond.actuators.mode == ActuatorMode.AUTO:
                if new_do < 4.2 and not pond.actuators.aerator_on:
                    pond.actuators.aerator_on = True
                    alert_msg = f"Low DO Detected ({new_do} mg/L)! Aerator turned ON automatically."
                    if alert_msg not in pond.active_alerts:
                        pond.active_alerts.insert(0, alert_msg)
                elif new_do > 7.0 and pond.actuators.aerator_on and self.simulation_hour >= 11.0 and self.simulation_hour <= 15.0:
                    pond.actuators.aerator_on = False # Day-time solar saturation, save power

            # Energy accumulation
            if pond.actuators.aerator_on:
                pond.metrics.accumulated_energy_kwh += (1.5 * (dt_minutes / 60.0))

            # AI Insights Update
            pond.ai_insights = AIPredictorEngine.generate_insights(
                sensors=pond.sensors,
                species=pond.metrics.species,
                culture_day=pond.metrics.culture_day,
                avg_weight_g=pond.metrics.avg_weight_g,
                population=pond.metrics.current_population,
                aerator_on=pond.actuators.aerator_on
            )

    def set_actuator(self, pond_id: str, actuator: str, state: bool, mode: str = None) -> PondState:
        pond = self.ponds.get(pond_id)
        if not pond:
            raise KeyError(f"Pond {pond_id} not found")

        if mode:
            pond.actuators.mode = ActuatorMode(mode)

        if actuator == "aerator":
            pond.actuators.aerator_on = state
        elif actuator == "feeder":
            pond.actuators.feeder_on = state
        elif actuator == "pump":
            pond.actuators.water_pump_on = state

        return pond

farm_manager = VirtualFarmManager()

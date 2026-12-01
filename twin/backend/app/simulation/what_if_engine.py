import copy
from app.models.schemas import PondState, WhatIfScenarioRequest, WhatIfScenarioResponse
from app.simulation.physics_ode import WaterPhysicsODE
from app.simulation.bioenergetics import SpeciesBioenergetics

class WhatIfSimulationEngine:
    """
    High-Speed In-Memory Forward Projection Sandbox.
    Clones live pond digital state and simulates future outcomes for hypothetical farmer interventions.
    """

    @staticmethod
    def run_scenario(pond: PondState, req: WhatIfScenarioRequest) -> WhatIfScenarioResponse:
        # Clone current state
        sim_state = copy.deepcopy(pond)

        min_projected_do = sim_state.sensors.dissolved_oxygen
        max_projected_tan = sim_state.sensors.ammonia
        biomass_kg = sim_state.metrics.total_biomass_kg

        # Fast-forward 24 hours in 15-minute discrete steps (96 ticks)
        steps = 96
        dt_minutes = 15.0
        current_hour = 12.0 # start at midday

        mortality_risk_accum = 0.0
        growth_impact_multiplier = 1.0

        current_do = sim_state.sensors.dissolved_oxygen
        current_temp = sim_state.sensors.temperature + req.temperature_shift_c
        current_ph = sim_state.sensors.ph
        current_salinity = sim_state.sensors.salinity
        current_tan = sim_state.sensors.ammonia
        current_no2 = sim_state.sensors.nitrite

        for step in range(steps):
            hour = (current_hour + (step * dt_minutes / 60.0)) % 24.0

            # Apply what-if conditions
            # Check if aerator is forced OFF by the scenario during night hours (e.g. 01:00 to 05:00)
            if req.stop_aeration_hours > 0 and 1.0 <= hour <= (1.0 + req.stop_aeration_hours):
                aerator_active = False
            else:
                aerator_active = sim_state.actuators.aerator_on

            # Feed multiplier
            feeder_active = (10.0 <= hour <= 11.0 or 16.0 <= hour <= 17.0)
            if req.feed_adjustment_pct != 0:
                current_tan *= (1.0 + (req.feed_adjustment_pct / 100.0) * 0.05)

            # Water pump exchange
            pump_active = (req.water_exchange_pct > 0 and 08.0 <= hour <= 10.0)

            # Step ODE
            current_do, current_temp, current_ph, current_salinity, current_tan, current_no2 = WaterPhysicsODE.step_simulation(
                current_do=current_do,
                current_temp=current_temp,
                current_ph=current_ph,
                current_salinity=current_salinity,
                current_tan=current_tan,
                current_no2=current_no2,
                biomass_kg=biomass_kg,
                aerator_on=aerator_active,
                feeder_on=feeder_active,
                pump_on=pump_active,
                hour_of_day=hour,
                dt_minutes=dt_minutes
            )

            min_projected_do = min(min_projected_do, current_do)
            max_projected_tan = max(max_projected_tan, current_tan)

            # Check lethal hypoxia risk (DO < 3.0 mg/L)
            if current_do < 2.5:
                mortality_risk_accum += 0.4
            elif current_do < 3.2:
                mortality_risk_accum += 0.1

        # Calculate final metrics
        mortality_risk_pct = round(min(95.0, mortality_risk_accum), 1)
        is_safe = (min_projected_do >= 3.8 and max_projected_tan <= 0.08 and mortality_risk_pct < 5.0)

        # Economic calculation
        # Power savings if aerator turned off: 1.5 kW * hours * ₹7/kWh
        power_saved_rs = req.stop_aeration_hours * 1.5 * 7.0
        # Stock loss if mortality occurs: (mortality% * biomass * price/kg)
        species_price = SpeciesBioenergetics.SPECIES_PARAMS[sim_state.metrics.species]["market_price_per_kg"]
        biomass_loss_rs = (mortality_risk_pct / 100.0) * biomass_kg * species_price
        net_impact_rs = round(power_saved_rs - biomass_loss_rs, 2)

        if not is_safe:
            recommended_action = (
                f"DANGER: DO drops to {min_projected_do:.2f} mg/L (Critical threshold < 3.5 mg/L). "
                f"Mortality risk is {mortality_risk_pct}%, potentially losing ₹{biomass_loss_rs:,.0f} in crop! "
                f"Keep aerators ON during night."
            )
        else:
            recommended_action = (
                f"SAFE: Minimum projected DO is {min_projected_do:.2f} mg/L. "
                f"Pond ecosystem remains resilient under this scenario."
            )

        growth_change_pct = round(-5.0 if min_projected_do < 4.0 else (req.feed_adjustment_pct * 0.4), 1)

        return WhatIfScenarioResponse(
            projected_min_do=round(min_projected_do, 2),
            projected_max_ammonia=round(max_projected_tan, 3),
            projected_growth_change_pct=growth_change_pct,
            projected_mortality_risk_pct=mortality_risk_pct,
            economic_impact_net_rs=net_impact_rs,
            recommended_action=recommended_action,
            is_safe=is_safe
        )

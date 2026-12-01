import math
import random
from typing import Tuple

class WaterPhysicsODE:
    """
    Research-Grade Aquaculture Numerical ODE Solver.
    Models oxygen mass transfer, bio-respiration, thermal equilibrium,
    and two-stage nitrification kinetics in intensive shrimp ponds.
    """

    @staticmethod
    def calculate_do_saturation(temp_c: float, salinity_ppt: float) -> float:
        """
        Calculates DO saturation (mg/L) using the standard Weiss / Benson-Krause equation.
        Corrects for temperature and ionic salinity depression.
        """
        tk = temp_c + 273.15
        ln_c_star = (
            -139.34411
            + (1.575701e5 / tk)
            - (6.642308e7 / (tk ** 2))
            + (1.243800e10 / (tk ** 3))
            - (8.621949e11 / (tk ** 4))
            - salinity_ppt * (0.017674 - (10.754 / tk) + (2140.7 / (tk ** 2)))
        )
        return max(4.0, math.exp(ln_c_star))

    @staticmethod
    def kla_aeration(aerator_on: bool, temp_c: float, num_aerators: int = 2) -> float:
        """
        Calculates oxygen mass transfer coefficient K_L*a (1/hr).
        Corrected for water temperature using the standard Arrhenius theta factor (1.024).
        """
        theta = 1.024 ** (temp_c - 20.0)
        base_natural = 0.08 * theta  # Wind-driven surface re-aeration
        if aerator_on:
            # Each 2HP paddlewheel contributes ~0.65 1/hr to a 1-acre pond
            aerator_boost = num_aerators * 0.65 * theta
            return base_natural + aerator_boost
        return base_natural

    @staticmethod
    def step_simulation(
        current_do: float,
        current_temp: float,
        current_ph: float,
        current_salinity: float,
        current_tan: float,
        current_no2: float,
        biomass_kg: float,
        aerator_on: bool,
        feeder_on: bool,
        pump_on: bool,
        hour_of_day: float,
        dt_minutes: float = 5.0
    ) -> Tuple[float, float, float, float, float, float]:
        """
        Solves one time-step (Euler-Maruyama integration) across coupled physical states.
        dt_minutes: integration delta (default: 5 minutes)
        """
        dt_hr = dt_minutes / 60.0

        # --- 1. Temperature Model ---
        # Solar radiation cycle: low at 05:30 (~27.0 C), peak at 14:30 (~31.0 C)
        solar_forcing = 2.0 * math.sin(math.radians((hour_of_day - 8.5) * 15.0))
        target_temp = 29.0 + solar_forcing
        d_temp = (target_temp - current_temp) * 0.35 * dt_hr + random.gauss(0, 0.02)
        new_temp = round(current_temp + d_temp, 2)

        # --- 2. Dissolved Oxygen (DO) ODE ---
        do_sat = WaterPhysicsODE.calculate_do_saturation(new_temp, current_salinity)
        kla = WaterPhysicsODE.kla_aeration(aerator_on, new_temp)

        # Re-aeration transfer flux: dDO/dt = K_L*a * (DO_sat - DO)
        re_aeration_flux = kla * (do_sat - current_do)

        # Photosynthesis production (active between 06:00 and 18:00)
        if 6.0 <= hour_of_day <= 18.0:
            sun_angle = math.radians((hour_of_day - 6.0) * (180.0 / 12.0))
            photosynthesis = 1.65 * math.sin(sun_angle) # mg/L per hr at peak
        else:
            photosynthesis = 0.0

        # Biological Respiration (Prawn biomass + Sediment Oxygen Demand)
        # Shrimp specific oxygen consumption: ~0.35 mg O2 / g shrimp / hr at 28 C
        shrimp_respiration = (biomass_kg * 0.38) / 4047.0 # normalized over 1-acre volume
        sediment_respiration = 0.42 # mg/L/hr microbial sediment sludge demand
        total_respiration = shrimp_respiration + sediment_respiration

        # Total DO derivative
        d_do = (re_aeration_flux + photosynthesis - total_respiration) * dt_hr
        # Add slight sensor noise (Brownian motion)
        new_do = max(1.2, min(12.0, current_do + d_do + random.gauss(0, 0.015)))

        # --- 3. pH & Carbon Dioxide Coupling ---
        # Daytime CO2 assimilation drives pH up (max ~8.4); night respiration drops pH (min ~7.6)
        if 7.0 <= hour_of_day <= 17.0:
            target_ph = 8.15 + 0.25 * math.sin(math.radians((hour_of_day - 7.0) * 18.0))
        else:
            target_ph = 7.65
        d_ph = (target_ph - current_ph) * 0.4 * dt_hr + random.gauss(0, 0.01)
        new_ph = max(6.8, min(9.2, round(current_ph + d_ph, 2)))

        # --- 4. Nitrogenous Waste (TAN & NO2-) Kinetics ---
        # Excretion and uneaten feed breakdown rate
        tan_production_rate = 0.003 if feeder_on else 0.0008 # mg/L/hr
        # Nitrosomonas bacterial oxidation: TAN -> NO2-
        nitrification_k1 = 0.025 * (1.05 ** (new_temp - 20))
        d_tan = (tan_production_rate - nitrification_k1 * current_tan) * dt_hr

        # Nitrobacter bacterial oxidation: NO2- -> NO3-
        nitrification_k2 = 0.035 * (1.05 ** (new_temp - 20))
        d_no2 = (nitrification_k1 * current_tan - nitrification_k2 * current_no2) * dt_hr

        # Water exchange dilution (if water pump is ON)
        if pump_on:
            exchange_rate = 0.05 # 5% per hour turnover
            d_tan -= current_tan * exchange_rate * dt_hr
            d_no2 -= current_no2 * exchange_rate * dt_hr

        new_tan = max(0.005, round(current_tan + d_tan, 4))
        new_no2 = max(0.001, round(current_no2 + d_no2, 4))

        # --- 5. Salinity Dynamics ---
        # Slight evaporation increase without rain/exchange
        salinity_drift = (-0.05 if pump_on else 0.002) * dt_hr
        new_salinity = max(10.0, min(35.0, round(current_salinity + salinity_drift, 1)))

        return (round(new_do, 2), new_temp, new_ph, new_salinity, new_tan, new_no2)

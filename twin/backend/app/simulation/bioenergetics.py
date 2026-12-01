import math
from app.models.schemas import SpeciesType

class SpeciesBioenergetics:
    """
    Bioenergetic growth and feed requirement models for:
    1. Pacific White Shrimp (Litopenaeus vannamei)
    2. Black Tiger Shrimp (Penaeus monodon)
    """

    SPECIES_PARAMS = {
        SpeciesType.VANNAMEI: {
            "w_inf": 35.0,            # Asymptotic maximum weight (grams)
            "k_growth": 0.016,         # Daily growth curvature parameter
            "temp_opt": 30.0,          # Optimal temperature (deg C)
            "salinity_opt": (15.0, 25.0), # Optimal salinity range (ppt)
            "target_harvest_day": 90,  # Typical harvest window
            "base_fcr": 1.35,          # Baseline Feed Conversion Ratio
            "market_price_per_kg": 260.0 # INR / kg farmgate price
        },
        SpeciesType.MONODON: {
            "w_inf": 60.0,            # Asymptotic maximum weight (grams)
            "k_growth": 0.011,         # Slower growth, but reaches larger size
            "temp_opt": 29.0,          # Optimal temperature (deg C)
            "salinity_opt": (18.0, 30.0),
            "target_harvest_day": 130, # Longer culture cycle
            "base_fcr": 1.60,
            "market_price_per_kg": 520.0 # High-value export species
        }
    }

    @classmethod
    def calculate_environmental_multiplier(
        cls, species: SpeciesType, temp_c: float, do_mg_l: float, ph: float, tan_mg_l: float
    ) -> float:
        """
        Calculates penalty multiplier [0.0 - 1.0] on growth based on water stress.
        """
        params = cls.SPECIES_PARAMS[species]

        # Temperature thermal suitability (Gaussian curve around temp_opt)
        temp_factor = math.exp(-0.5 * ((temp_c - params["temp_opt"]) / 3.0) ** 2)

        # Dissolved Oxygen stress
        if do_mg_l >= 4.5:
            do_factor = 1.0
        elif do_mg_l >= 3.0:
            do_factor = 0.5 + 0.5 * ((do_mg_l - 3.0) / 1.5)
        else:
            do_factor = 0.1 # Severe hypoxia, growth halted

        # pH stress (ideal: 7.5 - 8.3)
        if 7.5 <= ph <= 8.3:
            ph_factor = 1.0
        else:
            ph_factor = max(0.2, 1.0 - abs(ph - 7.9) * 0.4)

        # Ammonia toxicity penalty
        ammonia_factor = max(0.1, 1.0 - (tan_mg_l / 0.1) * 0.5)

        return max(0.05, min(1.0, temp_factor * do_factor * ph_factor * ammonia_factor))

    @classmethod
    def estimate_daily_weight_gain(
        cls, species: SpeciesType, culture_day: int, env_multiplier: float
    ) -> float:
        """
        Calculates expected daily weight gain in grams using von Bertalanffy derivative.
        """
        params = cls.SPECIES_PARAMS[species]
        w_inf = params["w_inf"]
        k = params["k_growth"]

        # von Bertalanffy weight equation derivative dW/dt
        t = max(1, culture_day)
        exp_term = 1.0 - math.exp(-k * t)
        if exp_term <= 0:
            return 0.1
        
        # dW/dt = 3 * k * W_inf * (1 - e^-kt)^2 * e^-kt
        dw_dt = 3.0 * k * w_inf * (exp_term ** 2) * math.exp(-k * t)
        return max(0.05, dw_dt * env_multiplier)

    @classmethod
    def calculate_daily_feeding_requirement(
        cls, species: SpeciesType, avg_weight_g: float, population: int
    ) -> float:
        """
        Calculates recommended daily feed in kg using body-weight percentage sliding scale.
        Juvenile shrimp (<3g) eat 6-10% body weight/day; adult shrimp eat 2.5-3.5%/day.
        """
        total_biomass_kg = (avg_weight_g * population) / 1000.0

        if avg_weight_g < 3.0:
            feeding_rate = 0.08
        elif avg_weight_g < 8.0:
            feeding_rate = 0.05
        elif avg_weight_g < 15.0:
            feeding_rate = 0.035
        else:
            feeding_rate = 0.026

        return round(total_biomass_kg * feeding_rate, 2)

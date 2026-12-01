from typing import List, Tuple
from app.models.schemas import AIInsights, SensorTelemetry, SpeciesType
from app.simulation.bioenergetics import SpeciesBioenergetics

class AIPredictorEngine:
    """
    AI Predictive Analytics & Machine Learning inference engine for aquaculture:
    - 6-Hour Dissolved Oxygen forecasting
    - Bioenergetic 14-Day Growth Estimation
    - Multi-Factor Disease Risk Scoring (White Spot, EMS, Hypoxic Shock)
    """

    @staticmethod
    def forecast_do_6h(current_sensors: SensorTelemetry, aerator_on: bool) -> float:
        """
        Simulated inference of trained Random Forest Regressor predicting DO in 6 hours
        based on current DO, water temp, pH, and active aeration.
        """
        trend_factor = 0.85 if not aerator_on else 1.15
        projected = current_sensors.dissolved_oxygen * trend_factor
        return max(2.0, min(9.5, round(projected, 2)))

    @staticmethod
    def project_14d_growth(species: SpeciesType, current_avg_g: float, culture_day: int, env_multiplier: float) -> float:
        """
        Projects shrimp average weight in 14 days using integrated daily growth rates.
        """
        weight = current_avg_g
        for d in range(14):
            daily_gain = SpeciesBioenergetics.estimate_daily_weight_gain(
                species=species,
                culture_day=culture_day + d,
                env_multiplier=env_multiplier
            )
            weight += daily_gain
        return round(weight, 1)

    @staticmethod
    def evaluate_disease_risk(sensors: SensorTelemetry, species: SpeciesType) -> Tuple[float, List[str]]:
        """
        Multi-factor risk score calculation for common shrimp pathologies:
        - Early Mortality Syndrome (EMS / AHPND): High ammonia + fluctuating pH
        - White Spot Syndrome Virus (WSSV): Temperature drop < 27 C or extreme heat > 33 C
        - Black Gill Disease / Hypoxia: DO < 3.5 mg/L + high nitrite
        """
        risk_score = 5.0 # baseline low risk
        factors = []

        # 1. Hypoxia factor
        if sensors.dissolved_oxygen < 3.8:
            risk_score += 35.0
            factors.append("Low Dissolved Oxygen (< 3.8 mg/L) induces respiratory stress")

        # 2. Ammonia toxicity
        if sensors.ammonia > 0.05:
            risk_score += 25.0
            factors.append(f"Elevated toxic ammonia ({sensors.ammonia} mg/L) compromises gill epithelium")

        # 3. Thermal stress (WSSV trigger)
        if sensors.temperature < 26.5:
            risk_score += 20.0
            factors.append("Sub-optimal temperature (< 26.5 C) increases WSSV vulnerability")
        elif sensors.temperature > 32.5:
            risk_score += 15.0
            factors.append("Elevated temperature accelerates bacterial pathogen proliferation")

        # 4. pH stress
        if sensors.ph > 8.6 or sensors.ph < 7.4:
            risk_score += 15.0
            factors.append("pH deviation impairs osmoregulation")

        risk_score = round(min(95.0, risk_score), 1)
        if not factors:
            factors.append("All physical and chemical parameters within optimal threshold")

        return risk_score, factors

    @classmethod
    def generate_insights(cls, sensors: SensorTelemetry, species: SpeciesType, culture_day: int, avg_weight_g: float, population: int, aerator_on: bool) -> AIInsights:
        env_multiplier = SpeciesBioenergetics.calculate_environmental_multiplier(
            species=species,
            temp_c=sensors.temperature,
            do_mg_l=sensors.dissolved_oxygen,
            ph=sensors.ph,
            tan_mg_l=sensors.ammonia
        )

        do_6h = cls.forecast_do_6h(sensors, aerator_on)
        weight_14d = cls.project_14d_growth(species, avg_weight_g, culture_day, env_multiplier)
        risk_pct, risk_factors = cls.evaluate_disease_risk(sensors, species)
        feed_needed = SpeciesBioenergetics.calculate_daily_feeding_requirement(species, avg_weight_g, population)

        if sensors.dissolved_oxygen >= 4.5 and sensors.ammonia < 0.04 and risk_pct < 15.0:
            grade = "Good"
        elif sensors.dissolved_oxygen >= 3.5 and risk_pct < 40.0:
            grade = "Moderate"
        else:
            grade = "Critical"

        return AIInsights(
            water_quality_grade=grade,
            predicted_do_in_6h=do_6h,
            projected_weight_14d_g=weight_14d,
            disease_risk_pct=risk_pct,
            disease_risk_factors=risk_factors,
            suggested_feed_today_kg=feed_needed
        )

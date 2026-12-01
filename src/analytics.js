/**
 * Real aquaculture calculations: biomass, FCR, un-ionized ammonia,
 * optimal feed rations, water safety checks, disease risk, and harvest forecasts.
 */

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function round(n, decimals = 2) {
  const f = Math.pow(10, decimals);
  return Math.round((Number(n) || 0) * f) / f;
}

/**
 * Computes un-ionized toxic ammonia (NH3-N) fraction from Total Ammonia Nitrogen (TAN)
 * using the Emerson et al. (1975) pKa temperature-dependent equilibrium formula.
 */
function computeUnionizedAmmonia(tanMgL, pH, tempC) {
  const tK = (Number(tempC) || 28) + 273.15;
  const pKa = 0.09018 + 2729.92 / tK;
  const frac = 1 / (1 + Math.pow(10, pKa - (Number(pH) || 7.6)));
  return round((Number(tanMgL) || 0) * frac, 4);
}

/**
 * Standard Litopenaeus vannamei daily feed rate (% of biomass) by avg body weight (g).
 */
function getBaseFeedingRatePct(avgWeightG) {
  const w = Number(avgWeightG) || 1;
  if (w < 2) return 8.0;
  if (w < 5) return 5.5;
  if (w < 10) return 4.0;
  if (w < 15) return 3.0;
  if (w < 20) return 2.3;
  return 1.8;
}

/**
 * Target Vannamei growth curve (avg weight in grams by week of culture).
 */
function getTargetWeightForWeek(week) {
  const curve = [0.05, 0.8, 2.1, 4.0, 6.4, 9.1, 12.0, 15.0, 18.0, 20.8, 23.4, 25.8, 28.0];
  if (week <= 0) return curve[0];
  if (week >= curve.length) return round(curve[curve.length - 1] + (week - curve.length + 1) * 2.0, 1);
  const lo = Math.floor(week);
  const hi = Math.ceil(week);
  if (lo === hi) return curve[lo];
  return round(curve[lo] + (curve[hi] - curve[lo]) * (week - lo), 1);
}

function evaluateWaterReading(reading, thresholds) {
  if (!reading) {
    return { status: 'Healthy', score: 100, issues: [], recommendations: [] };
  }
  const issues = [];
  const recommendations = [];
  let penalty = 0;

  const checkRange = (key, label, val, min, max, critLow, critHigh, unit, fixLow, fixHigh) => {
    const v = Number(val);
    if (Number.isNaN(v)) return;
    if ((critLow !== null && v < critLow) || (critHigh !== null && v > critHigh)) {
      penalty += 30;
      issues.push({ param: key, label, value: v, unit, severity: 'Critical', target: `${min}–${max} ${unit}` });
      recommendations.push(v < min ? fixLow : fixHigh);
    } else if (v < min || v > max) {
      penalty += 14;
      issues.push({ param: key, label, value: v, unit, severity: 'Attention', target: `${min}–${max} ${unit}` });
      recommendations.push(v < min ? fixLow : fixHigh);
    }
  };

  checkRange(
    'ph', 'pH', reading.ph, thresholds.ph_min, thresholds.ph_max,
    thresholds.ph_min - 0.5, thresholds.ph_max + 0.5, '',
    'Apply agricultural lime / dolomite to buffer low pH.',
    'Exchange 10-15% water and reduce afternoon algal bloom pH spike.'
  );
  checkRange(
    'do_mg_l', 'Dissolved Oxygen', reading.do_mg_l, thresholds.do_min, thresholds.do_max,
    thresholds.do_min - 1.2, null, 'mg/L',
    'Start aerators immediately and pause feeding until DO > 5.0 mg/L.',
    'Monitor supersaturation during peak afternoon photosynthesis.'
  );
  checkRange(
    'temp_c', 'Temperature', reading.temp_c, thresholds.temp_min, thresholds.temp_max,
    thresholds.temp_min - 3, thresholds.temp_max + 3, '°C',
    'Reduce feed ration by 25% due to slower shrimp metabolism in cooler water.',
    'Increase pond depth/water exchange and boost aeration during hot afternoon.'
  );
  checkRange(
    'salinity_ppt', 'Salinity', reading.salinity_ppt, thresholds.salinity_min, thresholds.salinity_max,
    thresholds.salinity_min - 5, thresholds.salinity_max + 8, 'ppt',
    'Supplement mineral mix (Ca/Mg/K) to support molting at low salinity.',
    'Top up with freshwater gradually (< 2 ppt/day) to avoid osmotic stress.'
  );
  checkRange(
    'nh3_mg_l', 'NH3 (Ammonia)', reading.nh3_mg_l, 0, thresholds.nh3_max,
    null, thresholds.nh3_max * 2.5, 'mg/L',
    '',
    'Apply nitrifying probiotics, siphon pond bottom sludge, and cut feed 20%.'
  );

  const score = clamp(100 - penalty, 10, 100);
  let status = 'Healthy';
  if (issues.some((i) => i.severity === 'Critical') || score < 65) {
    status = 'Critical';
  } else if (issues.length > 0 || score < 88) {
    status = 'Attention';
  }

  return { status, score, issues, recommendations: [...new Set(recommendations)] };
}

function analyzePond(pond, latestReading, feedLogsForPond, machinesForPond, thresholds, options = {}) {
  const stocking = Number(pond.stocking_count) || 0;
  const survivalPct = clamp(Number(pond.survival_rate) || 0, 0, 100);
  const avgWeightG = Number(pond.avg_weight_g) || 0;
  const liveCount = Math.round(stocking * (survivalPct / 100));
  const biomassKg = round((liveCount * avgWeightG) / 1000, 1);

  const initialBiomassKg = round((stocking * 0.01) / 1000, 2); // ~10mg PL12 seed
  const totalFeedKg = options.totalFeedKg !== undefined
    ? round(options.totalFeedKg, 1)
    : round(
        feedLogsForPond.reduce((acc, f) => acc + (Number(f.amount_kg) || 0), 0),
        1
      );
  const netGainKg = Math.max(1, biomassKg - initialBiomassKg);
  const fcr = totalFeedKg > 0 ? round(totalFeedKg / netGainKg, 2) : 0;

  const waterEval = evaluateWaterReading(latestReading, thresholds);

  // Days of culture from stocked_date
  const stockedMs = Date.parse(pond.stocked_date || '') || (Date.now() - 45 * 86400000);
  const docDays = Math.max(1, Math.round((Date.now() - stockedMs) / 86400000));
  const adgGPerDay = round(Math.max(0.05, avgWeightG / docDays), 3);
  const targetHarvestG = Number(pond.target_harvest_g) || 20;
  const remainingG = Math.max(0, targetHarvestG - avgWeightG);
  const daysToHarvest = remainingG <= 0 ? 0 : Math.ceil(remainingG / Math.max(0.12, adgGPerDay));

  // Disease risk calculation (realistic multi-factor weighted score)
  let riskPct = 1.5;
  const riskFactors = [];
  if (latestReading) {
    const doVal = Number(latestReading.do_mg_l);
    const phVal = Number(latestReading.ph);
    const tempVal = Number(latestReading.temp_c);
    const nh3Val = Number(latestReading.nh3_mg_l);
    const toxicNh3 = computeUnionizedAmmonia(nh3Val, phVal, tempVal);

    if (doVal < thresholds.do_min) {
      const add = Math.min(28, (thresholds.do_min - doVal) * 10);
      riskPct += add;
      riskFactors.push(`Low DO (${doVal} mg/L) increasing hypoxia & vibrio susceptibility`);
    }
    if (nh3Val > thresholds.nh3_max) {
      const add = Math.min(30, ((nh3Val - thresholds.nh3_max) / Math.max(0.01, thresholds.nh3_max)) * 12);
      riskPct += add;
      riskFactors.push(`Elevated ammonia (${nh3Val} mg/L; unionized ${toxicNh3} mg/L)`);
    }
    if (phVal < thresholds.ph_min || phVal > thresholds.ph_max) {
      riskPct += 10;
      riskFactors.push(`pH drift (${phVal}) outside ${thresholds.ph_min}–${thresholds.ph_max}`);
    }
    if (tempVal < thresholds.temp_min || tempVal > thresholds.temp_max) {
      riskPct += 8;
      riskFactors.push(`Thermal stress (${tempVal}°C)`);
    }
  }
  const recentLeftoverLogs = feedLogsForPond.slice(0, 5).filter((l) => (l.tray_leftover_pct || 0) > 15);
  if (recentLeftoverLogs.length > 0) {
    riskPct += 6 * recentLeftoverLogs.length;
    riskFactors.push(`Check-tray leftover >15% on ${recentLeftoverLogs.length} recent feeding(s)`);
  }

  riskPct = round(clamp(riskPct, 1.2, 85.0), 1);
  const riskLabel = riskPct < 10 ? 'Low Risk' : riskPct < 28 ? 'Moderate Risk' : 'High Risk';

  // Recommended daily feed ration adjusted for water quality & tray leftovers
  let ratePct = getBaseFeedingRatePct(avgWeightG);
  let rationFactor = 1.0;
  if (latestReading && Number(latestReading.do_mg_l) < thresholds.do_min - 0.5) rationFactor *= 0.7;
  else if (latestReading && Number(latestReading.do_mg_l) < thresholds.do_min) rationFactor *= 0.85;
  if (latestReading && Number(latestReading.nh3_mg_l) > thresholds.nh3_max) rationFactor *= 0.8;
  if (recentLeftoverLogs.length > 0) rationFactor *= 0.85;

  const recommendedDailyFeedKg = round(biomassKg * (ratePct / 100) * rationFactor, 1);

  const runningAerator = machinesForPond.some((m) => m.type === 'aerator' && m.status === 1);
  if (latestReading && Number(latestReading.do_mg_l) < thresholds.do_min && !runningAerator) {
    waterEval.recommendations.unshift(`Turn ON Aerator for ${pond.name} (currently OFF while DO is ${latestReading.do_mg_l} mg/L).`);
  }

  return {
    liveCount,
    biomassKg,
    totalFeedKg,
    fcr,
    docDays,
    adgGPerDay,
    daysToHarvest,
    expectedWeightAtHarvestG: targetHarvestG,
    recommendedDailyFeedKg,
    feedingRatePct: round(ratePct * rationFactor, 2),
    riskPct,
    riskLabel,
    riskFactors,
    waterEval,
  };
}

module.exports = {
  clamp,
  round,
  computeUnionizedAmmonia,
  getBaseFeedingRatePct,
  getTargetWeightForWeek,
  evaluateWaterReading,
  analyzePond,
};

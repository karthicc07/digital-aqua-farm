const fs = require('node:fs');
const path = require('node:path');
const { createPythonWorkerManager } = require('./python_worker');

const DEFAULT_TWIN_DIR = process.env.AQUA_TWIN_DIR
  || path.resolve(__dirname, '..', 'twin');
const BACKEND_DIR = path.join(DEFAULT_TWIN_DIR, 'backend');
const pythonWorker = createPythonWorkerManager(BACKEND_DIR);

const ASSET_ALLOWLIST = new Map([
  ['Digital_Aqua_Farm_Professional.glb', 'Digital_Aqua_Farm_Professional.glb'],
  ['Digital_Aqua_Farm_Full.glb', path.join('frontend', 'Digital_Aqua_Farm_Professional.glb')],
  ['Digital_Aqua_Farm.glb', path.join('frontend', 'Digital_Aqua_Farm.glb')],
  ['prawn_aqua_farm.glb', path.join('frontend', 'prawn_aqua_farm.glb')],
  ['render_01_aerial.png', path.join('renders', 'render_01_aerial.png')],
  ['render_02_top_down.png', path.join('renders', 'render_02_top_down.png')],
  ['render_03_underwater.png', path.join('renders', 'render_03_underwater.png')],
  ['render_04_equipment.png', path.join('renders', 'render_04_equipment.png')],
  ['pond_hd_view.jpg', path.join('frontend', 'pond_hd_view.jpg')],
  ['farm_realistic_view.jpg', path.join('frontend', 'farm_realistic_view.jpg')],
]);

function resolveTwinAsset(assetName) {
  const rel = ASSET_ALLOWLIST.get(assetName);
  if (!rel) return null;
  const full = path.join(DEFAULT_TWIN_DIR, rel);
  if (!fs.existsSync(full)) return null;
  return full;
}

async function probeFastApi(twinUrl) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 900);
  try {
    const res = await fetch(`${twinUrl.replace(/\/$/, '')}/api/ponds`, { signal: ctrl.signal });
    if (!res.ok) return { reachable: false, pondCount: 0 };
    const data = await res.json();
    return { reachable: true, pondCount: Object.keys(data || {}).length };
  } catch {
    return { reachable: false, pondCount: 0 };
  } finally {
    clearTimeout(timer);
  }
}

async function getTwinStatus(settings = {}) {
  const backendDir = path.join(DEFAULT_TWIN_DIR, 'backend');
  const whatIfPath = path.join(backendDir, 'app', 'simulation', 'what_if_engine.py');
  const glbFiles = ['Digital_Aqua_Farm_Professional.glb', 'Digital_Aqua_Farm_Full.glb', 'prawn_aqua_farm.glb']
    .filter((k) => resolveTwinAsset(k) !== null);
  const renders = [
    'render_01_aerial.png',
    'render_02_top_down.png',
    'render_03_underwater.png',
    'render_04_equipment.png',
    'pond_hd_view.jpg',
    'farm_realistic_view.jpg',
  ].filter((k) => resolveTwinAsset(k) !== null);

  const twinUrl = settings.twin_api_url || process.env.TWIN_API_URL || 'http://127.0.0.1:8000';
  const fastApi = await probeFastApi(twinUrl);

  return {
    twinRoot: DEFAULT_TWIN_DIR,
    connected: fs.existsSync(DEFAULT_TWIN_DIR),
    glbAvailable: glbFiles.length > 0,
    glbFiles,
    renders,
    pythonEngineAvailable: fs.existsSync(whatIfPath),
    pythonWorker: pythonWorker.getStats(),
    twinUrl,
    fastApiReachable: fastApi.reachable,
    fastApiPondCount: fastApi.pondCount,
  };
}

function mapSpeciesName(speciesStr) {
  const s = String(speciesStr || '').toLowerCase();
  if (s.includes('monodon') || s.includes('tiger')) {
    return 'Black Tiger Shrimp (P. monodon)';
  }
  return 'Pacific White Shrimp (L. vannamei)';
}

function buildPythonPayload(pond, latestReading, machines = [], scenario = {}) {
  const stockedMs = Date.parse(pond.stocked_date || '') || (Date.now() - 30 * 86400000);
  const doc = Math.max(1, Math.round((Date.now() - stockedMs) / 86400000));
  const stocking = Number(pond.stocking_count) || 30000;
  const survival = Number(pond.survival_rate) || 92;
  const pop = Math.max(1, Math.round(stocking * (survival / 100)));
  const avgG = Math.max(0.1, Number(pond.avg_weight_g) || 5.0);
  const biomassKg = Number(((pop * avgG) / 1000).toFixed(2));
  const aeratorOn = machines.some((m) => m.type === 'aerator' && m.status === 1);
  const feederOn = machines.some((m) => m.type === 'feeder' && m.status === 1);
  const pumpOn = machines.some((m) => m.type === 'pump' && m.status === 1);

  return {
    pond: {
      pond_id: `Pond_${pond.id}`,
      pond_name: pond.name,
      species: mapSpeciesName(pond.species),
      area_acres: Number(((Number(pond.area_m2) || 1000) / 4046.86).toFixed(2)),
      stocking_count: stocking,
      current_population: pop,
      culture_day: doc,
      avg_weight_g: avgG,
      total_biomass_kg: Math.max(1, biomassKg),
      accumulated_feed_kg: Number((biomassKg * 1.3).toFixed(1)),
      accumulated_energy_kwh: Number(machines.reduce((a, m) => a + (Number(m.energy_kwh) || 0), 0).toFixed(2)),
      temp_c: Number(latestReading?.temp_c ?? 28.5),
      do_mg_l: Number(latestReading?.do_mg_l ?? 6.5),
      ph: Number(latestReading?.ph ?? 7.6),
      salinity_ppt: Number(latestReading?.salinity_ppt ?? 15.0),
      ammonia_mg_l: Number(latestReading?.nh3_mg_l ?? 0.02),
      nitrite_mg_l: 0.015,
      water_level_m: Number(pond.depth_m ?? 1.4),
      aerator_on: aeratorOn,
      feeder_on: feederOn,
      pump_on: pumpOn,
    },
    scenario: {
      stop_aeration_hours: Number(scenario.stop_aeration_hours) || 0,
      feed_adjustment_pct: Number(scenario.feed_adjustment_pct) || 0,
      water_exchange_pct: Number(scenario.water_exchange_pct) || 0,
      temperature_shift_c: Number(scenario.temperature_shift_c) || 0,
    },
  };
}

async function execPythonBridge(mode, inputPayload) {
  if (!fs.existsSync(path.join(BACKEND_DIR, 'app', 'simulation', 'what_if_engine.py'))) {
    throw new Error('digital-aqua-farm Python simulation engine not found.');
  }
  return pythonWorker.exec(mode, inputPayload);
}

async function runPythonWhatIf(pond, latestReading, machines, scenario) {
  const payload = buildPythonPayload(pond, latestReading, machines, scenario);
  return execPythonBridge('what_if', payload);
}

async function runPythonForecast(enrichedPonds) {
  const ponds = enrichedPonds.map((p) => ({
    ...buildPythonPayload(p, p.latestReading, p.machines, {}).pond,
    raw_id: p.id,
  }));
  if (!ponds.length) return { forecasts: [] };
  return execPythonBridge('forecast', { ponds });
}

function getWorkerStats() {
  return pythonWorker.getStats();
}

function warmPythonWorker() {
  return pythonWorker.ensureStarted().catch(() => null);
}

function shutdownPythonBridge() {
  pythonWorker.shutdown();
}

async function syncFastApiToSqlite(db, twinUrl, insertReadingFn, logActivityFn) {
  const cleanUrl = (twinUrl || 'http://127.0.0.1:8000').replace(/\/$/, '');
  const res = await fetch(`${cleanUrl}/api/ponds`);
  if (!res.ok) throw new Error(`FastAPI twin returned HTTP ${res.status}`);
  const data = await res.json();
  const entries = Object.values(data || {});
  let importedCount = 0;

  for (const tp of entries) {
    const m = tp.metrics;
    const s = tp.sensors;
    const a = tp.actuators;
    if (!m || !s) continue;

    let pond = db.prepare('SELECT * FROM ponds WHERE name = ? AND active = 1').get(m.pond_name);
    if (!pond) {
      const stockedDate = new Date(Date.now() - (Number(m.culture_day) || 1) * 86400000).toISOString().slice(0, 10);
      const areaM2 = Math.round((Number(m.area_acres) || 1) * 4046.86);
      const surv = m.stocking_count > 0 ? Number(((m.current_population / m.stocking_count) * 100).toFixed(1)) : 92;
      const info = db.prepare(`
        INSERT INTO ponds (name, area_m2, depth_m, species, stocked_date, stocking_count, avg_weight_g, survival_rate, target_harvest_g, notes, active)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 22, ?, 1)
      `).run(m.pond_name, areaM2, Number(s.water_level_m) || 1.4, m.species, stockedDate, m.stocking_count, m.avg_weight_g, surv, 'Synced from Digital Twin Engine');
      const pid = Number(info.lastInsertRowid);
      db.prepare('INSERT INTO machines (pond_id, name, type, power_kw, status, auto_rule) VALUES (?, ?, ?, 1.5, ?, ?)')
        .run(pid, `${m.pond_name} Aerator`, 'aerator', a?.aerator_on ? 1 : 0, 'Synced with Digital Twin');
      db.prepare('INSERT INTO machines (pond_id, name, type, power_kw, status, auto_rule) VALUES (?, ?, ?, 0.4, ?, ?)')
        .run(pid, `${m.pond_name} Feeder`, 'feeder', a?.feeder_on ? 1 : 0, 'Synced with Digital Twin');
      db.prepare('INSERT INTO machines (pond_id, name, type, power_kw, status, auto_rule) VALUES (?, ?, ?, 2.2, ?, ?)')
        .run(pid, `${m.pond_name} Pump`, 'pump', a?.water_pump_on ? 1 : 0, 'Synced with Digital Twin');
      pond = db.prepare('SELECT * FROM ponds WHERE id = ?').get(pid);
    } else {
      db.prepare('UPDATE ponds SET avg_weight_g = ? WHERE id = ?').run(m.avg_weight_g, pond.id);
      if (a) {
        db.prepare("UPDATE machines SET status = ? WHERE pond_id = ? AND type = 'aerator'").run(a.aerator_on ? 1 : 0, pond.id);
        db.prepare("UPDATE machines SET status = ? WHERE pond_id = ? AND type = 'feeder'").run(a.feeder_on ? 1 : 0, pond.id);
        db.prepare("UPDATE machines SET status = ? WHERE pond_id = ? AND type = 'pump'").run(a.water_pump_on ? 1 : 0, pond.id);
      }
    }

    insertReadingFn(db, {
      pond_id: pond.id,
      temp_c: s.temperature,
      do_mg_l: s.dissolved_oxygen,
      ph: s.ph,
      salinity_ppt: s.salinity,
      nh3_mg_l: s.ammonia,
      source: 'FastAPI Digital Twin',
    });
    importedCount++;
  }

  if (logActivityFn) {
    logActivityFn(db, `Synced ${importedCount} pond(s) from FastAPI Digital Twin (${cleanUrl})`, 'System', 'info', null);
  }
  return importedCount;
}

async function pushActuatorToFastApi(twinUrl, pondName, machineType, status) {
  const cleanUrl = (twinUrl || 'http://127.0.0.1:8000').replace(/\/$/, '');
  const pondKey = String(pondName || '').trim().replace(/\s+/g, '_');
  const actuatorMap = { aerator: 'aerator', feeder: 'feeder', pump: 'pump' };
  const actuator = actuatorMap[machineType];
  if (!actuator || !pondKey) return;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 800);
  try {
    await fetch(`${cleanUrl}/api/ponds/${encodeURIComponent(pondKey)}/actuator`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actuator, state: Boolean(status), mode: 'MANUAL' }),
      signal: ctrl.signal,
    });
  } catch {
    // Non-blocking sync when FastAPI isn't actively running
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  DEFAULT_TWIN_DIR,
  resolveTwinAsset,
  getTwinStatus,
  runPythonWhatIf,
  runPythonForecast,
  syncFastApiToSqlite,
  pushActuatorToFastApi,
  getWorkerStats,
  warmPythonWorker,
  shutdownPythonBridge,
};

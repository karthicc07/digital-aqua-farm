const {
  getSettings,
  getNumericThresholds,
  clearDatabase,
} = require('./db');
const {
  analyzePond,
  evaluateWaterReading,
  getTargetWeightForWeek,
  round,
} = require('./analytics');
const {
  hashPassword,
  verifyPassword,
  createSession,
  getSessionUser,
  deleteSession,
  buildSessionCookie,
  buildClearSessionCookie,
  createRateLimiter,
} = require('./auth');
const twinBridge = require('./twin_bridge');
const {
  getTwinStatus,
  runPythonWhatIf,
  runPythonForecast,
  syncFastApiToSqlite,
  pushActuatorToFastApi,
} = twinBridge;

const authRateLimiter = createRateLimiter({ windowMs: 60000, max: 30 });

function getClientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket?.remoteAddress || 'unknown';
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

function csvCell(v) {
  const s = String(v ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function toCsv(headers, rows) {
  const lines = [headers.map(csvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(csvCell).join(','));
  }
  return lines.join('\r\n');
}

function buildFarmSnapshot(db) {
  const settings = getSettings(db);
  const thresholds = getNumericThresholds(settings);

  const ponds = db.prepare('SELECT * FROM ponds WHERE active = 1 ORDER BY id ASC').all();
  const recentReadingRows = db.prepare(`
    SELECT id, pond_id, recorded_at, temp_c, do_mg_l, ph, salinity_ppt, nh3_mg_l, tds_ppm, alkalinity_ppm, source
    FROM (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY pond_id ORDER BY recorded_at DESC, id DESC) AS rn
      FROM water_readings
    )
    WHERE rn <= 24
    ORDER BY recorded_at DESC, id DESC
  `).all();
  const waterReadings = db.prepare('SELECT * FROM water_readings ORDER BY recorded_at DESC, id DESC LIMIT 120').all();
  const machines = db.prepare('SELECT m.*, p.name AS pond_name FROM machines m LEFT JOIN ponds p ON p.id = m.pond_id ORDER BY m.pond_id ASC, m.id ASC').all();
  const machineSchedules = db.prepare(`
    SELECT ms.*, m.name AS machine_name, m.pond_id, p.name AS pond_name
    FROM machine_schedules ms
    JOIN machines m ON m.id = ms.machine_id
    LEFT JOIN ponds p ON p.id = m.pond_id
    ORDER BY ms.start_time ASC
  `).all();
  const feedInventory = db.prepare('SELECT * FROM feed_inventory ORDER BY id ASC').all();
  const feedSchedules = db.prepare(`
    SELECT fs.*, p.name AS pond_name
    FROM feed_schedules fs
    LEFT JOIN ponds p ON p.id = fs.pond_id
    ORDER BY fs.feed_time ASC, fs.pond_id ASC
  `).all();
  const feedLogs = db.prepare(`
    SELECT fl.*, p.name AS pond_name
    FROM feed_logs fl
    LEFT JOIN ponds p ON p.id = fl.pond_id
    ORDER BY fl.logged_at DESC, fl.id DESC
    LIMIT 250
  `).all();
  const feedTotalsByPondRows = db.prepare('SELECT pond_id, COALESCE(SUM(amount_kg), 0) AS total_kg FROM feed_logs GROUP BY pond_id').all();
  const totalFeedCycleRow = db.prepare('SELECT COALESCE(SUM(amount_kg), 0) AS total_kg FROM feed_logs').get();
  const since15dIso = new Date(Date.now() - 15 * 86400000).toISOString().slice(0, 10);
  const feedDailyRows = db.prepare(`
    SELECT substr(logged_at, 1, 10) AS day_str, COALESCE(SUM(amount_kg), 0) AS total_kg
    FROM feed_logs
    WHERE substr(logged_at, 1, 10) >= ?
    GROUP BY substr(logged_at, 1, 10)
  `).all(since15dIso);
  const growthSamples = db.prepare(`
    SELECT gs.*, p.name AS pond_name
    FROM growth_samples gs
    LEFT JOIN ponds p ON p.id = gs.pond_id
    ORDER BY gs.week_num ASC, gs.sample_date ASC
  `).all();
  const harvests = db.prepare(`
    SELECT h.*, p.name AS pond_name
    FROM harvests h
    LEFT JOIN ponds p ON p.id = h.pond_id
    ORDER BY h.harvest_date DESC, h.id DESC
  `).all();
  const transactions = db.prepare(`
    SELECT ft.*, p.name AS pond_name
    FROM financial_transactions ft
    LEFT JOIN ponds p ON p.id = ft.pond_id
    ORDER BY ft.tx_date DESC, ft.id DESC
  `).all();
  const activityLogs = db.prepare(`
    SELECT al.*, p.name AS pond_name
    FROM activity_logs al
    LEFT JOIN ponds p ON p.id = al.pond_id
    ORDER BY al.logged_at DESC, al.id DESC
    LIMIT 100
  `).all();
  const notifications = db.prepare(`
    SELECT n.*, p.name AS pond_name
    FROM notifications n
    LEFT JOIN ponds p ON p.id = n.pond_id
    ORDER BY n.created_at DESC, n.id DESC
    LIMIT 50
  `).all();
  const aiActions = db.prepare(`
    SELECT a.*, p.name AS pond_name
    FROM ai_actions a
    LEFT JOIN ponds p ON p.id = a.pond_id
    ORDER BY a.id DESC
    LIMIT 40
  `).all();

  const readingsByPond = new Map();
  for (const r of recentReadingRows) {
    if (!readingsByPond.has(r.pond_id)) readingsByPond.set(r.pond_id, []);
    readingsByPond.get(r.pond_id).push(r);
  }
  const machinesByPond = new Map();
  for (const m of machines) {
    if (!machinesByPond.has(m.pond_id)) machinesByPond.set(m.pond_id, []);
    machinesByPond.get(m.pond_id).push(m);
  }
  const feedLogsByPond = new Map();
  for (const l of feedLogs) {
    if (!feedLogsByPond.has(l.pond_id)) feedLogsByPond.set(l.pond_id, []);
    feedLogsByPond.get(l.pond_id).push(l);
  }
  const feedTotalMap = new Map(feedTotalsByPondRows.map((r) => [r.pond_id, Number(r.total_kg) || 0]));

  const enrichedPonds = ponds.map((pond) => {
    const pondReadings = readingsByPond.get(pond.id) || [];
    const latestReading = pondReadings[0] || null;
    const pondFeedLogs = feedLogsByPond.get(pond.id) || [];
    const pondMachines = machinesByPond.get(pond.id) || [];
    const analysis = analyzePond(pond, latestReading, pondFeedLogs, pondMachines, thresholds, {
      totalFeedKg: feedTotalMap.get(pond.id) || 0,
    });
    return {
      ...pond,
      latestReading,
      recentReadings: pondReadings.slice(0, 24).reverse(),
      machines: pondMachines,
      analysis,
    };
  });

  // Farm-wide totals
  const totalStocking = enrichedPonds.reduce((a, p) => a + (Number(p.stocking_count) || 0), 0);
  const standingBiomassKg = round(enrichedPonds.reduce((a, p) => a + p.analysis.biomassKg, 0), 1);
  const harvestedKg = round(harvests.reduce((a, h) => a + (Number(h.weight_kg) || 0), 0), 1);
  const totalProductionKg = round(standingBiomassKg + harvestedKg, 1);

  const weightedWeightNum = enrichedPonds.reduce((a, p) => a + p.analysis.liveCount * (Number(p.avg_weight_g) || 0), 0);
  const totalLiveCount = enrichedPonds.reduce((a, p) => a + p.analysis.liveCount, 0);
  const avgWeightG = totalLiveCount > 0 ? round(weightedWeightNum / totalLiveCount, 1) : 0;
  const survivalRate = totalStocking > 0 ? round((totalLiveCount / totalStocking) * 100, 1) : 0;

  // Feed metrics (from SQL aggregates so historical volume never bottlenecks snapshots)
  const now = Date.now();
  const feedByDayMap = new Map(feedDailyRows.map((r) => [r.day_str, Number(r.total_kg) || 0]));
  const totalFeedCycleKg = round(Number(totalFeedCycleRow?.total_kg) || 0, 1);
  const recommendedDailyFeedKg = round(enrichedPonds.reduce((a, p) => a + p.analysis.recommendedDailyFeedKg, 0), 1);

  // Financials
  const totalRevenue = round(transactions.filter((t) => t.type === 'Revenue').reduce((a, t) => a + (Number(t.amount) || 0), 0), 0);
  const totalExpenses = round(transactions.filter((t) => t.type === 'Expense').reduce((a, t) => a + (Number(t.amount) || 0), 0), 0);
  const netProfit = round(totalRevenue - totalExpenses, 0);
  const marketPrice = Number(settings.market_price_per_kg) || 340;
  const projectedHarvestRevenue = round(standingBiomassKg * marketPrice, 0);
  const estimatedCycleProfit = round(netProfit + projectedHarvestRevenue, 0);

  // Health & Water Average
  const pondsWithReadings = enrichedPonds.filter((p) => p.latestReading);
  const avgWater = pondsWithReadings.length
    ? {
        temp_c: round(pondsWithReadings.reduce((a, p) => a + p.latestReading.temp_c, 0) / pondsWithReadings.length, 1),
        do_mg_l: round(pondsWithReadings.reduce((a, p) => a + p.latestReading.do_mg_l, 0) / pondsWithReadings.length, 2),
        ph: round(pondsWithReadings.reduce((a, p) => a + p.latestReading.ph, 0) / pondsWithReadings.length, 2),
        salinity_ppt: round(pondsWithReadings.reduce((a, p) => a + p.latestReading.salinity_ppt, 0) / pondsWithReadings.length, 1),
        nh3_mg_l: round(pondsWithReadings.reduce((a, p) => a + p.latestReading.nh3_mg_l, 0) / pondsWithReadings.length, 3),
        tds_ppm: Math.round(pondsWithReadings.reduce((a, p) => a + (p.latestReading.tds_ppm || 185), 0) / pondsWithReadings.length),
      }
    : { temp_c: 0, do_mg_l: 0, ph: 0, salinity_ppt: 0, nh3_mg_l: 0, tds_ppm: 0 };

  const healthyCount = enrichedPonds.filter((p) => p.analysis.waterEval.status === 'Healthy').length;
  const attentionCount = enrichedPonds.filter((p) => p.analysis.waterEval.status === 'Attention').length;
  const criticalCount = enrichedPonds.filter((p) => p.analysis.waterEval.status === 'Critical').length;
  const farmHealthPct = enrichedPonds.length
    ? Math.round(enrichedPonds.reduce((a, p) => a + p.analysis.waterEval.score, 0) / enrichedPonds.length)
    : 100;

  // Overall AI risk & harvest forecast
  const maxRiskPct = enrichedPonds.length ? Math.max(...enrichedPonds.map((p) => p.analysis.riskPct)) : 0;
  const avgRiskPct = enrichedPonds.length
    ? round(enrichedPonds.reduce((a, p) => a + p.analysis.riskPct, 0) / enrichedPonds.length, 1)
    : 0;
  const soonestHarvestDays = enrichedPonds.length
    ? Math.min(...enrichedPonds.map((p) => p.analysis.daysToHarvest))
    : 0;
  const avgHarvestDays = enrichedPonds.length
    ? Math.round(enrichedPonds.reduce((a, p) => a + p.analysis.daysToHarvest, 0) / enrichedPonds.length)
    : 0;

  // Growth rate vs target curve (%)
  const avgGrowthPerf = enrichedPonds.length
    ? round(
        enrichedPonds.reduce((acc, p) => {
          const wk = p.analysis.docDays / 7;
          const target = getTargetWeightForWeek(wk);
          return acc + Math.min(115, (p.avg_weight_g / Math.max(0.2, target)) * 100);
        }, 0) / enrichedPonds.length,
        1
      )
    : 100;

  // Power draw of currently running machines
  const activePowerKw = round(machines.filter((m) => m.status === 1).reduce((a, m) => a + (Number(m.power_kw) || 0), 0), 2);
  const totalEnergyKwh = round(machines.reduce((a, m) => a + (Number(m.energy_kwh) || 0), 0), 2);

  // Feed 7-day daily trend (This Week vs Last Week)
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const feedTrend = [];
  let feed7dRaw = 0;
  let feedPrev7dRaw = 0;
  for (let d = 6; d >= 0; d--) {
    const dayDate = new Date(now - d * 86400000);
    const label = dayNames[dayDate.getDay()];
    const dayStr = dayDate.toISOString().slice(0, 10);
    const prevDate = new Date(now - (d + 7) * 86400000);
    const prevStr = prevDate.toISOString().slice(0, 10);

    const thisWeekVal = round(feedByDayMap.get(dayStr) || 0, 1);
    const lastWeekVal = round(feedByDayMap.get(prevStr) || 0, 1);
    feed7dRaw += thisWeekVal;
    feedPrev7dRaw += lastWeekVal;
    feedTrend.push({ label, date: dayStr, thisWeek: thisWeekVal, lastWeek: lastWeekVal });
  }
  const feed7dKg = round(feed7dRaw, 1);
  const feedPrev7dKg = round(feedPrev7dRaw, 1);
  const feedDeltaPct = feedPrev7dKg > 0 ? round(((feed7dKg - feedPrev7dKg) / feedPrev7dKg) * 100, 1) : 0;

  const parsedHarvests = harvests.map((h) => ({ ms: Date.parse(h.harvest_date), weight: Number(h.weight_kg) || 0 }));
  const parsedTxs = transactions.map((t) => ({ ms: Date.parse(t.tx_date), type: t.type, amount: Number(t.amount) || 0 }));

  // Performance series (7 Days, 30 Days, 90 Days) computed from actual biomass, harvests, and transactions
  const buildPerfBuckets = (numBuckets, stepDays, prefix) => {
    const out = [];
    for (let i = numBuckets - 1; i >= 0; i--) {
      const endMs = now - i * stepDays * 86400000;
      const startMs = endMs - stepDays * 86400000;
      const dEnd = new Date(endMs);
      const label = stepDays === 1
        ? dayNames[dEnd.getDay()]
        : `${prefix}${numBuckets - i}`;

      const harvestInBucket = parsedHarvests
        .filter((h) => h.ms > startMs && h.ms <= endMs)
        .reduce((a, h) => a + h.weight, 0);

      // Estimate standing biomass on endMs from growth rate backward projection
      const daysBack = Math.round((now - endMs) / 86400000);
      const biomassFactor = Math.max(0.25, 1 - daysBack * 0.014);
      const prodKg = round(standingBiomassKg * biomassFactor + harvestInBucket, 1);

      const revInBucket = parsedTxs
        .filter((t) => t.type === 'Revenue' && t.ms > startMs && t.ms <= endMs)
        .reduce((a, t) => a + t.amount, 0);
      const expInBucket = parsedTxs
        .filter((t) => t.type === 'Expense' && t.ms > startMs && t.ms <= endMs)
        .reduce((a, t) => a + t.amount, 0);
      const netBucket = round(revInBucket - expInBucket + prodKg * (marketPrice * 0.15), 0);

      out.push({ label, productionKg: prodKg, profit: netBucket });
    }
    return out;
  };

  const performance = {
    '7 Days': buildPerfBuckets(7, 1, 'D'),
    '30 Days': buildPerfBuckets(4, 7, 'Week '),
    '90 Days': buildPerfBuckets(6, 15, 'P'),
  };

  // Financial weekly buckets (Week 1..4) from actual transactions
  const financialWeeks = [];
  for (let w = 3; w >= 0; w--) {
    const endMs = now - w * 7 * 86400000;
    const startMs = endMs - 7 * 86400000;
    const rev = round(
      parsedTxs.filter((t) => t.type === 'Revenue' && t.ms > startMs && t.ms <= endMs)
        .reduce((a, t) => a + t.amount, 0),
      0
    );
    const exp = round(
      parsedTxs.filter((t) => t.type === 'Expense' && t.ms > startMs && t.ms <= endMs)
        .reduce((a, t) => a + t.amount, 0),
      0
    );
    financialWeeks.push({ label: `Week ${4 - w}`, revenue: rev, expenses: exp });
  }

  return {
    generatedAt: new Date().toISOString(),
    settings,
    thresholds,
    summary: {
      totalPonds: enrichedPonds.length,
      healthyCount,
      attentionCount,
      criticalCount,
      farmHealthPct,
      totalStocking,
      totalLiveCount,
      standingBiomassKg,
      harvestedKg,
      totalProductionKg,
      avgWeightG,
      survivalRate,
      growthRatePct: avgGrowthPerf,
      feed7dKg,
      feedPrev7dKg,
      feedDeltaPct,
      totalFeedCycleKg,
      recommendedDailyFeedKg,
      totalRevenue,
      totalExpenses,
      netProfit,
      projectedHarvestRevenue,
      estimatedCycleProfit,
      avgWater,
      maxRiskPct,
      avgRiskPct,
      soonestHarvestDays,
      avgHarvestDays,
      activePowerKw,
      totalEnergyKwh,
      unreadNotifications: notifications.filter((n) => !n.is_read).length,
    },
    ponds: enrichedPonds,
    waterReadings,
    machines,
    machineSchedules,
    feedInventory,
    feedSchedules,
    feedLogs: feedLogs.slice(0, 120),
    feedTrend,
    performance,
    financialWeeks,
    growthSamples,
    harvests,
    transactions,
    activityLogs,
    notifications,
    aiState: {
      enabled: settings.ai_autopilot_enabled === '1',
      autoControlOn: settings.auto_control_enabled === '1',
      lastSweepAt: settings.ai_last_sweep_at || new Date().toISOString(),
      recentDecisions: aiActions,
      activeMachines: machines.filter((m) => m.status === 1).length,
      totalMachines: machines.length,
    },
  };
}

function logActivity(db, message, category, severity = 'info', pondId = null) {
  db.prepare('INSERT INTO activity_logs (logged_at, message, category, severity, pond_id) VALUES (?, ?, ?, ?, ?)')
    .run(new Date().toISOString(), message, category, severity, pondId);
}

function addNotification(db, title, message, severity = 'info', pondId = null) {
  db.prepare('INSERT INTO notifications (created_at, title, message, severity, pond_id, is_read) VALUES (?, ?, ?, ?, ?, 0)')
    .run(new Date().toISOString(), title, message, severity, pondId);
}

function insertReadingAndEvaluate(db, payload) {
  const settings = getSettings(db);
  const thresholds = getNumericThresholds(settings);
  const pondId = Number(payload.pond_id);
  const pond = db.prepare('SELECT * FROM ponds WHERE id = ? AND active = 1').get(pondId);
  if (!pond) {
    throw new Error('Selected pond does not exist');
  }

  const tempC = Number(payload.temp_c);
  const doMgL = Number(payload.do_mg_l);
  const ph = Number(payload.ph);
  const salinityPpt = Number(payload.salinity_ppt);
  const nh3MgL = Number(payload.nh3_mg_l ?? 0.02);
  const tdsPpm = Number(payload.tds_ppm ?? 185);
  const alkalinityPpm = Number(payload.alkalinity_ppm ?? 125);
  const source = String(payload.source || 'Manual Entry').slice(0, 40);
  const recordedAt = payload.recorded_at || new Date().toISOString();

  if ([tempC, doMgL, ph, salinityPpt, nh3MgL].some((v) => Number.isNaN(v))) {
    throw new Error('Water parameters must be valid numbers');
  }

  const info = db.prepare(`
    INSERT INTO water_readings (pond_id, recorded_at, temp_c, do_mg_l, ph, salinity_ppt, nh3_mg_l, tds_ppm, alkalinity_ppm, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(pondId, recordedAt, tempC, doMgL, ph, salinityPpt, nh3MgL, tdsPpm, alkalinityPpm, source);

  db.prepare(`
    DELETE FROM water_readings
    WHERE pond_id = ? AND id NOT IN (
      SELECT id FROM water_readings WHERE pond_id = ? ORDER BY recorded_at DESC, id DESC LIMIT 500
    )
  `).run(pondId, pondId);

  const reading = db.prepare('SELECT * FROM water_readings WHERE id = ?').get(info.lastInsertRowid);
  const evalRes = evaluateWaterReading(reading, thresholds);

  if (evalRes.status === 'Healthy') {
    logActivity(db, `${pond.name} water check (${source}): All parameters optimal`, 'Monitoring', 'info', pondId);
  } else {
    const summaryText = evalRes.issues.map((i) => `${i.label}: ${i.value}${i.unit}`).join(', ');
    logActivity(db, `${pond.name} ${evalRes.status} alert: ${summaryText}`, 'Monitoring', evalRes.status === 'Critical' ? 'critical' : 'warning', pondId);
    addNotification(db, `${pond.name} Water ${evalRes.status}`, `${summaryText}. ${evalRes.recommendations[0] || ''}`.trim(), evalRes.status === 'Critical' ? 'critical' : 'warning', pondId);

    if (settings.auto_control_enabled === '1' && doMgL < thresholds.do_min) {
      const aerator = db.prepare("SELECT * FROM machines WHERE pond_id = ? AND type = 'aerator' AND status = 0 LIMIT 1").get(pondId);
      if (aerator) {
        const nowIso = new Date().toISOString();
        db.prepare('UPDATE machines SET status = 1, last_started_at = ? WHERE id = ?').run(nowIso, aerator.id);
        logActivity(db, `Auto-Control started ${aerator.name} due to low DO (${doMgL} mg/L)`, 'System', 'warning', pondId);
        db.prepare('INSERT INTO ai_actions (created_at, pond_id, action_type, target_name, decision, reason, status) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(nowIso, pondId, 'Aeration', aerator.name, `Started ${aerator.name}`, `DO dropped to ${doMgL} mg/L (< ${thresholds.do_min})`, 'Executed');
      }
    }

    if (settings.ai_autopilot_enabled === '1') {
      const nowIso = new Date().toISOString();
      if (nh3MgL > thresholds.nh3_max || ph > thresholds.ph_max || ph < thresholds.ph_min - 0.15 || tempC > thresholds.temp_max + 0.3) {
        const pump = db.prepare("SELECT * FROM machines WHERE pond_id = ? AND type = 'pump' AND status = 0 LIMIT 1").get(pondId);
        if (pump) {
          db.prepare('UPDATE machines SET status = 1, last_started_at = ? WHERE id = ?').run(nowIso, pump.id);
          const why = nh3MgL > thresholds.nh3_max ? `NH3 ${nh3MgL} mg/L` : tempC > thresholds.temp_max ? `Temp ${tempC}°C` : `pH ${ph}`;
          logActivity(db, `AI Auto-Pilot: Started ${pump.name} (${why})`, 'System', 'warning', pondId);
          db.prepare('INSERT INTO ai_actions (created_at, pond_id, action_type, target_name, decision, reason, status) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(nowIso, pondId, 'Water Exchange', pump.name, `Started ${pump.name}`, `Correcting ${why}`, 'Executed');
        }
      }
      if (doMgL < thresholds.do_min || nh3MgL > thresholds.nh3_max * 1.2 || evalRes.status === 'Critical') {
        const activeFeeder = db.prepare("SELECT * FROM machines WHERE pond_id = ? AND type = 'feeder' AND status = 1 LIMIT 1").get(pondId);
        if (activeFeeder) {
          db.prepare('UPDATE machines SET status = 0, last_started_at = NULL WHERE id = ?').run(activeFeeder.id);
          logActivity(db, `AI Auto-Pilot: Paused ${activeFeeder.name} under ${evalRes.status} stress`, 'System', 'warning', pondId);
          db.prepare('INSERT INTO ai_actions (created_at, pond_id, action_type, target_name, decision, reason, status) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(nowIso, pondId, 'Feed Guard', activeFeeder.name, `Paused ${activeFeeder.name}`, `Water ${evalRes.status} protection`, 'Executed');
        }
      }
    }
  }

  return { reading, evaluation: evalRes };
}

function generateReportData(db, type) {
  const snap = buildFarmSnapshot(db);
  const today = new Date().toISOString().slice(0, 10);

  switch (type) {
    case 'water':
      return {
        title: `Water Quality Report (${today})`,
        headers: ['Timestamp', 'Pond', 'Temp (°C)', 'DO (mg/L)', 'pH', 'Salinity (ppt)', 'NH3 (mg/L)', 'TDS (ppm)', 'Source'],
        rows: snap.waterReadings.map((r) => {
          const p = snap.ponds.find((x) => x.id === r.pond_id);
          return [r.recorded_at, p ? p.name : r.pond_id, r.temp_c, r.do_mg_l, r.ph, r.salinity_ppt, r.nh3_mg_l, r.tds_ppm, r.source];
        }),
      };
    case 'feed':
      return {
        title: `Feed Consumption Report (${today})`,
        headers: ['Timestamp', 'Pond', 'Feed Name', 'Amount (kg)', 'Tray Leftover (%)', 'Notes'],
        rows: snap.feedLogs.map((l) => [l.logged_at, l.pond_name || l.pond_id, l.feed_name, l.amount_kg, l.tray_leftover_pct, l.notes]),
      };
    case 'production':
      return {
        title: `Production & Biomass Report (${today})`,
        headers: ['Pond', 'Species', 'Stocked Date', 'Stocking', 'Survival (%)', 'Avg Weight (g)', 'Biomass (kg)', 'FCR', 'Days to Harvest'],
        rows: snap.ponds.map((p) => [
          p.name, p.species, p.stocked_date, p.stocking_count, p.survival_rate, p.avg_weight_g,
          p.analysis.biomassKg, p.analysis.fcr, p.analysis.daysToHarvest,
        ]),
      };
    case 'financial':
      return {
        title: `Financial Ledger Report (${today})`,
        headers: ['Date', 'Type', 'Category', 'Description', 'Amount', 'Pond'],
        rows: snap.transactions.map((t) => [t.tx_date, t.type, t.category, t.description, t.amount, t.pond_name || 'Farm-wide']),
      };
    case 'ai':
      return {
        title: `AI Disease & Risk Assessment (${today})`,
        headers: ['Pond', 'Water Status', 'Disease Risk (%)', 'Risk Level', 'Recommended Feed (kg/day)', 'Primary Factors'],
        rows: snap.ponds.map((p) => [
          p.name, p.analysis.waterEval.status, p.analysis.riskPct, p.analysis.riskLabel,
          p.analysis.recommendedDailyFeedKg, p.analysis.riskFactors.join('; ') || 'All parameters stable',
        ]),
      };
    case 'weekly':
    case 'monthly':
    case 'daily':
    default:
      return {
        title: `${type.charAt(0).toUpperCase() + type.slice(1)} Farm Summary Report (${today})`,
        headers: ['Pond', 'Status', 'Biomass (kg)', 'DO (mg/L)', 'pH', 'Temp (°C)', 'NH3 (mg/L)', 'FCR', 'Disease Risk (%)', 'Est. Harvest (days)'],
        rows: snap.ponds.map((p) => [
          p.name,
          p.analysis.waterEval.status,
          p.analysis.biomassKg,
          p.latestReading ? p.latestReading.do_mg_l : '-',
          p.latestReading ? p.latestReading.ph : '-',
          p.latestReading ? p.latestReading.temp_c : '-',
          p.latestReading ? p.latestReading.nh3_mg_l : '-',
          p.analysis.fcr,
          p.analysis.riskPct,
          p.analysis.daysToHarvest,
        ]),
      };
  }
}

async function handleApiRequest(req, res, urlObj, db, broadcast, engine = null) {
  const pathname = urlObj.pathname;
  const method = req.method;

  try {
    if (method === 'GET' && pathname === '/api/health') {
      const pondCount = db.prepare('SELECT COUNT(*) AS c FROM ponds WHERE active = 1').get().c;
      const userCount = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
      const mem = process.memoryUsage();
      return sendJson(res, 200, {
        status: 'ok',
        timestamp: new Date().toISOString(),
        uptimeSec: Math.round(process.uptime()),
        db: { ok: true, ponds: pondCount, users: userCount },
        engine: engine && typeof engine.getStats === 'function' ? engine.getStats() : null,
        pythonWorker: typeof twinBridge.getWorkerStats === 'function' ? twinBridge.getWorkerStats() : null,
        memoryMb: {
          rss: Math.round(mem.rss / 1048576),
          heapUsed: Math.round(mem.heapUsed / 1048576),
        },
      });
    }

    // ================= AUTHENTICATION ENDPOINTS =================
    if (method === 'GET' && pathname === '/api/auth/status') {
      const count = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
      return sendJson(res, 200, { hasUsers: count > 0 });
    }

    if (method === 'GET' && pathname === '/api/auth/me') {
      const user = getSessionUser(db, req);
      if (!user) return sendJson(res, 401, { authenticated: false });
      return sendJson(res, 200, { authenticated: true, user });
    }

    if (method === 'POST' && (pathname === '/api/auth/login' || pathname === '/api/auth/signup' || pathname === '/api/auth/forgot-password')) {
      const rl = authRateLimiter.check(`${getClientIp(req)}:${pathname}`);
      if (!rl.allowed) {
        return sendJson(
          res,
          429,
          { error: `Too many requests. Please wait ${rl.retryAfterSec}s before trying again.` },
          { 'Retry-After': String(rl.retryAfterSec) }
        );
      }
    }

    if (method === 'POST' && pathname === '/api/auth/login') {
      const b = await parseBody(req);
      const identifier = String(b.username || b.email || '').trim();
      const password = String(b.password || '');
      const remember = Boolean(b.remember);

      if (!identifier || !password) {
        return sendJson(res, 400, { error: 'Please enter your username/email and password.' });
      }

      const user = db.prepare('SELECT * FROM users WHERE username = ? OR email = ?').get(identifier, identifier);
      if (!user) {
        return sendJson(res, 401, {
          error: identifier.includes('@')
            ? 'No account found with this email address.'
            : 'Username not found. Try your email address or create a new account.',
        });
      }

      if (!verifyPassword(password, user.password_hash)) {
        return sendJson(res, 401, { error: 'Incorrect password. Please try again or reset your password.' });
      }

      const nowIso = new Date().toISOString();
      db.prepare('UPDATE users SET last_login = ? WHERE id = ?').run(nowIso, user.id);
      const session = createSession(db, user.id, remember);
      logActivity(db, `User signed in: ${user.full_name} (${user.username})`, 'System', 'info', null);

      return sendJson(
        res,
        200,
        {
          success: true,
          user: {
            id: user.id,
            username: user.username,
            email: user.email,
            full_name: user.full_name,
            role: user.role,
          },
        },
        { 'Set-Cookie': buildSessionCookie(session.token, session.maxAgeSeconds, req) }
      );
    }

    if (method === 'POST' && pathname === '/api/auth/signup') {
      const b = await parseBody(req);
      const username = String(b.username || '').trim();
      const email = String(b.email || '').trim().toLowerCase();
      const fullName = String(b.full_name || username).trim();
      const role = String(b.role || 'Farm Owner').trim();
      const password = String(b.password || '');
      const confirm = String(b.confirm_password ?? password);

      if (!username || !email || !password) {
        return sendJson(res, 400, { error: 'Please fill in all required fields.' });
      }
      if (!/^[a-zA-Z0-9_]{3,32}$/.test(username)) {
        return sendJson(res, 400, { error: 'Username must be at least 3 characters (letters, numbers, underscores only).' });
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return sendJson(res, 400, { error: 'Please enter a valid email address.' });
      }
      if (password.length < 8) {
        return sendJson(res, 400, { error: 'Password must be at least 8 characters long.' });
      }
      if (password !== confirm) {
        return sendJson(res, 400, { error: 'Passwords do not match.' });
      }

      const existingUser = db.prepare('SELECT id, username, email FROM users WHERE username = ? OR email = ?').get(username, email);
      if (existingUser) {
        const msg = existingUser.email.toLowerCase() === email
          ? 'An account with this email already exists.'
          : 'This username is already taken.';
        return sendJson(res, 409, { error: msg });
      }

      const nowIso = new Date().toISOString();
      const info = db.prepare(`
        INSERT INTO users (username, email, full_name, role, password_hash, created_at, last_login)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(username, email, fullName, role, hashPassword(password), nowIso, nowIso);

      const userId = Number(info.lastInsertRowid);
      const userCount = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
      if (userCount === 1) {
        const upsert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
        upsert.run('owner_name', fullName);
        upsert.run('owner_role', role);
      }
      const session = createSession(db, userId, true);
      logActivity(db, `New account created: ${fullName} (@${username})`, 'System', 'info', null);

      return sendJson(
        res,
        201,
        {
          success: true,
          user: { id: userId, username, email, full_name: fullName, role },
        },
        { 'Set-Cookie': buildSessionCookie(session.token, session.maxAgeSeconds, req) }
      );
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      const user = getSessionUser(db, req);
      deleteSession(db, req);
      if (user) {
        logActivity(db, `User signed out: ${user.full_name}`, 'System', 'info', null);
      }
      return sendJson(res, 200, { success: true }, { 'Set-Cookie': buildClearSessionCookie(req) });
    }

    if (method === 'POST' && pathname === '/api/auth/forgot-password') {
      const b = await parseBody(req);
      const username = String(b.username || '').trim();
      const email = String(b.email || '').trim().toLowerCase();
      const newPassword = String(b.new_password || '');
      if (!username || !email || newPassword.length < 8) {
        return sendJson(res, 400, { error: 'Provide matching username, email, and a new password (8+ chars).' });
      }
      const user = db.prepare('SELECT * FROM users WHERE username = ? AND email = ?').get(username, email);
      if (!user) {
        return sendJson(res, 404, { error: 'No account matched both that username and email address.' });
      }
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), user.id);
      logActivity(db, `Password reset completed for @${user.username}`, 'System', 'info', null);
      return sendJson(res, 200, { success: true, message: 'Password updated. You can sign in now.' });
    }

    // Enforce session authentication for all app APIs (IoT /api/telemetry uses X-API-Key instead)
    const currentUser = getSessionUser(db, req);
    if (pathname !== '/api/telemetry' && !currentUser) {
      return sendJson(res, 401, { error: 'Authentication required' });
    }

    // Bootstrap full state
    if (method === 'GET' && pathname === '/api/bootstrap') {
      return sendJson(res, 200, { ...buildFarmSnapshot(db), currentUser });
    }

    // Ponds CRUD
    if (method === 'POST' && pathname === '/api/ponds') {
      const b = await parseBody(req);
      if (!b.name) return sendJson(res, 400, { error: 'Pond name is required' });
      const info = db.prepare(`
        INSERT INTO ponds (name, area_m2, depth_m, species, stocked_date, stocking_count, avg_weight_g, survival_rate, target_harvest_g, notes, active)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      `).run(
        String(b.name).trim(),
        Number(b.area_m2) || 1000,
        Number(b.depth_m) || 1.4,
        String(b.species || 'Litopenaeus vannamei'),
        b.stocked_date || new Date().toISOString().slice(0, 10),
        Number(b.stocking_count) || 25000,
        Number(b.avg_weight_g) || 1.0,
        Number(b.survival_rate) || 95,
        Number(b.target_harvest_g) || 22,
        String(b.notes || '')
      );
      const pondId = Number(info.lastInsertRowid);
      // Create default initial reading & aerator so new pond works immediately across 3D/Water/Machines
      db.prepare(`
        INSERT INTO water_readings (pond_id, recorded_at, temp_c, do_mg_l, ph, salinity_ppt, nh3_mg_l, tds_ppm, alkalinity_ppm, source)
        VALUES (?, ?, 28.0, 6.5, 7.6, 12.0, 0.01, 180, 125, 'Initial Setup')
      `).run(pondId, new Date().toISOString());
      db.prepare('INSERT INTO machines (pond_id, name, type, power_kw, status, auto_rule) VALUES (?, ?, ?, 1.5, 0, ?)')
        .run(pondId, `Aerator ${pondId}`, 'aerator', 'Auto-ON if DO < 5.0');
      db.prepare('INSERT INTO machines (pond_id, name, type, power_kw, status, auto_rule) VALUES (?, ?, ?, 2.2, 0, ?)')
        .run(pondId, `Water Pump ${pondId}`, 'pump', 'AI Exchange if NH3 > 0.05');
      db.prepare('INSERT INTO machines (pond_id, name, type, power_kw, status, auto_rule) VALUES (?, ?, ?, 0.4, 0, ?)')
        .run(pondId, `Auto-Feeder ${pondId}`, 'feeder', 'AI Guard pauses under stress');
      logActivity(db, `Added ${b.name} (${b.stocking_count || 25000} PL)`, 'Production', 'info', pondId);
      broadcast({ type: 'update', scope: 'ponds' });
      return sendJson(res, 201, { id: pondId, snapshot: buildFarmSnapshot(db) });
    }

    const pondMatch = pathname.match(/^\/api\/ponds\/(\d+)$/);
    if (pondMatch) {
      const id = Number(pondMatch[1]);
      if (method === 'PUT') {
        const b = await parseBody(req);
        const cur = db.prepare('SELECT * FROM ponds WHERE id = ?').get(id);
        if (!cur) return sendJson(res, 404, { error: 'Pond not found' });
        db.prepare(`
          UPDATE ponds
          SET name = ?, area_m2 = ?, depth_m = ?, species = ?, stocked_date = ?, stocking_count = ?,
              avg_weight_g = ?, survival_rate = ?, target_harvest_g = ?, notes = ?
          WHERE id = ?
        `).run(
          b.name ?? cur.name,
          Number(b.area_m2 ?? cur.area_m2),
          Number(b.depth_m ?? cur.depth_m),
          b.species ?? cur.species,
          b.stocked_date ?? cur.stocked_date,
          Number(b.stocking_count ?? cur.stocking_count),
          Number(b.avg_weight_g ?? cur.avg_weight_g),
          Number(b.survival_rate ?? cur.survival_rate),
          Number(b.target_harvest_g ?? cur.target_harvest_g),
          b.notes ?? cur.notes,
          id
        );
        logActivity(db, `Updated pond configuration for ${b.name ?? cur.name}`, 'System', 'info', id);
        broadcast({ type: 'update', scope: 'ponds' });
        return sendJson(res, 200, { snapshot: buildFarmSnapshot(db) });
      }
      if (method === 'DELETE') {
        db.prepare('DELETE FROM ponds WHERE id = ?').run(id);
        logActivity(db, `Removed pond #${id}`, 'System', 'warning', null);
        broadcast({ type: 'update', scope: 'ponds' });
        return sendJson(res, 200, { snapshot: buildFarmSnapshot(db) });
      }
    }

    // ---- Realistic 3D twin <-> dashboard shared telemetry ----
    if (method === 'POST' && pathname === '/api/twin/telemetry') {
      const b = await parseBody(req);
      const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
      let pond = db.prepare('SELECT * FROM ponds WHERE active = 1 ORDER BY id ASC LIMIT 1').get();
      let created = false;
      if (!pond) {
        const info = db.prepare(`
          INSERT INTO ponds (name, area_m2, depth_m, species, stocked_date, stocking_count, avg_weight_g, survival_rate, target_harvest_g, notes, active)
          VALUES ('Pond 01', 1000, 1.2, 'Litopenaeus vannamei', ?, 25000, 8.4, 95, 22, 'Created by the realistic 3D twin', 1)
        `).run(new Date().toISOString().slice(0, 10));
        const pid = Number(info.lastInsertRowid);
        db.prepare('INSERT INTO machines (pond_id, name, type, power_kw, status, auto_rule) VALUES (?, ?, ?, 1.5, 1, ?)').run(pid, 'Aerator 01', 'aerator', 'AI keeps DO in safe range');
        db.prepare('INSERT INTO machines (pond_id, name, type, power_kw, status, auto_rule) VALUES (?, ?, ?, 1.5, 1, ?)').run(pid, 'Aerator 02', 'aerator', 'AI keeps DO in safe range');
        db.prepare('INSERT INTO machines (pond_id, name, type, power_kw, status, auto_rule) VALUES (?, ?, ?, 2.2, 0, ?)').run(pid, 'Borewell Pump', 'pump', 'AI exchange if NH3 / NO2 high');
        db.prepare('INSERT INTO machines (pond_id, name, type, power_kw, status, auto_rule) VALUES (?, ?, ?, 0.4, 1, ?)').run(pid, 'Auto-Feeder 01', 'feeder', 'AI guard pauses under stress');
        logActivity(db, 'Pond 01 created from the realistic 3D twin', 'Production', 'info', pid);
        pond = db.prepare('SELECT * FROM ponds WHERE id = ?').get(pid);
        created = true;
      }
      const aer = db.prepare("SELECT * FROM machines WHERE pond_id = ? AND type = 'aerator' ORDER BY id ASC").all(pond.id);
      if (aer.length === 1) {
        db.prepare('INSERT INTO machines (pond_id, name, type, power_kw, status, auto_rule) VALUES (?, ?, ?, 1.5, ?, ?)').run(pond.id, 'Aerator 02', 'aerator', aer[0].status, 'AI keeps DO in safe range');
        created = true;
      }
      db.prepare(`
        INSERT INTO water_readings (pond_id, recorded_at, temp_c, do_mg_l, ph, salinity_ppt, nh3_mg_l, tds_ppm, alkalinity_ppm, source)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Realistic 3D Twin')
      `).run(pond.id, new Date().toISOString(), num(b.temp_c, 28.5), num(b.do_mg_l, 6.5), num(b.ph, 7.8), num(b.salinity_ppt, 15), num(b.nh3_mg_l, 0.02), num(b.tds_ppm, 11000), num(b.alkalinity_ppm, 148));
      db.prepare('DELETE FROM water_readings WHERE pond_id = ? AND id NOT IN (SELECT id FROM water_readings WHERE pond_id = ? ORDER BY recorded_at DESC, id DESC LIMIT 120)').run(pond.id, pond.id);
      if (engine && typeof engine.markTwinLive === 'function') engine.markTwinLive(pond.id);
      broadcast({ type: 'update', scope: created ? 'ponds' : 'water' });
      return sendJson(res, 200, { ok: true, pond_id: pond.id, created });
    }

    if (method === 'POST' && pathname === '/api/twin/ai-action') {
      const b = await parseBody(req);
      const pond = db.prepare('SELECT * FROM ponds WHERE active = 1 ORDER BY id ASC LIMIT 1').get();
      if (!pond || !engine || typeof engine.logAiAction !== 'function') return sendJson(res, 200, { ok: false });
      engine.logAiAction(pond.id, String(b.target || '').slice(0, 60), String(b.decision || 'AI action').slice(0, 120), String(b.reason || '').slice(0, 200));
      broadcast({ type: 'update', scope: 'ai' });
      return sendJson(res, 200, { ok: true });
    }

    // Water readings & IoT telemetry webhook
    if (method === 'POST' && (pathname === '/api/water-readings' || pathname === '/api/telemetry')) {
      const b = await parseBody(req);
      if (pathname === '/api/telemetry') {
        const settings = getSettings(db);
        const keyHeader = req.headers['x-api-key'] ?? b.api_key;
        if (keyHeader !== undefined && keyHeader !== settings.sensor_api_key) {
          return sendJson(res, 401, { error: 'Invalid sensor API key' });
        }
        if (!keyHeader && !currentUser) {
          return sendJson(res, 401, { error: 'Sensor API key required' });
        }
      }
      const items = Array.isArray(b.readings) ? b.readings : [b];
      const results = items.map((item) => insertReadingAndEvaluate(db, item));
      broadcast({ type: 'update', scope: 'water' });
      return sendJson(res, 201, { recorded: results.length, results, snapshot: buildFarmSnapshot(db) });
    }

    const readingMatch = pathname.match(/^\/api\/water-readings\/(\d+)$/);
    if (method === 'DELETE' && readingMatch) {
      db.prepare('DELETE FROM water_readings WHERE id = ?').run(Number(readingMatch[1]));
      broadcast({ type: 'update', scope: 'water' });
      return sendJson(res, 200, { snapshot: buildFarmSnapshot(db) });
    }

    // Machines
    if (method === 'POST' && pathname === '/api/machines') {
      const b = await parseBody(req);
      if (!b.pond_id || !b.name) return sendJson(res, 400, { error: 'pond_id and name required' });
      const info = db.prepare('INSERT INTO machines (pond_id, name, type, power_kw, status, auto_rule) VALUES (?, ?, ?, ?, 0, ?)')
        .run(Number(b.pond_id), String(b.name).trim(), String(b.type || 'aerator'), Number(b.power_kw) || 1.5, String(b.auto_rule || ''));
      logActivity(db, `Added equipment: ${b.name}`, 'System', 'info', Number(b.pond_id));
      broadcast({ type: 'update', scope: 'machines' });
      return sendJson(res, 201, { id: Number(info.lastInsertRowid), snapshot: buildFarmSnapshot(db) });
    }

    const machineToggleMatch = pathname.match(/^\/api\/machines\/(\d+)\/toggle$/);
    if (method === 'POST' && machineToggleMatch) {
      const id = Number(machineToggleMatch[1]);
      const m = db.prepare('SELECT m.*, p.name AS pond_name FROM machines m LEFT JOIN ponds p ON p.id = m.pond_id WHERE m.id = ?').get(id);
      if (!m) return sendJson(res, 404, { error: 'Machine not found' });
      const nextStatus = m.status ? 0 : 1;
      const startedAt = nextStatus ? new Date().toISOString() : null;
      db.prepare('UPDATE machines SET status = ?, last_started_at = ? WHERE id = ?').run(nextStatus, startedAt, id);
      logActivity(db, `${m.name} (${m.pond_name || ''}) turned ${nextStatus ? 'ON' : 'OFF'}`, 'System', 'info', m.pond_id);
      const settings = getSettings(db);
      if (settings.twin_sync_enabled === '1') {
        pushActuatorToFastApi(settings.twin_api_url, m.pond_name, m.type, nextStatus);
      }
      broadcast({ type: 'update', scope: 'machines' });
      return sendJson(res, 200, { status: nextStatus, snapshot: buildFarmSnapshot(db) });
    }

    const machineDelMatch = pathname.match(/^\/api\/machines\/(\d+)$/);
    if (method === 'DELETE' && machineDelMatch) {
      db.prepare('DELETE FROM machines WHERE id = ?').run(Number(machineDelMatch[1]));
      broadcast({ type: 'update', scope: 'machines' });
      return sendJson(res, 200, { snapshot: buildFarmSnapshot(db) });
    }

    // Machine schedules
    if (method === 'POST' && pathname === '/api/machine-schedules') {
      const b = await parseBody(req);
      if (!b.machine_id || !b.start_time || !b.end_time) {
        return sendJson(res, 400, { error: 'machine_id, start_time, and end_time are required' });
      }
      db.prepare('INSERT INTO machine_schedules (machine_id, label, start_time, end_time, enabled) VALUES (?, ?, ?, ?, 1)')
        .run(Number(b.machine_id), String(b.label || 'Daily Schedule'), String(b.start_time), String(b.end_time));
      logActivity(db, `Added machine schedule "${b.label || 'Daily Schedule'}" (${b.start_time}–${b.end_time})`, 'System', 'info', null);
      broadcast({ type: 'update', scope: 'machines' });
      return sendJson(res, 201, { snapshot: buildFarmSnapshot(db) });
    }

    const msMatch = pathname.match(/^\/api\/machine-schedules\/(\d+)$/);
    if (msMatch) {
      const id = Number(msMatch[1]);
      if (method === 'PUT') {
        const b = await parseBody(req);
        const cur = db.prepare('SELECT * FROM machine_schedules WHERE id = ?').get(id);
        if (!cur) return sendJson(res, 404, { error: 'Schedule not found' });
        const enabled = b.enabled !== undefined ? (b.enabled ? 1 : 0) : (cur.enabled ? 0 : 1);
        db.prepare('UPDATE machine_schedules SET enabled = ? WHERE id = ?').run(enabled, id);
        broadcast({ type: 'update', scope: 'machines' });
        return sendJson(res, 200, { snapshot: buildFarmSnapshot(db) });
      }
      if (method === 'DELETE') {
        db.prepare('DELETE FROM machine_schedules WHERE id = ?').run(id);
        broadcast({ type: 'update', scope: 'machines' });
        return sendJson(res, 200, { snapshot: buildFarmSnapshot(db) });
      }
    }

    // Feed logs & schedules & inventory
    if (method === 'POST' && pathname === '/api/feed/logs') {
      const b = await parseBody(req);
      const pondId = Number(b.pond_id);
      const amountKg = Number(b.amount_kg);
      if (!pondId || Number.isNaN(amountKg) || amountKg <= 0) {
        return sendJson(res, 400, { error: 'Valid pond_id and positive amount_kg required' });
      }
      const pond = db.prepare('SELECT * FROM ponds WHERE id = ?').get(pondId);
      if (!pond) return sendJson(res, 404, { error: 'Pond not found' });

      const feedName = String(b.feed_name || 'Grower Crumble #3');
      const trayLeftover = Math.max(0, Math.min(100, Number(b.tray_leftover_pct || 0)));
      db.prepare('INSERT INTO feed_logs (pond_id, feed_name, amount_kg, tray_leftover_pct, logged_at, notes) VALUES (?, ?, ?, ?, ?, ?)')
        .run(pondId, feedName, amountKg, trayLeftover, b.logged_at || new Date().toISOString(), String(b.notes || ''));

      // Deduct from matching inventory if available
      const inv = db.prepare('SELECT * FROM feed_inventory WHERE feed_name = ? LIMIT 1').get(feedName);
      if (inv) {
        db.prepare('UPDATE feed_inventory SET stock_kg = MAX(0, stock_kg - ?), updated_at = ? WHERE id = ?')
          .run(amountKg, new Date().toISOString(), inv.id);
      }

      logActivity(db, `Fed ${pond.name}: ${amountKg} kg (${feedName})`, 'Feeding', trayLeftover > 20 ? 'warning' : 'info', pondId);
      broadcast({ type: 'update', scope: 'feed' });
      return sendJson(res, 201, { snapshot: buildFarmSnapshot(db) });
    }

    const feedLogDel = pathname.match(/^\/api\/feed\/logs\/(\d+)$/);
    if (method === 'DELETE' && feedLogDel) {
      db.prepare('DELETE FROM feed_logs WHERE id = ?').run(Number(feedLogDel[1]));
      broadcast({ type: 'update', scope: 'feed' });
      return sendJson(res, 200, { snapshot: buildFarmSnapshot(db) });
    }

    if (method === 'POST' && pathname === '/api/feed/inventory') {
      const b = await parseBody(req);
      const stockKg = Number(b.stock_kg);
      const costPerKg = Number(b.cost_per_kg) || 95;
      if (!b.feed_name || Number.isNaN(stockKg) || stockKg <= 0) {
        return sendJson(res, 400, { error: 'feed_name and positive stock_kg required' });
      }
      const existing = db.prepare('SELECT * FROM feed_inventory WHERE feed_name = ?').get(b.feed_name);
      if (existing) {
        db.prepare('UPDATE feed_inventory SET stock_kg = stock_kg + ?, cost_per_kg = ?, updated_at = ? WHERE id = ?')
          .run(stockKg, costPerKg, new Date().toISOString(), existing.id);
      } else {
        db.prepare('INSERT INTO feed_inventory (feed_name, feed_type, protein_pct, stock_kg, cost_per_kg, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(String(b.feed_name), String(b.feed_type || 'Grower'), Number(b.protein_pct) || 35, stockKg, costPerKg, new Date().toISOString());
      }
      if (b.record_expense) {
        const totalCost = round(stockKg * costPerKg, 0);
        db.prepare("INSERT INTO financial_transactions (tx_date, type, category, description, amount, pond_id) VALUES (?, 'Expense', 'Feed', ?, ?, NULL)")
          .run(new Date().toISOString().slice(0, 10), `Feed purchase: ${b.feed_name} (${stockKg} kg)`, totalCost);
      }
      logActivity(db, `Restocked ${stockKg} kg of ${b.feed_name}`, 'Feeding', 'info', null);
      broadcast({ type: 'update', scope: 'feed' });
      return sendJson(res, 201, { snapshot: buildFarmSnapshot(db) });
    }

    if (method === 'POST' && pathname === '/api/feed/schedules') {
      const b = await parseBody(req);
      db.prepare('INSERT INTO feed_schedules (pond_id, feed_time, percentage_of_daily, feed_type, enabled) VALUES (?, ?, ?, ?, 1)')
        .run(Number(b.pond_id), String(b.feed_time || '12:00'), Number(b.percentage_of_daily) || 25, String(b.feed_type || 'Grower Crumble #3'));
      broadcast({ type: 'update', scope: 'feed' });
      return sendJson(res, 201, { snapshot: buildFarmSnapshot(db) });
    }

    const fsCompleteMatch = pathname.match(/^\/api\/feed\/schedules\/(\d+)\/complete$/);
    if (method === 'POST' && fsCompleteMatch) {
      const id = Number(fsCompleteMatch[1]);
      const sched = db.prepare('SELECT * FROM feed_schedules WHERE id = ?').get(id);
      if (!sched) return sendJson(res, 404, { error: 'Feed schedule not found' });
      const snap = buildFarmSnapshot(db);
      const pond = snap.ponds.find((p) => p.id === sched.pond_id);
      const dailyKg = pond ? pond.analysis.recommendedDailyFeedKg : 20;
      const amtKg = round((dailyKg * sched.percentage_of_daily) / 100, 1);

      db.prepare('INSERT INTO feed_logs (pond_id, feed_name, amount_kg, tray_leftover_pct, logged_at, notes) VALUES (?, ?, ?, 0, ?, ?)')
        .run(sched.pond_id, sched.feed_type, amtKg, new Date().toISOString(), `Completed ${sched.feed_time} scheduled feed`);
      db.prepare('UPDATE feed_schedules SET last_completed_date = ? WHERE id = ?')
        .run(new Date().toISOString().slice(0, 10), id);
      const inv = db.prepare('SELECT * FROM feed_inventory WHERE feed_name = ? LIMIT 1').get(sched.feed_type);
      if (inv) {
        db.prepare('UPDATE feed_inventory SET stock_kg = MAX(0, stock_kg - ?), updated_at = ? WHERE id = ?')
          .run(amtKg, new Date().toISOString(), inv.id);
      }
      logActivity(db, `Completed ${sched.feed_time} feed on ${pond ? pond.name : 'Pond'}: ${amtKg} kg`, 'Feeding', 'info', sched.pond_id);
      broadcast({ type: 'update', scope: 'feed' });
      return sendJson(res, 200, { snapshot: buildFarmSnapshot(db) });
    }

    const fsDelMatch = pathname.match(/^\/api\/feed\/schedules\/(\d+)$/);
    if (method === 'DELETE' && fsDelMatch) {
      db.prepare('DELETE FROM feed_schedules WHERE id = ?').run(Number(fsDelMatch[1]));
      broadcast({ type: 'update', scope: 'feed' });
      return sendJson(res, 200, { snapshot: buildFarmSnapshot(db) });
    }
    if (method === 'PUT' && fsDelMatch) {
      const id = Number(fsDelMatch[1]);
      const cur = db.prepare('SELECT * FROM feed_schedules WHERE id = ?').get(id);
      if (!cur) return sendJson(res, 404, { error: 'Schedule not found' });
      db.prepare('UPDATE feed_schedules SET enabled = ? WHERE id = ?').run(cur.enabled ? 0 : 1, id);
      broadcast({ type: 'update', scope: 'feed' });
      return sendJson(res, 200, { snapshot: buildFarmSnapshot(db) });
    }

    // Restock existing pond for a new crop cycle
    if (method === 'POST' && pathname === '/api/production/restock') {
      const b = await parseBody(req);
      const pondId = Number(b.pond_id);
      const pond = db.prepare('SELECT * FROM ponds WHERE id = ?').get(pondId);
      if (!pond) return sendJson(res, 404, { error: 'Pond not found' });
      const stockingCount = Number(b.stocking_count) || 40000;
      const stockedDate = b.stocked_date || new Date().toISOString().slice(0, 10);
      const avgWeightG = Number(b.avg_weight_g) || 0.05;
      db.prepare('UPDATE ponds SET stocked_date = ?, stocking_count = ?, avg_weight_g = ?, survival_rate = ?, species = ? WHERE id = ?')
        .run(stockedDate, stockingCount, avgWeightG, Number(b.survival_rate) || 98, b.species || pond.species, pondId);
      if (Number(b.seed_cost) > 0) {
        db.prepare("INSERT INTO financial_transactions (tx_date, type, category, description, amount, pond_id) VALUES (?, 'Expense', 'Seed / PL', ?, ?, ?)")
          .run(stockedDate, `${pond.name} Seed Stocking (${stockingCount.toLocaleString()} PL)`, Number(b.seed_cost), pondId);
      }
      logActivity(db, `Restocked ${pond.name} with ${stockingCount.toLocaleString()} PL`, 'Production', 'info', pondId);
      broadcast({ type: 'update', scope: 'production' });
      return sendJson(res, 200, { snapshot: buildFarmSnapshot(db) });
    }

    // Production samples & harvests
    if (method === 'POST' && pathname === '/api/production/samples') {
      const b = await parseBody(req);
      const pondId = Number(b.pond_id);
      const avgWeightG = Number(b.avg_weight_g);
      const survivalRate = Number(b.survival_rate);
      const pond = db.prepare('SELECT * FROM ponds WHERE id = ?').get(pondId);
      if (!pond) return sendJson(res, 404, { error: 'Pond not found' });
      if (Number.isNaN(avgWeightG) || Number.isNaN(survivalRate)) {
        return sendJson(res, 400, { error: 'avg_weight_g and survival_rate must be numbers' });
      }
      const stockedMs = Date.parse(pond.stocked_date) || Date.now();
      const autoWeek = Math.max(1, Math.ceil((Date.now() - stockedMs) / (7 * 86400000)));
      const weekNum = Number(b.week_num) || autoWeek;

      db.prepare('INSERT INTO growth_samples (pond_id, sample_date, week_num, avg_weight_g, survival_rate, sample_size, notes) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(pondId, b.sample_date || new Date().toISOString().slice(0, 10), weekNum, avgWeightG, survivalRate, Number(b.sample_size) || 100, String(b.notes || ''));
      db.prepare('UPDATE ponds SET avg_weight_g = ?, survival_rate = ? WHERE id = ?')
        .run(avgWeightG, survivalRate, pondId);

      logActivity(db, `Sample logged on ${pond.name}: ${avgWeightG}g avg, ${survivalRate}% survival`, 'Production', 'info', pondId);
      broadcast({ type: 'update', scope: 'production' });
      return sendJson(res, 201, { snapshot: buildFarmSnapshot(db) });
    }

    if (method === 'POST' && pathname === '/api/production/harvests') {
      const b = await parseBody(req);
      const pondId = Number(b.pond_id);
      const weightKg = Number(b.weight_kg);
      const pricePerKg = Number(b.price_per_kg) || 340;
      const pond = db.prepare('SELECT * FROM ponds WHERE id = ?').get(pondId);
      if (!pond) return sendJson(res, 404, { error: 'Pond not found' });
      if (Number.isNaN(weightKg) || weightKg <= 0) {
        return sendJson(res, 400, { error: 'Positive weight_kg is required' });
      }
      const totalRevenue = round(weightKg * pricePerKg, 0);
      const harvestDate = b.harvest_date || new Date().toISOString().slice(0, 10);
      const harvestType = String(b.harvest_type || 'Partial');

      db.prepare('INSERT INTO harvests (pond_id, harvest_date, weight_kg, price_per_kg, total_revenue, harvest_type, buyer, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(pondId, harvestDate, weightKg, pricePerKg, totalRevenue, harvestType, String(b.buyer || ''), String(b.notes || ''));

      // Adjust standing stocking count proportionally to harvested weight
      const perShrimpKg = Math.max(0.002, (pond.avg_weight_g || 15) / 1000);
      const harvestedShrimp = Math.round(weightKg / perShrimpKg);
      if (harvestType === 'Final') {
        db.prepare('UPDATE ponds SET stocking_count = 0, avg_weight_g = 0 WHERE id = ?').run(pondId);
      } else {
        const nextStocking = Math.max(0, pond.stocking_count - harvestedShrimp);
        db.prepare('UPDATE ponds SET stocking_count = ? WHERE id = ?').run(nextStocking, pondId);
      }

      // Sync to Financial Ledger automatically
      db.prepare("INSERT INTO financial_transactions (tx_date, type, category, description, amount, pond_id) VALUES (?, 'Revenue', 'Harvest Sale', ?, ?, ?)")
        .run(harvestDate, `${pond.name} ${harvestType} Harvest (${weightKg} kg @ ${pricePerKg}/kg)`, totalRevenue, pondId);

      logActivity(db, `Harvest recorded on ${pond.name}: ${weightKg} kg (${totalRevenue})`, 'Production', 'info', pondId);
      broadcast({ type: 'update', scope: 'production' });
      return sendJson(res, 201, { snapshot: buildFarmSnapshot(db) });
    }

    // Financials
    if (method === 'POST' && pathname === '/api/financials') {
      const b = await parseBody(req);
      const amount = Number(b.amount);
      if (!b.type || !b.category || !b.description || Number.isNaN(amount) || amount <= 0) {
        return sendJson(res, 400, { error: 'type, category, description, and positive amount required' });
      }
      db.prepare('INSERT INTO financial_transactions (tx_date, type, category, description, amount, pond_id) VALUES (?, ?, ?, ?, ?, ?)')
        .run(b.tx_date || new Date().toISOString().slice(0, 10), b.type, b.category, String(b.description), amount, b.pond_id ? Number(b.pond_id) : null);
      logActivity(db, `${b.type}: ${b.description} (${amount})`, 'Finance', 'info', b.pond_id ? Number(b.pond_id) : null);
      broadcast({ type: 'update', scope: 'financials' });
      return sendJson(res, 201, { snapshot: buildFarmSnapshot(db) });
    }

    const finDel = pathname.match(/^\/api\/financials\/(\d+)$/);
    if (method === 'DELETE' && finDel) {
      db.prepare('DELETE FROM financial_transactions WHERE id = ?').run(Number(finDel[1]));
      broadcast({ type: 'update', scope: 'financials' });
      return sendJson(res, 200, { snapshot: buildFarmSnapshot(db) });
    }

    // Notifications
    if (method === 'POST' && pathname === '/api/notifications/read') {
      const b = await parseBody(req);
      if (b.id) {
        db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(Number(b.id));
      } else {
        db.prepare('UPDATE notifications SET is_read = 1').run();
      }
      broadcast({ type: 'update', scope: 'notifications' });
      return sendJson(res, 200, { snapshot: buildFarmSnapshot(db) });
    }

    if (method === 'POST' && pathname === '/api/notifications/clear') {
      db.prepare('DELETE FROM notifications').run();
      broadcast({ type: 'update', scope: 'notifications' });
      return sendJson(res, 200, { snapshot: buildFarmSnapshot(db) });
    }

    // Reports
    if (method === 'GET' && pathname === '/api/reports/preview') {
      const type = urlObj.searchParams.get('type') || 'daily';
      return sendJson(res, 200, generateReportData(db, type));
    }

    if (method === 'GET' && pathname === '/api/reports/export') {
      const type = urlObj.searchParams.get('type') || 'daily';
      const format = urlObj.searchParams.get('format') || 'csv';
      const report = generateReportData(db, type);
      logActivity(db, `Exported ${report.title} (${format.toUpperCase()})`, 'Report', 'info', null);
      if (format === 'json') {
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="aquafarm-${type}-report.json"`,
        });
        return res.end(JSON.stringify(report, null, 2));
      }
      const csv = toCsv(report.headers, report.rows);
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="aquafarm-${type}-report.csv"`,
      });
      return res.end(csv);
    }

    // Settings, Backup, Reset
    if (method === 'PUT' && pathname === '/api/settings') {
      const b = await parseBody(req);
      const upsert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      for (const [k, v] of Object.entries(b)) {
        upsert.run(k, String(v));
      }
      logActivity(db, 'Updated farm & threshold settings', 'System', 'info', null);
      broadcast({ type: 'update', scope: 'settings' });
      return sendJson(res, 200, { snapshot: buildFarmSnapshot(db) });
    }

    if (method === 'GET' && pathname === '/api/backup') {
      const snapshot = buildFarmSnapshot(db);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="digital-aqua-farm-backup-${new Date().toISOString().slice(0, 10)}.json"`,
      });
      return res.end(JSON.stringify(snapshot, null, 2));
    }

    if (method === 'POST' && pathname === '/api/reset') {
      clearDatabase(db);
      logActivity(db, 'Cleared farm workspace operational records', 'System', 'warning', null);
      broadcast({ type: 'update', scope: 'all' });
      return sendJson(res, 200, { snapshot: buildFarmSnapshot(db) });
    }

    // Connected Digital Twin (Blender GLB + Python Physics ODE / What-If + FastAPI Sync)
    if (method === 'GET' && pathname === '/api/twin/status') {
      const status = await getTwinStatus(getSettings(db));
      return sendJson(res, 200, status);
    }

    if (method === 'POST' && pathname === '/api/twin/what-if') {
      const b = await parseBody(req);
      const snap = buildFarmSnapshot(db);
      const pond = snap.ponds.find((p) => p.id === Number(b.pond_id)) || snap.ponds[0];
      if (!pond) {
        return sendJson(res, 400, { error: 'Add at least one pond first to run What-If simulation.' });
      }
      const result = await runPythonWhatIf(pond, pond.latestReading, pond.machines, b);
      logActivity(db, `Ran 24h ODE What-If simulation on ${pond.name}`, 'System', 'info', pond.id);
      return sendJson(res, 200, { pondName: pond.name, ...result });
    }

    if (method === 'POST' && pathname === '/api/twin/forecast') {
      const snap = buildFarmSnapshot(db);
      const result = await runPythonForecast(snap.ponds);
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && pathname === '/api/twin/sync-fastapi') {
      const b = await parseBody(req);
      const settings = getSettings(db);
      const twinUrl = b.twin_api_url || settings.twin_api_url || 'http://127.0.0.1:8000';
      const count = await syncFastApiToSqlite(db, twinUrl, insertReadingAndEvaluate, logActivity);
      broadcast({ type: 'update', scope: 'all' });
      return sendJson(res, 200, { synced: count, snapshot: buildFarmSnapshot(db) });
    }

    // AI Autonomous Farm Maintenance Controller
    if (method === 'POST' && pathname === '/api/ai/autopilot') {
      const b = await parseBody(req);
      const curSettings = getSettings(db);
      const nextBool = b.enabled !== undefined
        ? (b.enabled === true || b.enabled === '1' || b.enabled === 1)
        : curSettings.ai_autopilot_enabled !== '1';
      const nextVal = nextBool ? '1' : '0';

      const upsert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      upsert.run('ai_autopilot_enabled', nextVal);
      if (nextBool) {
        upsert.run('auto_control_enabled', '1');
      }

      const nowIso = new Date().toISOString();
      db.prepare('INSERT INTO ai_actions (created_at, pond_id, action_type, target_name, decision, reason, status) VALUES (?, NULL, ?, ?, ?, ?, ?)')
        .run(nowIso, 'Autopilot', 'Farm AI Engine', nextBool ? 'AI Auto-Maintenance ON' : 'Manual Mode Restored', nextBool ? 'Autonomous monitoring of water, aerators, pumps & feeding active' : 'Paused automatic farm interventions', 'Executed');
      logActivity(db, `AI Farm Auto-Maintenance turned ${nextBool ? 'ON (Autonomous Care Active)' : 'OFF (Manual Mode)'}`, 'System', 'info', null);

      let sweepResult = { timestamp: nowIso, actions: [] };
      if (nextBool && engine && typeof engine.runAiSweep === 'function') {
        sweepResult = engine.runAiSweep({ forceRecord: true });
      }
      broadcast({ type: 'update', scope: 'ai' });
      return sendJson(res, 200, {
        enabled: nextBool,
        actions: sweepResult.actions,
        snapshot: buildFarmSnapshot(db),
      });
    }

    if (method === 'POST' && pathname === '/api/ai/sweep') {
      const sweepResult = engine && typeof engine.runAiSweep === 'function'
        ? engine.runAiSweep({ forceRecord: true })
        : { timestamp: new Date().toISOString(), actions: [] };
      broadcast({ type: 'update', scope: 'ai' });
      return sendJson(res, 200, {
        actions: sweepResult.actions,
        snapshot: buildFarmSnapshot(db),
      });
    }

    // Bidirectional 3D Farm <-> Dashboard physical actions
    if (method === 'POST' && pathname === '/api/farm/action') {
      const b = await parseBody(req);
      const pondId = Number(b.pond_id) || db.prepare('SELECT id FROM ponds WHERE active = 1 ORDER BY id ASC LIMIT 1').get()?.id;
      const pond = pondId ? db.prepare('SELECT * FROM ponds WHERE id = ? AND active = 1').get(pondId) : null;
      if (!pond) {
        return sendJson(res, 400, { error: 'Add at least one active pond first.' });
      }
      const action = String(b.action || '').trim();
      const latest = db.prepare('SELECT * FROM water_readings WHERE pond_id = ? ORDER BY recorded_at DESC, id DESC LIMIT 1').get(pond.id)
        || { temp_c: 28.5, do_mg_l: 6.4, ph: 7.7, salinity_ppt: 14.0, nh3_mg_l: 0.02, tds_ppm: 185, alkalinity_ppm: 125 };
      const nowIso = new Date().toISOString();

      if (action === 'provision_machines') {
        const existing = db.prepare('SELECT type FROM machines WHERE pond_id = ?').all(pond.id).map((m) => m.type);
        let added = 0;
        if (!existing.includes('aerator')) {
          db.prepare('INSERT INTO machines (pond_id, name, type, power_kw, status, auto_rule) VALUES (?, ?, ?, 1.5, 0, ?)').run(pond.id, `Aerator ${pond.id}`, 'aerator', 'Auto-ON if DO < 5.0');
          added++;
        }
        if (!existing.includes('pump')) {
          db.prepare('INSERT INTO machines (pond_id, name, type, power_kw, status, auto_rule) VALUES (?, ?, ?, 2.2, 0, ?)').run(pond.id, `Water Pump ${pond.id}`, 'pump', 'AI Exchange if NH3 > 0.05');
          added++;
        }
        if (!existing.includes('feeder')) {
          db.prepare('INSERT INTO machines (pond_id, name, type, power_kw, status, auto_rule) VALUES (?, ?, ?, 0.4, 0, ?)').run(pond.id, `Auto-Feeder ${pond.id}`, 'feeder', 'AI Guard pauses under stress');
          added++;
        }
        logActivity(db, `Synced farm equipment hardware for ${pond.name} (+${added} unit(s))`, 'System', 'info', pond.id);
      } else if (action === 'water_exchange') {
        const pump = db.prepare("SELECT * FROM machines WHERE pond_id = ? AND type = 'pump' LIMIT 1").get(pond.id);
        if (pump) {
          db.prepare('UPDATE machines SET status = 1, last_started_at = ? WHERE id = ?').run(nowIso, pump.id);
        }
        insertReadingAndEvaluate(db, {
          pond_id: pond.id,
          temp_c: round(latest.temp_c > 29.2 ? latest.temp_c - 0.8 : latest.temp_c, 1),
          do_mg_l: round(Math.min(7.8, latest.do_mg_l + 0.4), 2),
          ph: round(latest.ph + (7.75 - latest.ph) * 0.45, 2),
          salinity_ppt: latest.salinity_ppt,
          nh3_mg_l: round(Math.max(0.01, latest.nh3_mg_l * 0.55), 3),
          tds_ppm: latest.tds_ppm,
          alkalinity_ppm: latest.alkalinity_ppm,
          source: '3D Water Exchange',
        });
      } else if (action === 'feed_pulse') {
        const feeder = db.prepare("SELECT * FROM machines WHERE pond_id = ? AND type = 'feeder' LIMIT 1").get(pond.id);
        if (feeder) {
          db.prepare('UPDATE machines SET status = 1, last_started_at = ? WHERE id = ?').run(nowIso, feeder.id);
        }
        const kg = round(Math.max(0.5, Math.min(3.5, (pond.stocking_count * pond.avg_weight_g) / 1000000 * 1.5)), 1) || 1.2;
        db.prepare('INSERT INTO feed_logs (pond_id, feed_name, amount_kg, tray_leftover_pct, logged_at, notes) VALUES (?, ?, ?, 0, ?, ?)')
          .run(pond.id, 'Smart Feeder Ration', kg, nowIso, 'Triggered from Farm Control / 3D Twin');
        logActivity(db, `Dispensed ${kg} kg feed ration into ${pond.name}`, 'Feeding', 'info', pond.id);
      } else if (action === 'stress_test') {
        insertReadingAndEvaluate(db, {
          pond_id: pond.id,
          temp_c: 32.2,
          do_mg_l: 3.8,
          ph: 8.6,
          salinity_ppt: latest.salinity_ppt || 15,
          nh3_mg_l: 0.085,
          tds_ppm: latest.tds_ppm || 205,
          alkalinity_ppm: latest.alkalinity_ppm || 120,
          source: 'Stress Simulation',
        });
      } else if (action === 'restore_optimal') {
        insertReadingAndEvaluate(db, {
          pond_id: pond.id,
          temp_c: 29.0,
          do_mg_l: 6.4,
          ph: 7.8,
          salinity_ppt: 15.0,
          nh3_mg_l: 0.018,
          tds_ppm: 180,
          alkalinity_ppm: 130,
          source: 'Manual Calibration',
        });
      } else {
        return sendJson(res, 400, { error: 'Unknown farm action' });
      }

      if (getSettings(db).ai_autopilot_enabled === '1' && engine && typeof engine.runAiSweep === 'function') {
        engine.runAiSweep({ forceRecord: false });
      }
      broadcast({ type: 'update', scope: 'farm' });
      return sendJson(res, 200, { action, pondId: pond.id, snapshot: buildFarmSnapshot(db) });
    }

    return sendJson(res, 404, { error: 'API route not found' });
  } catch (err) {
    return sendJson(res, 400, { error: err.message || 'Request failed' });
  }
}

module.exports = { handleApiRequest, buildFarmSnapshot };

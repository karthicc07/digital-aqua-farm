const { getSettings, getNumericThresholds, runDbMaintenance } = require('./db');
const { evaluateWaterReading, round } = require('./analytics');
const { pushActuatorToFastApi } = require('./twin_bridge');

function createEngine(db, broadcast) {
  let timer = null;
  let lastTickMs = Date.now();
  let lastMaintenanceMs = Date.now();
  let ticking = false;
  let tickCount = 0;
  let lastTickDurationMs = 0;
  let lastTickError = null;
  const lastFeedPulseByPond = new Map();
  const remindedFeedByDay = new Map();
  const twinLive = new Map();
  const markTwinLive = (pondId) => twinLive.set(Number(pondId), Date.now());
  const isTwinLive = (pondId) => Date.now() - (twinLive.get(Number(pondId)) || 0) < 20000;
  const logAiAction = (pondId, target, decision, reason) => recordAiAction(pondId, 'Twin AI', target || 'Digital Twin', decision, reason, 'info');

  function recordAiAction(pondId, actionType, targetName, decision, reason, severity = 'info') {
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO ai_actions (created_at, pond_id, action_type, target_name, decision, reason, status)
      VALUES (?, ?, ?, ?, ?, ?, 'Executed')
    `).run(nowIso, pondId, actionType, targetName, decision, reason);

    // Keep ai_actions bounded
    db.prepare(`
      DELETE FROM ai_actions WHERE id NOT IN (SELECT id FROM ai_actions ORDER BY id DESC LIMIT 120)
    `).run();

    db.prepare('INSERT INTO activity_logs (logged_at, message, category, severity, pond_id) VALUES (?, ?, ?, ?, ?)')
      .run(nowIso, `AI Auto-Pilot: ${decision} (${targetName}) — ${reason}`, 'System', severity, pondId);

    return { created_at: nowIso, pond_id: pondId, action_type: actionType, target_name: targetName, decision, reason };
  }

  function maintainPond(pond, settings, thresholds, nowDate, forceRecord = false) {
    const actions = [];
    const aiAutopilot = settings.ai_autopilot_enabled === '1';
    const autoControl = settings.auto_control_enabled === '1';
    if (!aiAutopilot && !autoControl) return actions;

    const latest = db.prepare('SELECT * FROM water_readings WHERE pond_id = ? ORDER BY recorded_at DESC, id DESC LIMIT 1').get(pond.id);
    if (!latest) return actions;

    const machines = db.prepare('SELECT * FROM machines WHERE pond_id = ? ORDER BY id ASC').all(pond.id);
    const evalRes = evaluateWaterReading(latest, thresholds);
    const nowIso = nowDate.toISOString();
    const twinSync = settings.twin_sync_enabled === '1';

    const setMachine = (m, nextStatus, actionType, decision, reason, severity = 'info', notifyTitle = null) => {
      if (m.status === nextStatus) return;
      db.prepare('UPDATE machines SET status = ?, last_started_at = ? WHERE id = ?')
        .run(nextStatus, nextStatus ? nowIso : null, m.id);
      m.status = nextStatus;
      actions.push(recordAiAction(pond.id, actionType, m.name, decision, reason, severity));
      if (notifyTitle && settings.notify_critical === '1') {
        db.prepare('INSERT INTO notifications (created_at, title, message, severity, pond_id, is_read) VALUES (?, ?, ?, ?, ?, 0)')
          .run(nowIso, notifyTitle, `${decision}: ${reason}`, severity, pond.id);
      }
      if (twinSync) {
        pushActuatorToFastApi(settings.twin_api_url, pond.name, m.type, nextStatus);
      }
    };

    const aerators = machines.filter((m) => m.type === 'aerator');
    const pumps = machines.filter((m) => m.type === 'pump');
    const feeders = machines.filter((m) => m.type === 'feeder');

    // 1. Dissolved Oxygen & Heat Aeration Maintenance
    const needAeration = latest.do_mg_l < thresholds.do_min || (aiAutopilot && latest.temp_c > thresholds.temp_max);
    const safeToRestAerator = aiAutopilot
      && latest.do_mg_l >= Math.min(thresholds.do_max - 0.5, thresholds.do_min + 2.0)
      && latest.temp_c <= thresholds.temp_max - 0.5
      && latest.nh3_mg_l <= thresholds.nh3_max;

    if (needAeration) {
      const reason = latest.do_mg_l < thresholds.do_min
        ? `DO dropped to ${latest.do_mg_l} mg/L (< ${thresholds.do_min} min)`
        : `Temp elevated at ${latest.temp_c}°C (> ${thresholds.temp_max}°C)`;
      for (const aer of aerators) {
        if (aer.status === 0) {
          setMachine(aer, 1, 'Aeration', `Started ${aer.name}`, reason, 'warning', `${pond.name} AI Aeration ON`);
          if (!aiAutopilot) break; // Legacy single-aerator rule when full AI autopilot is OFF
        }
      }
    } else if (safeToRestAerator) {
      for (const aer of aerators) {
        if (aer.status === 1) {
          setMachine(aer, 0, 'Eco Energy', `Eco-Paused ${aer.name}`, `DO stabilized at ${latest.do_mg_l} mg/L`, 'info');
        }
      }
    }

    // Full AI Auto-Maintenance rules (Pump water exchange & Smart Feeder guard)
    if (aiAutopilot) {
      // 2. Ammonia / pH / Thermal Water Exchange via Pumps
      const needExchange = latest.nh3_mg_l > thresholds.nh3_max
        || latest.ph > thresholds.ph_max
        || latest.ph < thresholds.ph_min - 0.15
        || latest.temp_c > thresholds.temp_max + 0.3;

      const exchangeNormalized = latest.nh3_mg_l <= round(thresholds.nh3_max * 0.72, 3)
        && latest.ph >= thresholds.ph_min + 0.1
        && latest.ph <= thresholds.ph_max - 0.1
        && latest.temp_c <= thresholds.temp_max;

      if (needExchange) {
        const whyParts = [];
        if (latest.nh3_mg_l > thresholds.nh3_max) whyParts.push(`NH3 ${latest.nh3_mg_l} mg/L`);
        if (latest.ph > thresholds.ph_max || latest.ph < thresholds.ph_min - 0.15) whyParts.push(`pH ${latest.ph}`);
        if (latest.temp_c > thresholds.temp_max + 0.3) whyParts.push(`Temp ${latest.temp_c}°C`);
        for (const pmp of pumps) {
          if (pmp.status === 0) {
            setMachine(pmp, 1, 'Water Exchange', `Started ${pmp.name}`, `Correcting ${whyParts.join(', ')}`, 'warning', `${pond.name} AI Exchange ON`);
          }
        }
      } else if (exchangeNormalized) {
        for (const pmp of pumps) {
          if (pmp.status === 1) {
            setMachine(pmp, 0, 'Water Exchange', `Stopped ${pmp.name}`, `Water quality normalized (NH3 ${latest.nh3_mg_l} mg/L, pH ${latest.ph})`, 'info');
          }
        }
      }

      // 3. Smart Feeder Protection & Precision Rationing
      const stressActive = latest.do_mg_l < thresholds.do_min
        || latest.nh3_mg_l > round(thresholds.nh3_max * 1.2, 3)
        || evalRes.status === 'Critical';

      if (stressActive) {
        for (const fdr of feeders) {
          if (fdr.status === 1) {
            setMachine(fdr, 0, 'Feed Guard', `Paused ${fdr.name}`, `Protecting gut health & FCR under water stress`, 'warning');
          }
        }
      } else if (feeders.length > 0 && evalRes.score >= 85) {
        const nowMs = nowDate.getTime();
        const lastPulse = lastFeedPulseByPond.get(pond.id) || 0;
        if (nowMs - lastPulse >= 90000) {
          // Gentle micro-check cycle without emptying inventory aggressively
          lastFeedPulseByPond.set(pond.id, nowMs);
          if (feeders[0].status === 0) {
            setMachine(feeders[0], 1, 'Smart Feed', `Active Feed Cycle (${feeders[0].name})`, `Optimal water score (${evalRes.score}/100, DO ${latest.do_mg_l} mg/L)`, 'info');
          }
        } else if (nowMs - lastPulse >= 20000 && feeders[0].status === 1) {
          setMachine(feeders[0], 0, 'Smart Feed', `Completed Feed Cycle (${feeders[0].name})`, `Ration cycle finished cleanly`, 'info');
        }
      }

      if (forceRecord && actions.length === 0) {
        actions.push(
          recordAiAction(
            pond.id,
            'Health Scan',
            pond.name,
            `Verified ${pond.name} Optimal`,
            `Score ${evalRes.score}/100 • DO ${latest.do_mg_l} mg/L • pH ${latest.ph} • NH3 ${latest.nh3_mg_l} mg/L`,
            'info'
          )
        );
      }
    }

    return actions;
  }

  function simulatePondPhysics(pond, thresholds, nowDate) {
    const latest = db.prepare('SELECT * FROM water_readings WHERE pond_id = ? ORDER BY recorded_at DESC, id DESC LIMIT 1').get(pond.id);
    if (!latest) return null;

    const aeratorOn = db.prepare("SELECT COUNT(*) AS c FROM machines WHERE pond_id = ? AND type = 'aerator' AND status = 1").get(pond.id).c > 0;
    const pumpOn = db.prepare("SELECT COUNT(*) AS c FROM machines WHERE pond_id = ? AND type = 'pump' AND status = 1").get(pond.id).c > 0;
    const feederOn = db.prepare("SELECT COUNT(*) AS c FROM machines WHERE pond_id = ? AND type = 'feeder' AND status = 1").get(pond.id).c > 0;

    // Physics deltas tied directly to active equipment & stocking load
    const doDrift = (aeratorOn ? 0.24 : -0.11) + (feederOn ? -0.04 : 0);
    const nh3Drift = (pumpOn ? -0.008 : 0.0015) + (feederOn ? 0.002 : 0);
    const tempTarget = pumpOn ? 28.8 : 29.4;
    const tempPull = (tempTarget - latest.temp_c) * (pumpOn ? 0.18 : 0.04);
    const phPull = pumpOn ? (7.75 - latest.ph) * 0.22 : 0;

    const nextDo = round(Math.max(2.6, Math.min(8.8, latest.do_mg_l + doDrift + (Math.random() - 0.5) * 0.04)), 2);
    const nextTemp = round(Math.max(23.0, Math.min(34.5, latest.temp_c + tempPull + (Math.random() - 0.5) * 0.06)), 1);
    const nextPh = round(Math.max(6.2, Math.min(8.9, latest.ph + phPull + (Math.random() - 0.5) * 0.025)), 2);
    const nextNh3 = round(Math.max(0.006, Math.min(0.22, latest.nh3_mg_l + nh3Drift + (Math.random() - 0.5) * 0.0015)), 3);

    const sourceLabel = db.prepare("SELECT value FROM settings WHERE key = 'ai_autopilot_enabled'").get()?.value === '1'
      ? 'AI Digital Twin'
      : 'Live Telemetry';

    db.prepare(`
      INSERT INTO water_readings (pond_id, recorded_at, temp_c, do_mg_l, ph, salinity_ppt, nh3_mg_l, tds_ppm, alkalinity_ppm, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      pond.id,
      nowDate.toISOString(),
      nextTemp,
      nextDo,
      nextPh,
      latest.salinity_ppt,
      nextNh3,
      latest.tds_ppm,
      latest.alkalinity_ppm,
      sourceLabel
    );

    db.prepare(`
      DELETE FROM water_readings
      WHERE pond_id = ? AND id NOT IN (
        SELECT id FROM water_readings WHERE pond_id = ? ORDER BY recorded_at DESC, id DESC LIMIT 120
      )
    `).run(pond.id, pond.id);

    return { pond_id: pond.id, nextDo, nextTemp, nextPh, nextNh3 };
  }

  function runAiSweep({ forceRecord = false } = {}) {
    const settings = getSettings(db);
    const thresholds = getNumericThresholds(settings);
    const nowDate = new Date();
    const ponds = db.prepare('SELECT * FROM ponds WHERE active = 1 ORDER BY id ASC').all();
    const allActions = [];

    for (const pond of ponds) {
      if (isTwinLive(pond.id)) {
        if (forceRecord) {
          const lt = db.prepare('SELECT * FROM water_readings WHERE pond_id = ? ORDER BY recorded_at DESC, id DESC LIMIT 1').get(pond.id);
          if (lt) {
            const ev = evaluateWaterReading(lt, thresholds);
            allActions.push(recordAiAction(pond.id, 'Health Scan', pond.name, `3D twin scan: ${ev.status}`, `Score ${ev.score}/100 • DO ${lt.do_mg_l} mg/L • pH ${lt.ph} • NH3 ${lt.nh3_mg_l} mg/L`, 'info'));
          }
        }
        continue;
      }
      const act = maintainPond(pond, settings, thresholds, nowDate, forceRecord);
      allActions.push(...act);
    }

    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run('ai_last_sweep_at', nowDate.toISOString());

    return { timestamp: nowDate.toISOString(), actions: allActions };
  }

  function tick() {
    if (ticking) return;
    ticking = true;
    const tickStartMs = Date.now();
    const now = tickStartMs;
    const elapsedSec = Math.max(1, Math.round((now - lastTickMs) / 1000));
    lastTickMs = now;

    const nowDate = new Date();
    const hhmm = `${String(nowDate.getHours()).padStart(2, '0')}:${String(nowDate.getMinutes()).padStart(2, '0')}`;
    const todayStr = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-${String(nowDate.getDate()).padStart(2, '0')}`;

    let changed = false;
    let runningCount = 0;

    try {
      db.exec('BEGIN IMMEDIATE;');
      try {
        const settings = getSettings(db);
        const thresholds = getNumericThresholds(settings);
        const aiAutopilot = settings.ai_autopilot_enabled === '1';
        const simEnabled = settings.telemetry_sim_enabled === '1';

        // 1. Accumulate runtime & kWh for active machines
        const running = db.prepare('SELECT id, power_kw, energy_kwh FROM machines WHERE status = 1').all();
        runningCount = running.length;
        const updRuntime = db.prepare('UPDATE machines SET runtime_seconds = runtime_seconds + ?, energy_kwh = ? WHERE id = ?');
        for (const m of running) {
          const addKwh = round((m.power_kw * elapsedSec) / 3600, 4);
          updRuntime.run(elapsedSec, round((m.energy_kwh || 0) + addKwh, 4), m.id);
        }

        // 2. Evaluate enabled machine schedules
        const schedules = db.prepare(`
          SELECT ms.*, m.name AS machine_name, m.status AS machine_status, m.pond_id
          FROM machine_schedules ms
          JOIN machines m ON m.id = ms.machine_id
          WHERE ms.enabled = 1
        `).all();

        for (const s of schedules) {
          const inWindow = isTimeInWindow(hhmm, s.start_time, s.end_time);
          if (inWindow && s.machine_status === 0 && s.last_triggered_date !== todayStr) {
            db.prepare('UPDATE machines SET status = 1, last_started_at = ? WHERE id = ?').run(nowDate.toISOString(), s.machine_id);
            db.prepare('UPDATE machine_schedules SET last_triggered_date = ? WHERE id = ?').run(todayStr, s.id);
            db.prepare('INSERT INTO activity_logs (logged_at, message, category, severity, pond_id) VALUES (?, ?, ?, ?, ?)')
              .run(nowDate.toISOString(), `Schedule "${s.label}" started ${s.machine_name}`, 'System', 'info', s.pond_id);
            changed = true;
          } else if (!inWindow && s.machine_status === 1 && s.last_triggered_date === todayStr) {
            db.prepare('UPDATE machines SET status = 0, last_started_at = NULL WHERE id = ?').run(s.machine_id);
            db.prepare('UPDATE machine_schedules SET last_triggered_date = ? WHERE id = ?').run('', s.id);
            db.prepare('INSERT INTO activity_logs (logged_at, message, category, severity, pond_id) VALUES (?, ?, ?, ?, ?)')
              .run(nowDate.toISOString(), `Schedule "${s.label}" stopped ${s.machine_name}`, 'System', 'info', s.pond_id);
            changed = true;
          }
        }

        // 3. Evaluate scheduled feeding reminders
        if (settings.notify_schedule === '1') {
          const dueFeeds = db.prepare(`
            SELECT fs.*, p.name AS pond_name
            FROM feed_schedules fs
            JOIN ponds p ON p.id = fs.pond_id
            WHERE fs.enabled = 1 AND p.active = 1 AND fs.feed_time = ? AND fs.last_completed_date != ?
          `).all(hhmm, todayStr);
          for (const fsRow of dueFeeds) {
            const cacheKey = `${fsRow.id}:${todayStr}`;
            if (!remindedFeedByDay.has(cacheKey)) {
              remindedFeedByDay.set(cacheKey, true);
              db.prepare('INSERT INTO notifications (created_at, title, message, severity, pond_id, is_read) VALUES (?, ?, ?, ?, ?, 0)')
                .run(
                  nowDate.toISOString(),
                  `${fsRow.pond_name} Feed Due (${fsRow.feed_time})`,
                  `Scheduled ${fsRow.feed_type} (${fsRow.percentage_of_daily}% daily ration) is ready.`,
                  'info',
                  fsRow.pond_id
                );
              changed = true;
            }
          }
          if (remindedFeedByDay.size > 500) {
            for (const k of remindedFeedByDay.keys()) {
              if (!k.endsWith(`:${todayStr}`)) remindedFeedByDay.delete(k);
            }
          }
        }

        // 4. Closed-loop physics telemetry + AI Autonomous Maintenance
        if (simEnabled || aiAutopilot) {
          const ponds = db.prepare('SELECT * FROM ponds WHERE active = 1').all();
          for (const pond of ponds) {
            if (isTwinLive(pond.id)) continue; // the realistic 3D twin is the live source & controller
            simulatePondPhysics(pond, thresholds, nowDate);
            const actions = maintainPond(pond, settings, thresholds, nowDate, false);
            if (actions.length > 0) changed = true;
          }
          if (ponds.length > 0) {
            db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
              .run('ai_last_sweep_at', nowDate.toISOString());
            changed = true;
          }
        }

        // 5. Periodic DB maintenance every 10 minutes (session purge, log bounding, WAL checkpoint)
        if (now - lastMaintenanceMs >= 600000) {
          lastMaintenanceMs = now;
          runDbMaintenance(db);
        }

        db.exec('COMMIT;');
      } catch (innerErr) {
        try { db.exec('ROLLBACK;'); } catch {}
        throw innerErr;
      }

      lastTickError = null;
      tickCount += 1;
      lastTickDurationMs = Date.now() - tickStartMs;

      if (changed || runningCount > 0) {
        broadcast({ type: 'tick', timestamp: nowDate.toISOString(), changed });
      }
    } catch (err) {
      lastTickError = err.message;
    } finally {
      ticking = false;
    }
  }

  function start() {
    if (timer) return;
    lastTickMs = Date.now();
    lastMaintenanceMs = Date.now();
    timer = setInterval(tick, 5000);
    if (typeof timer.unref === 'function') timer.unref();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function getStats() {
    return {
      running: Boolean(timer),
      tickCount,
      lastTickDurationMs,
      lastTickError,
      liveTwins: twinLive.size,
    };
  }

  return { start, stop, tick, runAiSweep, markTwinLive, isTwinLive, logAiAction, getStats };
}

function isTimeInWindow(nowHHMM, startHHMM, endHHMM) {
  if (!startHHMM || !endHHMM) return false;
  if (startHHMM <= endHHMM) {
    return nowHHMM >= startHHMM && nowHHMM < endHHMM;
  }
  // Overnight schedule e.g. 22:00 -> 06:30
  return nowHHMM >= startHHMM || nowHHMM < endHHMM;
}

module.exports = { createEngine };

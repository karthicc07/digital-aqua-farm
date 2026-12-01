const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, '..', 'data');
const DB_PATH = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(DATA_DIR, 'aquafarm.db');

const DEFAULT_SETTINGS = {
  farm_name: 'Digital Aqua Farm',
  owner_name: 'Farm Owner',
  owner_role: 'Farm Owner',
  farm_size: 'Not set',
  species: 'Litopenaeus vannamei',
  location: 'Not set',
  currency_symbol: '₹',
  weather_temp_c: '--',
  weather_desc: 'Set in Settings',
  market_price_per_kg: '340',
  electricity_rate_kwh: '7.5',
  auto_control_enabled: '1',
  ai_autopilot_enabled: '0',
  ai_last_sweep_at: '',
  telemetry_sim_enabled: '0',
  ph_min: '6.5',
  ph_max: '8.5',
  do_min: '5.0',
  do_max: '9.5',
  temp_min: '25.0',
  temp_max: '31.5',
  salinity_min: '8.0',
  salinity_max: '20.0',
  nh3_max: '0.05',
  notify_critical: '1',
  notify_schedule: '1',
  sensor_api_key: 'aqua-local-key',
  twin_api_url: 'http://127.0.0.1:8000',
  twin_sync_enabled: '1',
};

function initDatabase(customPath) {
  const dbPath = customPath || DB_PATH;
  const isMemory = dbPath === ':memory:';
  if (!isMemory) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (!isMemory) {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA temp_store = MEMORY;
      PRAGMA cache_size = -16000;
    `);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ponds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      area_m2 REAL NOT NULL DEFAULT 1000,
      depth_m REAL NOT NULL DEFAULT 1.4,
      species TEXT NOT NULL DEFAULT 'Litopenaeus vannamei',
      stocked_date TEXT NOT NULL,
      stocking_count INTEGER NOT NULL DEFAULT 0,
      avg_weight_g REAL NOT NULL DEFAULT 0,
      survival_rate REAL NOT NULL DEFAULT 92,
      target_harvest_g REAL NOT NULL DEFAULT 22,
      notes TEXT DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS water_readings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pond_id INTEGER NOT NULL,
      recorded_at TEXT NOT NULL,
      temp_c REAL NOT NULL,
      do_mg_l REAL NOT NULL,
      ph REAL NOT NULL,
      salinity_ppt REAL NOT NULL,
      nh3_mg_l REAL NOT NULL DEFAULT 0.02,
      tds_ppm REAL NOT NULL DEFAULT 185,
      alkalinity_ppm REAL NOT NULL DEFAULT 125,
      source TEXT NOT NULL DEFAULT 'Manual',
      FOREIGN KEY (pond_id) REFERENCES ponds(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS machines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pond_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      power_kw REAL NOT NULL DEFAULT 1.5,
      status INTEGER NOT NULL DEFAULT 0,
      auto_rule TEXT DEFAULT '',
      runtime_seconds INTEGER NOT NULL DEFAULT 0,
      energy_kwh REAL NOT NULL DEFAULT 0,
      last_started_at TEXT,
      FOREIGN KEY (pond_id) REFERENCES ponds(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS machine_schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      machine_id INTEGER NOT NULL,
      label TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_triggered_date TEXT DEFAULT '',
      FOREIGN KEY (machine_id) REFERENCES machines(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS feed_inventory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      feed_name TEXT NOT NULL,
      feed_type TEXT NOT NULL,
      protein_pct REAL NOT NULL DEFAULT 35,
      stock_kg REAL NOT NULL DEFAULT 0,
      cost_per_kg REAL NOT NULL DEFAULT 95,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS feed_schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pond_id INTEGER NOT NULL,
      feed_time TEXT NOT NULL,
      percentage_of_daily REAL NOT NULL DEFAULT 25,
      feed_type TEXT NOT NULL DEFAULT 'Grower 35%',
      enabled INTEGER NOT NULL DEFAULT 1,
      last_completed_date TEXT DEFAULT '',
      FOREIGN KEY (pond_id) REFERENCES ponds(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS feed_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pond_id INTEGER NOT NULL,
      feed_name TEXT NOT NULL,
      amount_kg REAL NOT NULL,
      tray_leftover_pct REAL NOT NULL DEFAULT 0,
      logged_at TEXT NOT NULL,
      notes TEXT DEFAULT '',
      FOREIGN KEY (pond_id) REFERENCES ponds(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS growth_samples (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pond_id INTEGER NOT NULL,
      sample_date TEXT NOT NULL,
      week_num INTEGER NOT NULL,
      avg_weight_g REAL NOT NULL,
      survival_rate REAL NOT NULL,
      sample_size INTEGER NOT NULL DEFAULT 100,
      notes TEXT DEFAULT '',
      FOREIGN KEY (pond_id) REFERENCES ponds(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS harvests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pond_id INTEGER NOT NULL,
      harvest_date TEXT NOT NULL,
      weight_kg REAL NOT NULL,
      price_per_kg REAL NOT NULL,
      total_revenue REAL NOT NULL,
      harvest_type TEXT NOT NULL DEFAULT 'Partial',
      buyer TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      FOREIGN KEY (pond_id) REFERENCES ponds(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS financial_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tx_date TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('Revenue', 'Expense')),
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      amount REAL NOT NULL,
      pond_id INTEGER
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      logged_at TEXT NOT NULL,
      message TEXT NOT NULL,
      category TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      pond_id INTEGER
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      pond_id INTEGER,
      is_read INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Farm Owner',
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_login TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      remember_me INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ai_actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      pond_id INTEGER,
      action_type TEXT NOT NULL,
      target_name TEXT NOT NULL,
      decision TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Executed'
    );

    CREATE INDEX IF NOT EXISTS idx_water_readings_pond_time
      ON water_readings(pond_id, recorded_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_machines_pond_type
      ON machines(pond_id, type);
    CREATE INDEX IF NOT EXISTS idx_feed_logs_pond_time
      ON feed_logs(pond_id, logged_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_feed_logs_time
      ON feed_logs(logged_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires
      ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_ai_actions_pond_id
      ON ai_actions(pond_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_activity_logs_time
      ON activity_logs(logged_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_read_time
      ON notifications(is_read, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_transactions_date
      ON financial_transactions(tx_date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_harvests_pond_date
      ON harvests(pond_id, harvest_date DESC);
  `);

  db._isMemory = isMemory;
  ensureDefaultSettings(db);
  return db;
}

function ensureDefaultSettings(db) {
  const ins = db.prepare('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    ins.run(k, String(v));
  }
}

function getSettings(db) {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const out = { ...DEFAULT_SETTINGS };
  for (const r of rows) out[r.key] = r.value;
  return out;
}

function getNumericThresholds(settings) {
  return {
    ph_min: Number(settings.ph_min) || 6.5,
    ph_max: Number(settings.ph_max) || 8.5,
    do_min: Number(settings.do_min) || 5.0,
    do_max: Number(settings.do_max) || 9.5,
    temp_min: Number(settings.temp_min) || 25.0,
    temp_max: Number(settings.temp_max) || 31.5,
    salinity_min: Number(settings.salinity_min) || 8.0,
    salinity_max: Number(settings.salinity_max) || 20.0,
    nh3_max: Number(settings.nh3_max) || 0.05,
  };
}

function clearDatabase(db) {
  db.exec(`
    DELETE FROM ai_actions;
    DELETE FROM notifications;
    DELETE FROM activity_logs;
    DELETE FROM financial_transactions;
    DELETE FROM harvests;
    DELETE FROM growth_samples;
    DELETE FROM feed_logs;
    DELETE FROM feed_schedules;
    DELETE FROM feed_inventory;
    DELETE FROM machine_schedules;
    DELETE FROM machines;
    DELETE FROM water_readings;
    DELETE FROM ponds;
  `);
}

function runDbMaintenance(db) {
  const nowIso = new Date().toISOString();
  const expired = db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso);
  db.prepare(`
    DELETE FROM activity_logs
    WHERE id NOT IN (SELECT id FROM activity_logs ORDER BY logged_at DESC, id DESC LIMIT 1000)
  `).run();
  db.prepare(`
    DELETE FROM notifications
    WHERE id NOT IN (SELECT id FROM notifications ORDER BY created_at DESC, id DESC LIMIT 250)
  `).run();
  if (!db._isMemory) {
    try {
      db.exec('PRAGMA wal_checkpoint(PASSIVE);');
    } catch {}
  }
  return { expiredSessionsRemoved: Number(expired?.changes || 0) };
}

function checkpointDb(db) {
  if (!db || db._isMemory) return;
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {}
}

module.exports = {
  DATA_DIR,
  DB_PATH,
  DEFAULT_SETTINGS,
  initDatabase,
  getSettings,
  getNumericThresholds,
  clearDatabase,
  runDbMaintenance,
  checkpointDb,
};

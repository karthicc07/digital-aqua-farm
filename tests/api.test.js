const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createServerApp } = require('../server');
const { computeUnionizedAmmonia, evaluateWaterReading } = require('../src/analytics');
const { runDbMaintenance } = require('../src/db');

async function startTestServer() {
  const app = createServerApp({ dbPath: ':memory:' });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    app,
    baseUrl,
    close: () => new Promise((resolve) => app.server.close(resolve)),
  };
}

function extractCookie(res) {
  const setCookie = res.headers.get('set-cookie') || '';
  return setCookie.split(';')[0];
}

test('aquaculture analytics calculations', () => {
  const nh3 = computeUnionizedAmmonia(1.0, 8.2, 30);
  assert.ok(nh3 > 0.05 && nh3 < 0.25, `Expected unionized NH3 fraction around 0.11, got ${nh3}`);

  const evalBad = evaluateWaterReading(
    { temp_c: 28.5, do_mg_l: 3.4, ph: 7.6, salinity_ppt: 12.0, nh3_mg_l: 0.02 },
    { ph_min: 6.5, ph_max: 8.5, do_min: 5.0, do_max: 9.5, temp_min: 25, temp_max: 31.5, salinity_min: 8, salinity_max: 20, nh3_max: 0.05 }
  );
  assert.equal(evalBad.status, 'Critical');
  assert.ok(evalBad.issues.some((i) => i.param === 'do_mg_l'));
});

test('clean zero-demo initialization & full auth lifecycle', async () => {
  const srv = await startTestServer();
  try {
    // Initially no users exist
    let res = await fetch(`${srv.baseUrl}/api/auth/status`);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).hasUsers, false);

    // Unauthenticated root redirects to /auth/login.html
    res = await fetch(`${srv.baseUrl}/`, { redirect: 'manual' });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/auth/login.html');

    // Unauthenticated API returns 401
    res = await fetch(`${srv.baseUrl}/api/bootstrap`);
    assert.equal(res.status, 401);

    // Signup creates real owner user
    res = await fetch(`${srv.baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: 'Suresh Rao',
        username: 'suresh_aqua',
        email: 'suresh@example.com',
        role: 'Farm Owner',
        password: 'Password123',
        confirm_password: 'Password123',
      }),
    });
    assert.equal(res.status, 201);
    const cookie = extractCookie(res);
    assert.ok(cookie.startsWith('aquafarm_session='));

    res = await fetch(`${srv.baseUrl}/api/auth/status`);
    assert.equal((await res.json()).hasUsers, true);

    // Bootstrap starts completely clean with 0 ponds, 0 revenue, 0 feed
    res = await fetch(`${srv.baseUrl}/api/bootstrap`, { headers: { Cookie: cookie } });
    assert.equal(res.status, 200);
    const cleanSnap = await res.json();
    assert.equal(cleanSnap.ponds.length, 0);
    assert.equal(cleanSnap.summary.totalProductionKg, 0);
    assert.equal(cleanSnap.summary.totalRevenue, 0);
    assert.equal(cleanSnap.summary.feed7dKg, 0);
    assert.equal(cleanSnap.currentUser.full_name, 'Suresh Rao');

    // Logout & password reset & re-login
    res = await fetch(`${srv.baseUrl}/api/auth/logout`, { method: 'POST', headers: { Cookie: cookie } });
    assert.equal(res.status, 200);
    res = await fetch(`${srv.baseUrl}/api/auth/me`, { headers: { Cookie: cookie } });
    assert.equal(res.status, 401);

    res = await fetch(`${srv.baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'suresh_aqua', email: 'suresh@example.com', new_password: 'NewPassword99' }),
    });
    assert.equal(res.status, 200);

    res = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'suresh@example.com', password: 'NewPassword99', remember: true }),
    });
    assert.equal(res.status, 200);
  } finally {
    await srv.close();
  }
});

test('real user-entered operational data end-to-end persistence', async () => {
  const srv = await startTestServer();
  try {
    // Register owner account
    let res = await fetch(`${srv.baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: 'Owner Test',
        username: 'owner1',
        email: 'owner1@example.com',
        role: 'Farm Owner',
        password: 'StrongPass123',
        confirm_password: 'StrongPass123',
      }),
    });
    assert.equal(res.status, 201);
    const cookie = extractCookie(res);
    const authHeaders = { 'Content-Type': 'application/json', Cookie: cookie };

    // Add real Pond A
    res = await fetch(`${srv.baseUrl}/api/ponds`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Pond A', area_m2: 1200, stocking_count: 30000, avg_weight_g: 5.0, survival_rate: 94 }),
    });
    assert.equal(res.status, 201);
    const createdPond = await res.json();
    assert.equal(createdPond.snapshot.ponds.length, 1);

    // Push telemetry with low DO -> auto-control activates aerator
    res = await fetch(`${srv.baseUrl}/api/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': createdPond.snapshot.settings.sensor_api_key },
      body: JSON.stringify({
        pond_id: createdPond.id,
        temp_c: 29.0,
        do_mg_l: 4.1,
        ph: 7.7,
        salinity_ppt: 12.5,
        nh3_mg_l: 0.02,
        source: 'Test-ESP32',
      }),
    });
    assert.equal(res.status, 201);
    const tel = await res.json();
    const pA = tel.snapshot.ponds.find((p) => p.id === createdPond.id);
    assert.equal(pA.latestReading.do_mg_l, 4.1);
    assert.equal(pA.machines[0].status, 1);

    // Reject invalid API key AND reject missing API key when unauthenticated
    res = await fetch(`${srv.baseUrl}/api/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': 'wrong-key' },
      body: JSON.stringify({ pond_id: createdPond.id, temp_c: 28, do_mg_l: 6, ph: 7.5, salinity_ppt: 12 }),
    });
    assert.equal(res.status, 401);

    res = await fetch(`${srv.baseUrl}/api/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pond_id: createdPond.id, temp_c: 28, do_mg_l: 6, ph: 7.5, salinity_ppt: 12 }),
    });
    assert.equal(res.status, 401);

    // Add feed inventory & log feeding
    res = await fetch(`${srv.baseUrl}/api/feed/inventory`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ feed_name: 'Grower Feed', feed_type: 'Grower', stock_kg: 100, cost_per_kg: 90, record_expense: true }),
    });
    assert.equal(res.status, 201);

    res = await fetch(`${srv.baseUrl}/api/feed/logs`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ pond_id: createdPond.id, feed_name: 'Grower Feed', amount_kg: 12.5, tray_leftover_pct: 0 }),
    });
    assert.equal(res.status, 201);
    const afterFeed = (await res.json()).snapshot;
    assert.equal(afterFeed.feedInventory[0].stock_kg, 87.5);
    assert.equal(afterFeed.summary.totalExpenses, 9000);

    // Sample & Harvest -> updates revenue
    res = await fetch(`${srv.baseUrl}/api/production/samples`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ pond_id: createdPond.id, avg_weight_g: 10.5, survival_rate: 92 }),
    });
    assert.equal(res.status, 201);

    res = await fetch(`${srv.baseUrl}/api/production/harvests`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ pond_id: createdPond.id, weight_kg: 100, price_per_kg: 350, harvest_type: 'Partial' }),
    });
    assert.equal(res.status, 201);
    const afterHarvest = (await res.json()).snapshot;
    assert.equal(afterHarvest.summary.totalRevenue, 35000);

    // Connected Digital Twin bridge (digital-aqua-farm GLB assets, renders, Python Forecast & What-If ODE)
    res = await fetch(`${srv.baseUrl}/api/twin/status`, { headers: { Cookie: cookie } });
    assert.equal(res.status, 200);
    const twinStatus = await res.json();
    assert.equal(twinStatus.connected, true);
    assert.equal(twinStatus.glbAvailable, true);
    assert.equal(twinStatus.pythonEngineAvailable, true);
    assert.ok(twinStatus.renders.includes('render_01_aerial.png'));

    res = await fetch(`${srv.baseUrl}/twin-assets/Digital_Aqua_Farm_Professional.glb`, { headers: { Cookie: cookie } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'model/gltf-binary');

    res = await fetch(`${srv.baseUrl}/api/twin/forecast`, { method: 'POST', headers: authHeaders, body: '{}' });
    assert.equal(res.status, 200);
    const fc = await res.json();
    assert.equal(fc.forecasts.length, 1);
    assert.ok(typeof fc.forecasts[0].insights.predicted_do_in_6h === 'number');

    res = await fetch(`${srv.baseUrl}/api/twin/what-if`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ pond_id: createdPond.id, stop_aeration_hours: 6 }),
    });
    assert.equal(res.status, 200);
    const wi = await res.json();
    assert.ok(typeof wi.scenario.projected_min_do === 'number');
    assert.ok(typeof wi.scenario.is_safe === 'boolean');

    // Export CSV & Reset
    res = await fetch(`${srv.baseUrl}/api/reports/export?type=water&format=csv`, { headers: { Cookie: cookie } });
    assert.equal(res.status, 200);
    assert.ok((await res.text()).includes('Test-ESP32'));

    res = await fetch(`${srv.baseUrl}/api/reset`, { method: 'POST', headers: authHeaders, body: JSON.stringify({}) });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).snapshot.ponds.length, 0);
  } finally {
    await srv.close();
  }
});

test('AI auto-maintenance autopilot and bidirectional farm sync actions', async () => {
  const srv = await startTestServer();
  try {
    let res = await fetch(`${srv.baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: 'AI Pilot Owner',
        username: 'ai_owner',
        email: 'ai@example.com',
        role: 'Farm Owner',
        password: 'StrongPass123',
        confirm_password: 'StrongPass123',
      }),
    });
    assert.equal(res.status, 201);
    const cookie = extractCookie(res);
    const authHeaders = { 'Content-Type': 'application/json', Cookie: cookie };

    // Create pond -> auto-provisions Aerator, Water Pump, and Auto-Feeder
    res = await fetch(`${srv.baseUrl}/api/ponds`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Pond AI-1', area_m2: 1400, stocking_count: 35000, avg_weight_g: 8.5, survival_rate: 94 }),
    });
    assert.equal(res.status, 201);
    const created = await res.json();
    const pondId = created.id;
    assert.equal(created.snapshot.aiState.enabled, false);
    assert.equal(created.snapshot.machines.length, 3);

    // Simulate critical stress event (low DO, high NH3, high pH/Temp) while AI Auto-Pilot is OFF
    res = await fetch(`${srv.baseUrl}/api/farm/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ pond_id: pondId, action: 'stress_test' }),
    });
    assert.equal(res.status, 200);
    const stressed = await res.json();
    const stressedPond = stressed.snapshot.ponds.find((p) => p.id === pondId);
    assert.equal(stressedPond.analysis.waterEval.status, 'Critical');
    const pumpBefore = stressedPond.machines.find((m) => m.type === 'pump');
    assert.equal(pumpBefore.status, 0);

    // Turn AI Auto-Pilot ON -> immediately starts Water Pump & Aerator to protect pond
    res = await fetch(`${srv.baseUrl}/api/ai/autopilot`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(res.status, 200);
    const aiOnRes = await res.json();
    assert.equal(aiOnRes.enabled, true);
    assert.equal(aiOnRes.snapshot.aiState.enabled, true);
    const maintainedPond = aiOnRes.snapshot.ponds.find((p) => p.id === pondId);
    assert.equal(maintainedPond.machines.find((m) => m.type === 'aerator').status, 1);
    assert.equal(maintainedPond.machines.find((m) => m.type === 'pump').status, 1);
    assert.ok(aiOnRes.snapshot.aiState.recentDecisions.length >= 2);

    // Execute Water Exchange & Feed Pulse actions via Farm Action endpoint
    res = await fetch(`${srv.baseUrl}/api/farm/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ pond_id: pondId, action: 'water_exchange' }),
    });
    assert.equal(res.status, 200);
    const exchRes = await res.json();
    const exchPond = exchRes.snapshot.ponds.find((p) => p.id === pondId);
    assert.ok(exchPond.latestReading.nh3_mg_l < 0.085);

    // Restore optimal values -> AI sweep turns pump OFF cleanly
    res = await fetch(`${srv.baseUrl}/api/farm/action`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ pond_id: pondId, action: 'restore_optimal' }),
    });
    assert.equal(res.status, 200);
    res = await fetch(`${srv.baseUrl}/api/ai/sweep`, { method: 'POST', headers: authHeaders, body: '{}' });
    assert.equal(res.status, 200);
    const sweepRes = await res.json();
    const cleanPond = sweepRes.snapshot.ponds.find((p) => p.id === pondId);
    assert.equal(cleanPond.machines.find((m) => m.type === 'pump').status, 0);

    // Toggle AI Auto-Pilot OFF
    res = await fetch(`${srv.baseUrl}/api/ai/autopilot`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(res.status, 200);
    const aiOffRes = await res.json();
    assert.equal(aiOffRes.enabled, false);
    assert.equal(aiOffRes.snapshot.aiState.enabled, false);
  } finally {
    await srv.close();
  }
});

test('health endpoint, gzip/ETag caching, persistent Python worker, and DB maintenance', async () => {
  const srv = await startTestServer();
  try {
    // Health endpoint accessible without auth for cloud load balancers
    let res = await fetch(`${srv.baseUrl}/health`);
    assert.equal(res.status, 200);
    const health = await res.json();
    assert.equal(health.status, 'ok');
    assert.equal(health.db.ok, true);

    // Signup + add pond to test warm Python worker & static asset caching
    res = await fetch(`${srv.baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: 'Ops Engineer',
        username: 'ops_user',
        email: 'ops@example.com',
        role: 'Farm Owner',
        password: 'StrongPass123',
        confirm_password: 'StrongPass123',
      }),
    });
    assert.equal(res.status, 201);
    const cookie = extractCookie(res);
    const authHeaders = { 'Content-Type': 'application/json', Cookie: cookie };

    res = await fetch(`${srv.baseUrl}/api/ponds`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Pond Health', area_m2: 1200, stocking_count: 30000, avg_weight_g: 6.0, survival_rate: 94 }),
    });
    assert.equal(res.status, 201);
    const pondId = (await res.json()).id;

    // Run two consecutive What-If simulations to confirm persistent worker reuse
    for (let i = 0; i < 2; i++) {
      res = await fetch(`${srv.baseUrl}/api/twin/what-if`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ pond_id: pondId, stop_aeration_hours: 4 }),
      });
      assert.equal(res.status, 200);
    }

    res = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const postHealth = await res.json();
    assert.equal(postHealth.pythonWorker.ready, true);
    assert.ok(postHealth.pythonWorker.totalRequests >= 2);

    // Verify gzip compression + ETag / 304 Not Modified on large 3D twin HTML
    const rawHeaders = await new Promise((resolve, reject) => {
      const req = http.get(
        `${srv.baseUrl}/twin/realistic.html`,
        { headers: { Cookie: cookie, 'Accept-Encoding': 'gzip' } },
        (resp) => {
          resp.resume();
          resp.on('end', () => resolve({ status: resp.statusCode, headers: resp.headers }));
        }
      );
      req.on('error', reject);
    });
    assert.equal(rawHeaders.status, 200);
    assert.equal(rawHeaders.headers['content-encoding'], 'gzip');
    assert.ok(rawHeaders.headers.etag);

    res = await fetch(`${srv.baseUrl}/twin/realistic.html`, {
      headers: { Cookie: cookie, 'If-None-Match': rawHeaders.headers.etag },
    });
    assert.equal(res.status, 304);

    // Verify background engine tick + DB maintenance session pruning
    srv.app.db.prepare(`
      INSERT INTO sessions (token, user_id, remember_me, expires_at, created_at)
      VALUES ('expired-tok', 1, 0, '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')
    `).run();
    const maint = runDbMaintenance(srv.app.db);
    assert.equal(maint.expiredSessionsRemoved, 1);

    srv.app.engine.tick();
    assert.ok(srv.app.engine.getStats().tickCount >= 1);
  } finally {
    await srv.close();
  }
});

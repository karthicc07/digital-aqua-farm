/**
 * Digital Aqua Farm — Full Interactive Frontend Application
 * Connects to REST + SSE backend (/api/bootstrap, /api/*, /api/events).
 */
(function () {
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));

  const PAGES = [
    { id: 'dashboard', label: 'Dashboard', icon: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>' },
    { id: 'farm3d', label: '3D Farm View', icon: '<path d="M12 2L3 7l9 5 9-5-9-5z"/><path d="M3 12l9 5 9-5"/><path d="M3 17l9 5 9-5"/>' },
    { id: 'water', label: 'Water Monitoring', icon: '<path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/>' },
    { id: 'ai', label: 'AI Intelligence', icon: '<path d="M12 2a7 7 0 0 1 7 7c0 2.5-1.3 4.6-3.2 5.8L15 18H9l-.8-3.2A6.98 6.98 0 0 1 5 9a7 7 0 0 1 7-7z"/><path d="M9 21h6"/>' },
    { id: 'feed', label: 'Feed Management', icon: '<path d="M12 3c4 0 7 3 7 7s-3 8-7 11c-4-3-7-7-7-11s3-7 7-7z"/>' },
    { id: 'machines', label: 'Machine Control', icon: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.74 0-1.25.4-1.51 1z"/>' },
    { id: 'production', label: 'Production', icon: '<path d="M3 17l6-6 4 4 8-8"/><path d="M17 7h4v4"/>' },
    { id: 'reports', label: 'Reports', icon: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>' },
    { id: 'settings', label: 'Settings', icon: '<path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>' },
  ];

  const state = {
    page: 'dashboard',
    snap: null,
    selectedPondId: null,
    waterPondFilter: 'all',
    machinePondFilter: 'all',
    finFilter: 'all',
    perfTab: '7 Days',
    settingsTab: 'profile',
    view3dMode: 'real',
    hdRenderName: 'render_01_aerial.png',
    twinStatus: null,
    pythonForecasts: null,
    whatIfResult: null,
    reportPreview: null,
    sceneHandle: null,
    cameraPose: null,
  };

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtMoney(n) {
    const sym = state.snap?.settings?.currency_symbol || '₹';
    const num = Math.round(Number(n) || 0);
    const neg = num < 0 ? '-' : '';
    return `${neg}${sym}${Math.abs(num).toLocaleString('en-IN')}`;
  }

  function fmtDuration(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${h}h ${String(m).padStart(2, '0')}m`;
  }

  function fmtTimeShort(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
    return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  }

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove('show'), 2600);
  }

  async function api(url, method = 'GET', body) {
    const opts = { method, headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(url, opts);
    if (res.status === 401) {
      window.location.href = '/auth/login.html';
      throw new Error('Authentication required');
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Request failed');
    if (data.snapshot) {
      applySnapshot(data.snapshot);
    }
    return data;
  }

  function applySnapshot(snap) {
    if (!snap.currentUser && state.snap?.currentUser) {
      snap.currentUser = state.snap.currentUser;
    }
    state.snap = snap;
    if (!state.selectedPondId || !snap.ponds.some((p) => p.id === state.selectedPondId)) {
      state.selectedPondId = snap.ponds[0]?.id || null;
    }
    updateChrome();
    renderActivePage();
  }

  function buildNav() {
    const nav = $('#nav');
    nav.innerHTML = PAGES.map(
      (p) => `<button data-page="${p.id}" class="${state.page === p.id ? 'on' : ''}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p.icon}</svg>
        <span>${p.label}</span>
      </button>`
    ).join('');
    $$('button', nav).forEach((btn) => {
      btn.onclick = () => {
        navigate(btn.dataset.page);
        $('#sidebar').classList.remove('open');
        $('#backdrop').classList.remove('show');
      };
    });
  }

  function navigate(pageId) {
    if (!PAGES.some((p) => p.id === pageId)) pageId = 'dashboard';
    state.page = pageId;
    $$('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.page === pageId));
    renderActivePage();
  }

  function updateChrome() {
    const s = state.snap?.settings;
    const sum = state.snap?.summary;
    if (!s || !sum) return;

    const parts = (s.farm_name || 'Digital Aqua Farm').split(' ');
    $('#brand-name').innerHTML = parts.length > 1 ? `${esc(parts[0])}<br>${esc(parts.slice(1).join(' '))}` : esc(s.farm_name);

    const owner = state.snap?.currentUser?.full_name || s.owner_name || 'Owner';
    const role = state.snap?.currentUser?.role || s.owner_role || 'Farm Owner';
    const initials = owner.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || 'AF';
    $('#userAvatar').textContent = initials;
    $('#userName').textContent = owner;
    $('#userRole').textContent = role;

    const unread = sum.unreadNotifications || 0;
    const badge = $('#notifBadge');
    badge.hidden = unread === 0;
    badge.textContent = unread;

    const simOn = s.telemetry_sim_enabled === '1';
    const pill = $('#telemetryPill');
    pill.classList.toggle('sim', simOn);
    $('#liveDot').classList.toggle('pulse', true);
    $('#liveModeText').textContent = simOn ? 'Live Telemetry Stream' : 'Live DB Connected';

    const aiOn = Boolean(state.snap?.aiState?.enabled ?? (s.ai_autopilot_enabled === '1'));
    const aiPill = $('#aiPilotPill');
    if (aiPill) {
      aiPill.classList.toggle('on', aiOn);
      $('#aiPilotText').textContent = aiOn ? 'AI Auto-Pilot: ON' : 'AI Auto-Pilot: OFF';
    }
  }

  function openModal(title, html, onMount) {
    $('#modalTitle').textContent = title;
    $('#modalBody').innerHTML = html;
    $('#modalBackdrop').hidden = false;
    if (onMount) onMount($('#modalBody'));
  }

  function closeModal() {
    $('#modalBackdrop').hidden = true;
    $('#modalBody').innerHTML = '';
  }

  function statusClass(status) {
    if (status === 'Critical') return 'crit';
    if (status === 'Attention') return 'warn';
    return 'ok';
  }

  function categoryBadgeStyle(cat) {
    const map = {
      System: ['#E6F8EF', '#0B8F63'],
      Monitoring: ['#E3F2FD', '#1565C0'],
      Feeding: ['#FFF3DC', '#B45309'],
      Report: ['#EFE9FF', '#6D28D9'],
      Production: ['#E0F2FE', '#0369A1'],
      Finance: ['#DCFCE7', '#15803D'],
    };
    const [bg, fg] = map[cat] || ['#F1F5F9', '#334155'];
    return `background:${bg};color:${fg}`;
  }

  // ==================== SHARED MODALS ====================
  function showWaterLogModal(defaultPondId) {
    const ponds = state.snap.ponds;
    if (!ponds.length) return toast('Add a pond first in Settings or 3D Farm View.');
    const selPond = ponds.find((p) => p.id === (defaultPondId || state.selectedPondId)) || ponds[0];
    const lr = selPond.latestReading || { temp_c: 28.4, do_mg_l: 6.5, ph: 7.6, salinity_ppt: 12.5, nh3_mg_l: 0.02, tds_ppm: 185, alkalinity_ppm: 125 };

    openModal('Log Water Quality Reading', `
      <form id="waterForm" class="form-grid">
        <div class="field full">
          <label>Pond</label>
          <select name="pond_id" required>
            ${ponds.map((p) => `<option value="${p.id}" ${p.id === selPond.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>Temperature (°C)</label><input name="temp_c" type="number" step="0.1" value="${lr.temp_c}" required></div>
        <div class="field"><label>Dissolved Oxygen (mg/L)</label><input name="do_mg_l" type="number" step="0.1" value="${lr.do_mg_l}" required></div>
        <div class="field"><label>pH (6.0 - 9.0)</label><input name="ph" type="number" step="0.01" value="${lr.ph}" required></div>
        <div class="field"><label>Salinity (ppt)</label><input name="salinity_ppt" type="number" step="0.1" value="${lr.salinity_ppt}" required></div>
        <div class="field"><label>NH3 / Ammonia (mg/L)</label><input name="nh3_mg_l" type="number" step="0.005" value="${lr.nh3_mg_l}" required></div>
        <div class="field"><label>TDS / PPM (mg/L)</label><input name="tds_ppm" type="number" step="1" value="${lr.tds_ppm || 185}"></div>
        <div class="field"><label>Alkalinity (ppm)</label><input name="alkalinity_ppm" type="number" step="1" value="${lr.alkalinity_ppm || 125}"></div>
        <div class="field"><label>Source</label><input name="source" value="Manual Probe"></div>
        <div class="field full" style="flex-direction:row;justify-content:flex-end;gap:10px;margin-top:6px">
          <button type="button" class="btn btn-outline" id="cancelBtn">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Reading</button>
        </div>
      </form>
    `, (root) => {
      $('#cancelBtn', root).onclick = closeModal;
      $('#waterForm', root).onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await api('/api/water-readings', 'POST', Object.fromEntries(fd.entries()));
          closeModal();
          toast('Water reading saved and analyzed.');
        } catch (err) {
          toast(err.message);
        }
      };
    });
  }

  function showFeedLogModal(defaultPondId) {
    const ponds = state.snap.ponds;
    const inv = state.snap.feedInventory;
    if (!ponds.length) return toast('Add a pond first.');
    const selPond = ponds.find((p) => p.id === (defaultPondId || state.selectedPondId)) || ponds[0];
    const suggestedPerMeal = Math.max(1, (selPond.analysis.recommendedDailyFeedKg / 4)).toFixed(1);

    openModal('Record Pond Feeding', `
      <form id="feedForm" class="form-grid">
        <div class="field"><label>Pond</label>
          <select name="pond_id">${ponds.map((p) => `<option value="${p.id}" ${p.id === selPond.id ? 'selected' : ''}>${esc(p.name)} (Rec: ${p.analysis.recommendedDailyFeedKg} kg/day)</option>`).join('')}</select>
        </div>
        <div class="field"><label>Feed Type</label>
          ${inv.length
            ? `<select name="feed_name">${inv.map((i) => `<option value="${esc(i.feed_name)}">${esc(i.feed_name)} (${i.stock_kg} kg left)</option>`).join('')}</select>`
            : `<input name="feed_name" value="Standard Feed" placeholder="Enter feed name" required>`}
        </div>
        <div class="field"><label>Amount Dispensed (kg)</label><input name="amount_kg" type="number" step="0.1" min="0.1" value="${suggestedPerMeal}" required></div>
        <div class="field"><label>Check-Tray Leftover (%)</label><input name="tray_leftover_pct" type="number" min="0" max="100" value="0"></div>
        <div class="field full"><label>Notes</label><input name="notes" placeholder="e.g., Clean tray in 90 mins"></div>
        <div class="field full" style="flex-direction:row;justify-content:flex-end;gap:10px">
          <button type="button" class="btn btn-outline" id="cancelBtn">Cancel</button>
          <button type="submit" class="btn btn-primary">Record Feeding</button>
        </div>
      </form>
    `, (root) => {
      $('#cancelBtn', root).onclick = closeModal;
      $('#feedForm', root).onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api('/api/feed/logs', 'POST', Object.fromEntries(new FormData(e.target).entries()));
          closeModal();
          toast('Feeding recorded and inventory updated.');
        } catch (err) {
          toast(err.message);
        }
      };
    });
  }

  function showSampleModal(defaultPondId) {
    const ponds = state.snap.ponds;
    if (!ponds.length) return toast('Add a pond first.');
    const sel = ponds.find((p) => p.id === (defaultPondId || state.selectedPondId)) || ponds[0];
    openModal('Log Cast-Net Growth Sample', `
      <form id="sampleForm" class="form-grid">
        <div class="field full"><label>Pond</label>
          <select name="pond_id">${ponds.map((p) => `<option value="${p.id}" ${p.id === sel.id ? 'selected' : ''}>${esc(p.name)} (Current: ${p.avg_weight_g}g)</option>`).join('')}</select>
        </div>
        <div class="field"><label>Sample Date</label><input name="sample_date" type="date" value="${new Date().toISOString().slice(0, 10)}" required></div>
        <div class="field"><label>Sample Size (shrimp)</label><input name="sample_size" type="number" value="100" min="10"></div>
        <div class="field"><label>Average Body Weight (g)</label><input name="avg_weight_g" type="number" step="0.1" value="${(sel.avg_weight_g + 1.5).toFixed(1)}" required></div>
        <div class="field"><label>Estimated Survival (%)</label><input name="survival_rate" type="number" step="0.1" min="1" max="100" value="${sel.survival_rate}" required></div>
        <div class="field full"><label>Notes</label><input name="notes" placeholder="Molting status, gut fullness, uniformity"></div>
        <div class="field full" style="flex-direction:row;justify-content:flex-end;gap:10px">
          <button type="button" class="btn btn-outline" id="cancelBtn">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Sample</button>
        </div>
      </form>
    `, (root) => {
      $('#cancelBtn', root).onclick = closeModal;
      $('#sampleForm', root).onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api('/api/production/samples', 'POST', Object.fromEntries(new FormData(e.target).entries()));
          closeModal();
          toast('Growth sample saved and biomass recalculated.');
        } catch (err) {
          toast(err.message);
        }
      };
    });
  }

  function showHarvestModal(defaultPondId) {
    const ponds = state.snap.ponds;
    if (!ponds.length) return toast('Add a pond first.');
    const sel = ponds.find((p) => p.id === (defaultPondId || state.selectedPondId)) || ponds[0];
    const price = state.snap.settings.market_price_per_kg || 340;
    openModal('Record Harvest & Sale', `
      <form id="harvestForm" class="form-grid">
        <div class="field"><label>Pond</label>
          <select name="pond_id">${ponds.map((p) => `<option value="${p.id}" ${p.id === sel.id ? 'selected' : ''}>${esc(p.name)} (Est: ${p.analysis.biomassKg} kg)</option>`).join('')}</select>
        </div>
        <div class="field"><label>Harvest Type</label>
          <select name="harvest_type"><option value="Partial">Partial Thinning</option><option value="Final">Final Harvest</option></select>
        </div>
        <div class="field"><label>Harvested Weight (kg)</label><input name="weight_kg" type="number" step="0.5" min="1" value="150" required></div>
        <div class="field"><label>Price per kg (${esc(state.snap.settings.currency_symbol)})</label><input name="price_per_kg" type="number" step="1" value="${price}" required></div>
        <div class="field"><label>Harvest Date</label><input name="harvest_date" type="date" value="${new Date().toISOString().slice(0, 10)}" required></div>
        <div class="field"><label>Buyer / Processor</label><input name="buyer" placeholder="Buyer name"></div>
        <div class="field full"><label>Notes</label><input name="notes" placeholder="Count per kg, ice grade, remarks"></div>
        <div class="field full" style="flex-direction:row;justify-content:flex-end;gap:10px">
          <button type="button" class="btn btn-outline" id="cancelBtn">Cancel</button>
          <button type="submit" class="btn btn-primary">Record Harvest</button>
        </div>
      </form>
    `, (root) => {
      $('#cancelBtn', root).onclick = closeModal;
      $('#harvestForm', root).onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api('/api/production/harvests', 'POST', Object.fromEntries(new FormData(e.target).entries()));
          closeModal();
          toast('Harvest logged and revenue added to Financial Ledger.');
        } catch (err) {
          toast(err.message);
        }
      };
    });
  }

  function showPondModal(existing) {
    const p = existing || { name: `Pond ${state.snap.ponds.length + 1}`, area_m2: 1000, depth_m: 1.4, species: state.snap.settings.species || 'Litopenaeus vannamei', stocked_date: new Date().toISOString().slice(0, 10), stocking_count: 35000, avg_weight_g: 1.0, survival_rate: 95, target_harvest_g: 22, notes: '' };
    openModal(existing ? `Edit ${p.name}` : 'Add New Pond', `
      <form id="pondForm" class="form-grid">
        <div class="field"><label>Pond Name</label><input name="name" value="${esc(p.name)}" required></div>
        <div class="field"><label>Species</label><input name="species" value="${esc(p.species)}" required></div>
        <div class="field"><label>Area (m²)</label><input name="area_m2" type="number" value="${p.area_m2}" required></div>
        <div class="field"><label>Depth (m)</label><input name="depth_m" type="number" step="0.1" value="${p.depth_m}" required></div>
        <div class="field"><label>Stocked Date</label><input name="stocked_date" type="date" value="${p.stocked_date}" required></div>
        <div class="field"><label>Stocking Count (PL)</label><input name="stocking_count" type="number" value="${p.stocking_count}" required></div>
        <div class="field"><label>Avg Weight (g)</label><input name="avg_weight_g" type="number" step="0.1" value="${p.avg_weight_g}" required></div>
        <div class="field"><label>Survival Rate (%)</label><input name="survival_rate" type="number" step="0.1" value="${p.survival_rate}" required></div>
        <div class="field"><label>Target Harvest Weight (g)</label><input name="target_harvest_g" type="number" step="0.5" value="${p.target_harvest_g}" required></div>
        <div class="field"><label>Notes</label><input name="notes" value="${esc(p.notes || '')}"></div>
        <div class="field full" style="flex-direction:row;justify-content:flex-end;gap:10px">
          <button type="button" class="btn btn-outline" id="cancelBtn">Cancel</button>
          <button type="submit" class="btn btn-primary">${existing ? 'Save Pond' : 'Create Pond'}</button>
        </div>
      </form>
    `, (root) => {
      $('#cancelBtn', root).onclick = closeModal;
      $('#pondForm', root).onsubmit = async (e) => {
        e.preventDefault();
        try {
          const payload = Object.fromEntries(new FormData(e.target).entries());
          if (existing) await api(`/api/ponds/${existing.id}`, 'PUT', payload);
          else await api('/api/ponds', 'POST', payload);
          closeModal();
          toast(existing ? 'Pond updated.' : 'Pond created.');
        } catch (err) {
          toast(err.message);
        }
      };
    });
  }

  function showAllActivityModal() {
    const logs = state.snap.activityLogs || [];
    openModal('Full Farm Activity Log', `
      <ul class="act-list">
        ${logs.map((a) => `<li>
          <time>${esc(new Date(a.logged_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }))}</time>
          <span>${esc(a.message)}</span>
          <em class="badge-cat" style="${categoryBadgeStyle(a.category)}">${esc(a.category)}</em>
        </li>`).join('')}
      </ul>
    `);
  }

  // ==================== PAGE RENDERERS ====================
  // ---- Realistic 3D twin: ONE persistent iframe; shared telemetry + AI + machine sync ----
  const realTwin = { frame: null, raf: 0, pond: null, handler: null, lastSent: {}, ready: false, aiSent: null, lastTelemetry: 0, posting: false };
  const aiIsOn = () => Boolean(state.snap?.aiState?.enabled ?? (state.snap?.settings?.ai_autopilot_enabled === '1'));
  function realMap(pond) {
    const ms = (pond && pond.machines) || [];
    const of = (t) => ms.filter((m) => m.type === t);
    const ae = of('aerator');
    return [['a1', ae[0]], ['a2', ae[1]], ['fd', of('feeder')[0]], ['pm', of('pump')[0]]].filter((x) => x[1]);
  }
  function postTwin(msg) { try { realTwin.frame && realTwin.frame.contentWindow && realTwin.frame.contentWindow.postMessage(msg, '*'); } catch {} }
  function pushRealState(force) {
    if (!realTwin.frame || !realTwin.ready) return;
    const st = {};
    realMap(realTwin.pond).forEach(([k, m]) => {
      const v = m.status ? 1 : 0;
      if (force || realTwin.lastSent[k] !== v) {
        st[k] = v; realTwin.lastSent[k] = v;
        if (k === 'pm') { st.vi = v; st.vo = v; }
      }
    });
    if (Object.keys(st).length) postTwin({ type: 'aqua:sync', state: st });
    const ai = aiIsOn();
    if (force || realTwin.aiSent !== ai) { realTwin.aiSent = ai; postTwin({ type: 'aqua:ai', on: ai }); }
  }
  async function sendTwinTelemetry(v) {
    const now = Date.now();
    if (!v || realTwin.posting || now - realTwin.lastTelemetry < 5000) return;
    realTwin.lastTelemetry = now;
    realTwin.posting = true;
    try { await api('/api/twin/telemetry', 'POST', v); } catch {} finally { realTwin.posting = false; }
  }
  function placeRealTwin() {
    const f = realTwin.frame;
    if (f) {
      const host = state.page === 'farm3d' ? document.getElementById('realHost') : null;
      if (host) {
        const r = host.getBoundingClientRect();
        Object.assign(f.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
      } else if (!f.classList.contains('expanded')) {
        // parked off-screen so the twin keeps simulating & feeding the dashboard on every page
        Object.assign(f.style, { display: 'block', left: '-3000px', top: '0px', width: '640px', height: '360px' });
      }
    }
    realTwin.raf = requestAnimationFrame(placeRealTwin);
  }
  function toggleRealFull() {
    const f = realTwin.frame;
    if (!f) return;
    if (f.classList.contains('expanded')) {
      f.classList.remove('expanded');
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      return;
    }
    f.classList.add('expanded');
    const el = document.documentElement;
    if (el.requestFullscreen && !document.fullscreenElement) el.requestFullscreen().catch(() => {});
    setTimeout(() => f.focus(), 50);
  }
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && realTwin.frame) realTwin.frame.classList.remove('expanded');
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && realTwin.frame) realTwin.frame.classList.remove('expanded');
    if (e.key !== 'Enter' || state.page !== 'farm3d' || !realTwin.frame) return;
    if (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(document.activeElement?.tagName || '')) return;
    e.preventDefault();
    toggleRealFull();
  });
  function ensureRealTwin(pond) {
    realTwin.pond = pond || null;
    if (!realTwin.frame) {
      const f = document.createElement('iframe');
      f.src = '/twin/realistic.html';
      f.title = 'Realistic 3D Digital Twin';
      f.className = 'real-frame';
      f.allow = 'fullscreen; autoplay';
      document.body.appendChild(f);
      realTwin.frame = f;
      realTwin.handler = async (e) => {
        const d = e.data;
        if (e.source !== f.contentWindow || !d) return;
        if (d.type === 'aqua:ready') { realTwin.ready = true; realTwin.lastSent = {}; realTwin.aiSent = null; return pushRealState(true); }
        if (d.type === 'aqua:toggleFull') return toggleRealFull();
        if (d.type === 'aqua:telemetry') return sendTwinTelemetry(d.v);
        if (d.type === 'aqua:ai') { api('/api/twin/ai-action', 'POST', d).catch(() => {}); return; }
        if (d.type !== 'aqua:state') return;
        for (const [k, m] of realMap(realTwin.pond)) {
          const want = d.state[k];
          if (want === undefined) continue;
          realTwin.lastSent[k] = want; // the 3D twin is authoritative for this change
          if ((m.status ? 1 : 0) !== want) {
            m.status = want;
            try { await api(`/api/machines/${m.id}/toggle`, 'POST'); } catch {}
          }
        }
      };
      window.addEventListener('message', realTwin.handler);
    } else pushRealState();
    if (!realTwin.raf) placeRealTwin();
  }

  function renderActivePage() {
    if (!state.snap) return;
    if (state.sceneHandle) {
      state.sceneHandle.destroy();
      state.sceneHandle = null;
    }
    ensureRealTwin(state.snap.ponds[0]);
    const root = $('#pageRoot');
    const renderers = {
      dashboard: renderDashboard,
      farm3d: renderFarm3D,
      water: renderWaterMonitoring,
      ai: renderAIIntelligence,
      feed: renderFeedManagement,
      machines: renderMachineControl,
      production: renderProduction,
      financials: renderFinancials,
      reports: renderReports,
      settings: renderSettings,
    };
    (renderers[state.page] || renderDashboard)(root);
  }

  // 1. DASHBOARD
  function renderDashboard(root) {
    const { snap } = state;
    const s = snap.settings;
    const sum = snap.summary;
    const aiState = snap.aiState || { enabled: s.ai_autopilot_enabled === '1', recentDecisions: [], activeMachines: 0, totalMachines: 0 };
    const aiOn = Boolean(aiState.enabled);
    const firstName = (snap.currentUser?.full_name || s.owner_name || 'Owner').split(' ')[0];
    const now = new Date();
    const dateStr = now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    const timeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

    const selPond = snap.ponds.find((p) => p.id === state.selectedPondId) || snap.ponds[0];
    const hasReading = Boolean(selPond?.latestReading);
    const wqData = selPond?.latestReading || { temp_c: '--', do_mg_l: '--', ph: 0, salinity_ppt: '--', nh3_mg_l: '--', tds_ppm: '--' };
    const wqEval = selPond?.analysis?.waterEval || { status: hasReading ? 'Healthy' : 'Empty' };
    const wqStatusLabel = !hasReading ? 'No Readings Yet' : wqEval.status === 'Healthy' ? 'All Parameters Optimal ✓' : `${wqEval.status} Alert`;
    const phVal = hasReading ? Number(wqData.ph) : 0;
    const phColor = !hasReading ? '#CBD5E1' : (phVal >= snap.thresholds.ph_min && phVal <= snap.thresholds.ph_max ? '#22C78A' : '#F59E0B');

    const readings = (selPond?.recentReadings || []).slice(-6);
    const wLabels = readings.length ? readings.map((r) => fmtTimeShort(r.recorded_at)) : ['No data'];
    const wSeries = [
      { name: 'Temp (°C/4)', color: '#F5A623', values: readings.map((r) => Number((r.temp_c / 4).toFixed(2))) },
      { name: 'DO (mg/L)', color: '#22C78A', values: readings.map((r) => r.do_mg_l) },
      { name: 'pH', color: '#2196F3', values: readings.map((r) => r.ph) },
    ];

    const quickMachines = (selPond?.machines && selPond.machines.length ? selPond.machines : snap.machines).slice(0, 4);
    const noPonds = sum.totalPonds === 0;
    const healthColor = noPonds ? '#94A3B8' : sum.criticalCount > 0 ? '#EF4444' : sum.attentionCount > 0 ? '#F59E0B' : '#0B8F63';
    const farmStatusWord = noPonds ? 'No Ponds Configured' : sum.criticalCount > 0 ? 'Critical Attention Needed' : sum.attentionCount > 0 ? 'Attention Needed' : 'Healthy';
    const heroClass = noPonds ? '' : sum.criticalCount > 0 ? 'crit' : sum.attentionCount > 0 ? '' : 'ok';
    const perfBuckets = snap.performance[state.perfTab] || snap.performance['7 Days'] || [];
    const latestAiAct = aiState.recentDecisions?.[0];
    const activeMachinesCount = snap.machines.filter((m) => m.status === 1).length;

    root.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Welcome Back, ${esc(firstName)}!</h1>
          <p>Real-time bi-directional control &amp; autonomous AI maintenance for ${esc(s.farm_name)} (${esc(s.species)}).</p>
        </div>
        <div class="head-actions">
          <div class="chip"><b>${esc(dateStr)}</b><span id="liveClock">${esc(timeStr)}</span></div>
          <div class="chip"><b>${esc(s.weather_temp_c)}${s.weather_temp_c === '--' ? '' : '°C'}</b>${esc(s.weather_desc)}${s.location && s.location !== 'Not set' ? ' • ' + esc(s.location) : ''}</div>
          ${snap.ponds.length < 1 ? '<button class="btn btn-outline" id="dashAddPond">+ Add Pond</button>' : ''}
          <button class="btn btn-primary" id="dashLogWater">+ Log Reading</button>
        </div>
      </div>

      <section class="ai-hero-bar ${aiOn ? 'on' : ''}" id="aiCommandBanner">
        <div class="ai-hero-left">
          <div class="ai-hero-badge">${aiOn ? '🤖' : '⚙️'}</div>
          <div class="ai-hero-meta">
            <b>
              <span>${aiOn ? 'AI Automatic Farm Maintenance: ON' : 'AI Automatic Farm Maintenance: OFF (Manual Mode)'}</span>
              <span class="tag ${aiOn ? 'ok' : 'warn'}" style="margin:0">${aiOn ? 'Closed-Loop Active' : 'Standby'}</span>
            </b>
            <p>${latestAiAct
              ? `Latest AI Action: <b>${esc(latestAiAct.decision)}</b> — ${esc(latestAiAct.reason)} (${esc(fmtTimeShort(latestAiAct.created_at))})`
              : (aiOn ? 'Monitoring DO, NH3, pH & temp across all ponds automatically every 5s.' : 'Turn ON AI Auto-Pilot to automatically start aerators, run water exchange pumps, and protect feeding.')}</p>
          </div>
        </div>
        <div class="ai-hero-controls">
          <button class="ai-switch-btn" id="dashAiToggleBtn" aria-pressed="${aiOn ? 'true' : 'false'}">
            <span class="ai-switch-track"><span class="ai-switch-knob"></span></span>
            <span>${aiOn ? 'AI Auto ON — Pause' : 'Turn AI Auto ON'}</span>
          </button>
          <button class="btn ${aiOn ? 'btn-ghost-light' : 'btn-soft'} btn-sm" id="dashAiSweepBtn" title="Run immediate AI inspection across ponds">⚡ AI Check</button>
          ${!noPonds ? `<button class="btn ${aiOn ? 'btn-ghost-light' : 'btn-outline'} btn-sm" id="dashStressBtn" title="Test low DO & ammonia spike to watch 3D & AI respond">🧪 Test Alert</button>` : ''}
        </div>
      </section>

      <div class="grid g4" style="margin-bottom:16px">
        <div class="card kpi-card ${sum.criticalCount > 0 ? 'warn' : ''}">
          <div class="kpi">
            <div class="ico" style="background:${healthColor}">💧</div>
            <div>
              <small>Farm Health Score</small>
              <strong>${noPonds ? '--' : sum.farmHealthPct + '%'}</strong>
              <span class="${sum.criticalCount ? 'dn' : 'up'}">${esc(farmStatusWord)}</span>
            </div>
            ${AquaCharts.sparkline((selPond?.recentReadings || []).slice(-6).map((r) => r.do_mg_l), healthColor)}
          </div>
        </div>

        <div class="card kpi-card">
          <div class="kpi">
            <div class="ico" style="background:#0B8F63">🍤</div>
            <div>
              <small>Standing Biomass</small>
              <strong>${sum.standingBiomassKg} kg</strong>
              <span class="up">Survival ${sum.survivalRate}% • ${sum.totalPonds} pond(s)</span>
            </div>
            ${AquaCharts.sparkline(perfBuckets.map((b) => b.productionKg), '#22C78A')}
          </div>
        </div>

        <div class="card kpi-card ai">
          <div class="kpi">
            <div class="ico" style="background:#0284C7">⚙</div>
            <div>
              <small>3D Machines Synced</small>
              <strong>${activeMachinesCount} / ${snap.machines.length} ON</strong>
              <span class="neu">${sum.activePowerKw} kW live draw</span>
            </div>
          </div>
        </div>

        <div class="card kpi-card">
          <div class="kpi">
            <div class="ico" style="background:#F59E0B">📦</div>
            <div>
              <small>AI Feed Ration &amp; Risk</small>
              <strong>${sum.recommendedDailyFeedKg} kg/d</strong>
              <span class="${sum.maxRiskPct >= 28 ? 'dn' : 'up'}">Peak risk ${sum.maxRiskPct}%</span>
            </div>
          </div>
        </div>
      </div>

      <div class="grid row2 no-scene" style="margin-top:0">
        <div class="card">
          <div class="card-head">
            <h2>Water Quality</h2>
            <div style="display:flex;gap:6px;align-items:center">
              ${snap.ponds.length ? `<select class="select" id="dashPondSel" aria-label="Select pond for water quality">
                ${snap.ponds.map((p) => `<option value="${p.id}" ${p.id === selPond?.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
              </select>` : ''}
              <span class="status-pill ${hasReading ? statusClass(wqEval.status) : 'warn'}">${esc(wqStatusLabel)}</span>
            </div>
          </div>
          <div class="wq-wrap">
            <div class="wq-gauge">
              ${AquaCharts.gaugeArc(phVal, snap.thresholds.ph_min, snap.thresholds.ph_max, `pH (${snap.thresholds.ph_min} – ${snap.thresholds.ph_max})`, phColor)}
            </div>
            <div class="wq-params">
              <div class="prow"><span>Temp</span><b>${wqData.temp_c}${hasReading ? ' °C' : ''}</b><span>${!hasReading ? '–' : (wqData.temp_c >= snap.thresholds.temp_min && wqData.temp_c <= snap.thresholds.temp_max ? '✔' : '⚠')}</span></div>
              <div class="prow"><span>DO</span><b>${wqData.do_mg_l}${hasReading ? ' mg/L' : ''}</b><span>${!hasReading ? '–' : (wqData.do_mg_l >= snap.thresholds.do_min ? '✔' : '⚠')}</span></div>
              <div class="prow"><span>Salinity</span><b>${wqData.salinity_ppt}${hasReading ? ' ppt' : ''}</b><span>${!hasReading ? '–' : (wqData.salinity_ppt >= snap.thresholds.salinity_min && wqData.salinity_ppt <= snap.thresholds.salinity_max ? '✔' : '⚠')}</span></div>
              <div class="prow"><span>NH3 / PPM</span><b>${wqData.nh3_mg_l} / ${wqData.tds_ppm ?? '--'}</b><span>${!hasReading ? '–' : (wqData.nh3_mg_l <= snap.thresholds.nh3_max ? '✔' : '⚠')}</span></div>
            </div>
          </div>
          ${AquaCharts.multiLine(wSeries, wLabels, { width: 340, height: 118, minY: 3, maxY: 10 })}
        </div>

        <div class="card">
          <div class="card-head">
            <h2>AI Maintenance Feed</h2>
            <button class="btn btn-soft btn-sm" id="goAiBtn">Full AI Lab →</button>
          </div>
          <div class="ai-stack">
            <div class="ai-box hero ${heroClass}">
              <span style="font-size:25px">${noPonds ? '🌱' : aiOn ? '🤖' : sum.attentionCount + sum.criticalCount === 0 ? '🛡️' : '⚠️'}</span>
              <div>
                <b>${noPonds ? 'Ready for First Pond' : aiOn ? 'AI Guarding Ponds' : esc(farmStatusWord)}</b>
                <div class="muted">${noPonds ? 'Click + Add Pond to launch sensors, equipment & AI.' : sum.attentionCount + sum.criticalCount === 0 ? 'All water targets & equipment balanced.' : `${sum.attentionCount + sum.criticalCount} pond(s) need intervention.`}</div>
              </div>
            </div>
            ${(aiState.recentDecisions || []).slice(0, 3).map((d) => `
              <div class="ai-decision-item">
                <div>
                  <b>${esc(d.decision)}</b> <span class="tag ok" style="margin:0;padding:1px 7px;font-size:10.5px">${esc(d.action_type)}</span>
                  <div class="muted" style="font-size:11.5px;margin-top:2px">${esc(d.reason)}</div>
                </div>
                <time>${esc(fmtTimeShort(d.created_at))}</time>
              </div>
            `).join('') || `<div class="ai-box"><b>Awaiting AI Actions</b><div class="muted">Turn AI Auto-Pilot ON to watch autonomous farm maintenance decisions here.</div></div>`}
            <div class="ai-box" style="display:flex;justify-content:space-between;align-items:center">
              <div><b>Harvest Forecast</b><div class="muted">${noPonds ? 'Add stocked pond' : `Target ${selPond?.target_harvest_g || 22}g`}</div></div>
              <b>${noPonds ? '--' : `~${sum.soonestHarvestDays}d`}</b>
            </div>
          </div>
        </div>
      </div>

      <div class="grid row3">
        <div class="card">
          <div class="card-head">
            <h2>Farm Performance</h2>
            <div class="tabs" id="perfTabs">
              ${['7 Days', '30 Days', '90 Days'].map((t) => `<button class="${state.perfTab === t ? 'on' : ''}" data-tab="${t}">${t}</button>`).join('')}
            </div>
          </div>
          ${AquaCharts.comboBarLine(perfBuckets, s.currency_symbol)}
          <div style="display:flex;gap:16px;justify-content:center;font-size:12px;color:var(--t2)">
            <span><span class="dot" style="background:#22C78A"></span> Production (kg)</span>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h2>Farm Summary</h2></div>
          <div class="sum-wrap">
            ${AquaCharts.donut(noPonds ? 0 : sum.farmHealthPct, noPonds ? 'No Data' : 'Healthy', healthColor)}
            <ul class="sum-list">
              <li><span class="dot" style="background:#0B8F63"></span>Healthy Ponds<b>${sum.healthyCount}</b></li>
              <li><span class="dot" style="background:#F59E0B"></span>Needs Attention<b>${sum.attentionCount}</b></li>
              <li><span class="dot" style="background:#EF4444"></span>Critical<b>${sum.criticalCount}</b></li>
            </ul>
          </div>
          <div class="good-banner ${noPonds ? 'warn' : sum.criticalCount ? 'crit' : sum.attentionCount ? 'warn' : ''}">
            ${noPonds
              ? 'Add your first pond to begin live 3D & AI monitoring.'
              : sum.criticalCount + sum.attentionCount === 0
                ? '✓ All ponds are in optimal condition!'
                : `⚠ ${sum.attentionCount + sum.criticalCount} pond(s) flagged — ${aiOn ? 'AI Auto-Pilot is actively stabilizing water.' : 'enable AI Auto-Pilot or inspect Water Monitoring.'}`}
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h2>Recent Activity</h2>
            <button class="btn btn-soft btn-sm" id="viewAllAct">View All →</button>
          </div>
          <ul class="act-list">
            ${snap.activityLogs.length
              ? snap.activityLogs.slice(0, 5).map((a) => `
                  <li>
                    <time>${esc(fmtTimeShort(a.logged_at))}</time>
                    <span>${esc(a.message)}</span>
                    <em class="badge-cat" style="${categoryBadgeStyle(a.category)}">${esc(a.category)}</em>
                  </li>
                `).join('')
              : '<li class="muted">No farm activity recorded yet.</li>'}
          </ul>
        </div>
      </div>
    `;

    if ($('#dashCanvas')) state.sceneHandle = AquaScene3D.mount($('#dashCanvas'), {
      compact: true,
      ponds: snap.ponds,
      selectedPondId: state.selectedPondId,
      aiAutopilotOn: aiOn,
      initialPose: state.cameraPose,
      onPoseChange: (pose) => { state.cameraPose = pose; },
      onSelectPond: (pid) => {
        state.selectedPondId = pid;
        renderActivePage();
      },
      onToggleMachine: async (mid, m) => {
        try {
          const r = await api(`/api/machines/${mid}/toggle`, 'POST');
          toast(`3D Sync: ${m.name} turned ${r.status ? 'ON' : 'OFF'}`);
        } catch (err) {
          toast(err.message);
        }
      },
    });

    if ($('#dashAddPond')) $('#dashAddPond').onclick = () => showPondModal(null);
    $('#dashLogWater').onclick = () => showWaterLogModal(state.selectedPondId);
    if ($('#go3dBtn')) $('#go3dBtn').onclick = () => navigate('farm3d');
    $('#goAiBtn').onclick = () => navigate('ai');
    $('#viewAllAct').onclick = showAllActivityModal;

    $('#dashAiToggleBtn').onclick = async () => {
      try {
        const r = await api('/api/ai/autopilot', 'POST', {});
        toast(r.enabled ? 'AI Auto-Maintenance turned ON!' : 'AI Auto-Maintenance paused (Manual mode).');
      } catch (err) {
        toast(err.message);
      }
    };
    $('#dashAiSweepBtn').onclick = async () => {
      try {
        const r = await api('/api/ai/sweep', 'POST', {});
        toast(`AI completed farm inspection (${r.actions?.length || 0} action(s) logged).`);
      } catch (err) {
        toast(err.message);
      }
    };
    const dashStressBtn = $('#dashStressBtn');
    if (dashStressBtn) {
      dashStressBtn.onclick = async () => {
        if (!selPond) return toast('Create a pond first.');
        if (realTwin.frame && realTwin.ready) {
          postTwin({ type: 'aqua:stress' });
          return toast(aiOn ? 'Ammonia & low-oxygen spike injected into the 3D twin — AI Auto-Pilot is intervening!' : 'Ammonia & low-oxygen spike injected into the 3D twin (AI is OFF — watch the alarms).');
        }
        await api('/api/farm/action', 'POST', { pond_id: selPond.id, action: 'stress_test' });
        toast(aiOn ? `Simulated alert on ${selPond.name} — AI Auto-Pilot is intervening!` : `Simulated Low DO & NH3 alert on ${selPond.name}.`);
      };
    }

    const sceneExchBtn = $('#sceneExchBtn');
    if (sceneExchBtn && selPond) {
      sceneExchBtn.onclick = async () => {
        await api('/api/farm/action', 'POST', { pond_id: selPond.id, action: 'water_exchange' });
        toast(`3D Water Exchange activated on ${selPond.name}!`);
      };
    }
    const sceneFeedBtn = $('#sceneFeedBtn');
    if (sceneFeedBtn && selPond) {
      sceneFeedBtn.onclick = async () => {
        await api('/api/farm/action', 'POST', { pond_id: selPond.id, action: 'feed_pulse' });
        if (realTwin.frame && realTwin.frame.contentWindow) realTwin.frame.contentWindow.postMessage({ type: 'aqua:feed', kg: 5 }, '*');
        toast(`Dispensed Auto-Feeder ration in ${selPond.name}!`);
      };
    }
    const sceneRotBtn = $('#sceneRotBtn');
    if (sceneRotBtn) {
      sceneRotBtn.onclick = () => {
        const rot = state.sceneHandle?.toggleRotate();
        sceneRotBtn.textContent = rot ? '⏸ Stop Rot' : '↻ Rotate';
      };
    }

    const dashPondSel = $('#dashPondSel');
    if (dashPondSel) {
      dashPondSel.onchange = (e) => {
        state.selectedPondId = Number(e.target.value);
        renderActivePage();
      };
    }
    $$('.scene-mach button', root).forEach((btn) => {
      btn.onclick = async () => {
        try {
          const r = await api(`/api/machines/${btn.dataset.mid}/toggle`, 'POST');
          toast(`Dashboard ↔ 3D: Machine turned ${r.status ? 'ON' : 'OFF'}`);
        } catch (err) {
          toast(err.message);
        }
      };
    });
    $$('#perfTabs button', root).forEach((btn) => {
      btn.onclick = () => {
        state.perfTab = btn.dataset.tab;
        renderActivePage();
      };
    });
  }

  // 2. 3D FARM VIEW (Connected Blender GLB + Multi-Pond Twin + HD Renders + 2D Strata)
  function renderFarm3D(root) {
    state.view3dMode = 'real';
    const { snap } = state;
    const selPond = snap.ponds.find((p) => p.id === state.selectedPondId) || snap.ponds[0];
    const lr = selPond?.latestReading;
    const an = selPond?.analysis;
    const status = an?.waterEval?.status || 'Healthy';
    const aeratorOn = selPond ? (selPond.machines || []).some((m) => m.type === 'aerator' && m.status === 1) : true;
    const feederOn = selPond ? (selPond.machines || []).some((m) => m.type === 'feeder' && m.status === 1) : false;
    const pumpOn = selPond ? (selPond.machines || []).some((m) => m.type === 'pump' && m.status === 1) : false;
    const aiOn = Boolean(snap.aiState?.enabled ?? (snap.settings.ai_autopilot_enabled === '1'));

    const hdOptions = [
      { file: 'render_01_aerial.png', label: 'Aerial Overview' },
      { file: 'render_02_top_down.png', label: 'Top-Down Plan' },
      { file: 'render_03_underwater.png', label: 'Underwater View' },
      { file: 'render_04_equipment.png', label: 'Equipment Close-up' },
    ];

    root.innerHTML = `
      <div class="page-head">
        <div><h1>3D Farm View</h1><p>Connected to Blender 3D Digital Twin (<code>Digital_Aqua_Farm_Professional.glb</code>) &amp; HD Renders.</p></div>
        <div class="head-actions">
          <select class="select" id="pond3dSelect">
            ${snap.ponds.length
              ? snap.ponds.map((p) => `<option value="${p.id}" ${p.id === selPond?.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')
              : '<option value="">No ponds yet</option>'}
          </select>
          ${snap.ponds.length < 1 ? '<button class="btn btn-primary" id="addPond3d">+ Add Pond</button>' : ''}
        </div>
      </div>

      <div class="farm3d-grid">
        <div class="card scene-card full">
          <div class="scene-top-left">
            <h2>${esc(snap.settings.farm_name)} — Digital Twin</h2>
            <small id="glbStatusText">${state.view3dMode === 'real' ? 'Realistic Digital Twin · live-synced with Machine Control' : state.view3dMode === 'glb' ? 'Loading Blender GLB model...' : state.view3dMode === 'layout' ? 'Drag to orbit • Click pond pins' : state.view3dMode === 'hd' ? 'Blender Cycles/EEVEE Render' : '2D Water Depth Cross-Section'}</small>
          </div>
          <div class="scene-mode-bar">
            <button class="on" data-vmode="real">Realistic 3D Twin</button>
            <button id="realFullBtn" title="Full screen (Enter)">⛶ Full Screen · Enter</button>
          </div>

          ${state.view3dMode === 'real' ? `
            <div id="realHost" class="glb-host"></div>
          ` : state.view3dMode === 'glb' ? `
            <div id="glbHost" class="glb-host"></div>
            <div class="scene-toolbar">
              <button data-cam="aerial">Aerial</button>
              <button data-cam="top">Top</button>
              <button data-cam="underwater">Underwater</button>
              <button data-cam="equipment">Equipment</button>
              <button id="tRotate">↻ Rotate</button>
              <button id="tZoomIn">＋</button>
              <button id="tZoomOut">－</button>
              <button id="tReset">↺ Reset</button>
            </div>
          ` : state.view3dMode === 'layout' ? `
            <canvas id="full3dCanvas" class="scene-canvas"></canvas>
            <div class="scene-toolbar">
              <button id="tRotate">↻ Auto-Rotate</button>
              <button id="tZoomIn">＋ Zoom In</button>
              <button id="tZoomOut">－ Zoom Out</button>
              <button id="tMachines" class="on">⚙ Machines</button>
              <button id="tSimulate" class="on">🌊 Live Flow</button>
              <button id="tReset">↺ Reset</button>
            </div>
          ` : state.view3dMode === 'hd' ? `
            <img src="/twin-assets/${esc(state.hdRenderName)}" alt="Blender HD Render" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover">
            <div class="scene-toolbar">
              ${hdOptions.map((o) => `<button class="${state.hdRenderName === o.file ? 'on' : ''}" data-hd="${o.file}">${o.label}</button>`).join('')}
            </div>
          ` : `
            <canvas id="strataCanvas" class="scene-canvas"></canvas>
          `}
        </div>

        <div class="card">
          ${selPond ? `
            <div class="card-head">
              <h2>${esc(selPond.name)} Details</h2>
              <span class="status-pill ${statusClass(status)}">${esc(status)}</span>
            </div>
            <div class="wq-params">
              <div class="prow"><span>Species</span><b>${esc(selPond.species)}</b></div>
              <div class="prow"><span>Stocking</span><b>${selPond.stocking_count.toLocaleString()} PL</b></div>
              <div class="prow"><span>Avg Weight</span><b>${selPond.avg_weight_g} g (DOC ${an.docDays}d)</b></div>
              <div class="prow"><span>Survival Rate</span><b>${selPond.survival_rate}%</b></div>
              <div class="prow"><span>Standing Biomass</span><b>${an.biomassKg} kg</b></div>
              <div class="prow"><span>Temperature</span><b>${lr ? lr.temp_c + ' °C' : '-'}</b></div>
              <div class="prow"><span>Dissolved Oxygen</span><b>${lr ? lr.do_mg_l + ' mg/L' : '-'}</b></div>
              <div class="prow"><span>pH / Salinity</span><b>${lr ? `${lr.ph} / ${lr.salinity_ppt} ppt` : '-'}</b></div>
              <div class="prow"><span>NH3 (Ammonia)</span><b>${lr ? lr.nh3_mg_l + ' mg/L' : '-'}</b></div>
              <div class="prow"><span>Rec. Daily Feed</span><b>${an.recommendedDailyFeedKg} kg/day</b></div>
            </div>
            <div class="mt-12" style="display:flex;flex-wrap:wrap;gap:8px">
              <button class="btn btn-primary btn-sm" id="p3dLogWater">Log Water</button>
              <button class="btn btn-soft btn-sm" id="p3dSample">Log Sample</button>
              <button class="btn btn-outline btn-sm" id="p3dEdit">Edit Pond</button>
              <button class="btn btn-soft btn-sm" id="p3dExch">🌊 Water Exchange</button>
              <button class="btn btn-outline btn-sm" id="p3dFeed">🍤 Feed Pulse</button>
            </div>
            <div class="mt-12 ai-box ${aiOn ? 'hero ok' : ''}" style="display:flex;align-items:center;justify-content:space-between;gap:10px">
              <div>
                <b>AI Auto-Maintenance</b>
                <div class="muted">${aiOn ? 'Autonomous farm care active & synced' : 'Paused — manual control'}</div>
              </div>
              <button class="switch-pill ${aiOn ? 'on' : 'off'}" id="p3dAiToggle">${aiOn ? 'ON' : 'OFF'}</button>
            </div>
            <div class="mt-16">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
                <h2 style="font-size:14px">Pond Equipment (Synced ↔ Dashboard)</h2>
                ${(selPond.machines || []).length < 3 ? '<button class="btn btn-soft btn-sm" id="p3dSyncHw">+ Sync Suite</button>' : ''}
              </div>
              <div style="display:flex;flex-direction:column;gap:8px">
                ${(selPond.machines || []).map((m) => `
                  <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;border:1px solid var(--bd);border-radius:10px">
                    <div><b>${esc(m.name)}</b><div class="muted">${m.power_kw} kW • ${fmtDuration(m.runtime_seconds)}</div></div>
                    <button class="switch-pill ${m.status ? 'on' : 'off'}" data-mid="${m.id}">${m.status ? 'ON' : 'OFF'}</button>
                  </div>
                `).join('') || '<p class="muted">No equipment assigned yet.</p>'}
              </div>
            </div>
          ` : '<p class="muted">No ponds configured yet. Click <b>+ Add Pond</b> to link your pond data to the 3D Digital Twin.</p>'}
        </div>
      </div>
    `;

    $$('[data-vmode]', root).forEach((b) => {
      b.onclick = () => { state.view3dMode = b.dataset.vmode; renderActivePage(); };
    });

    if (state.view3dMode === 'real') {
      ensureRealTwin(selPond);
      $('#realFullBtn').onclick = toggleRealFull;
    } else if (state.view3dMode === 'glb') {
      const handle = AquaScene3D.mountGLB($('#glbHost'), {
        glbUrl: '/twin-assets/Digital_Aqua_Farm_Professional.glb',
        aeratorOn,
        feederOn,
        pumpOn,
        onLoaded: (clipCount) => {
          const st = $('#glbStatusText');
          if (st) st.textContent = `Blender GLB loaded (${clipCount} NLA clips synced to equipment)`;
        },
        onError: () => {
          state.view3dMode = 'layout';
          toast('Three.js GLB unavailable offline — switched to Interactive 3D Layout.');
          renderActivePage();
        },
      });
      if (handle) {
        state.sceneHandle = handle;
        $$('[data-cam]', root).forEach((b) => { b.onclick = () => handle.setCamera(b.dataset.cam); });
        $('#tRotate').onclick = (e) => e.currentTarget.classList.toggle('on', handle.toggleRotate());
        $('#tZoomIn').onclick = () => handle.zoomIn();
        $('#tZoomOut').onclick = () => handle.zoomOut();
        $('#tReset').onclick = () => handle.reset();
      } else {
        state.view3dMode = 'layout';
        renderActivePage();
        return;
      }
    } else if (state.view3dMode === 'layout') {
      state.sceneHandle = AquaScene3D.mount($('#full3dCanvas'), {
        compact: false,
        ponds: snap.ponds,
        selectedPondId: selPond?.id,
        aiAutopilotOn: aiOn,
        initialPose: state.cameraPose,
        onPoseChange: (pose) => { state.cameraPose = pose; },
        onSelectPond: (pid) => {
          state.selectedPondId = pid;
          renderActivePage();
        },
        onToggleMachine: async (mid, m) => {
          const r = await api(`/api/machines/${mid}/toggle`, 'POST');
          toast(`3D ↔ Dashboard: ${m.name} turned ${r.status ? 'ON' : 'OFF'}`);
        },
      });
      $('#tRotate').onclick = (e) => e.currentTarget.classList.toggle('on', state.sceneHandle.toggleRotate());
      $('#tZoomIn').onclick = () => state.sceneHandle.zoomIn();
      $('#tZoomOut').onclick = () => state.sceneHandle.zoomOut();
      $('#tMachines').onclick = (e) => e.currentTarget.classList.toggle('on', state.sceneHandle.toggleMachines());
      $('#tSimulate').onclick = (e) => e.currentTarget.classList.toggle('on', state.sceneHandle.toggleSimulate());
      $('#tReset').onclick = () => state.sceneHandle.reset();
    } else if (state.view3dMode === 'hd') {
      $$('[data-hd]', root).forEach((b) => {
        b.onclick = () => { state.hdRenderName = b.dataset.hd; renderActivePage(); };
      });
    } else {
      AquaScene3D.drawStrata($('#strataCanvas'), selPond);
    }

    $('#pond3dSelect').onchange = (e) => {
      if (!e.target.value) return;
      state.selectedPondId = Number(e.target.value);
      renderActivePage();
    };
    if ($('#addPond3d')) $('#addPond3d').onclick = () => showPondModal(null);
    if (selPond) {
      $('#p3dLogWater').onclick = () => showWaterLogModal(selPond.id);
      $('#p3dSample').onclick = () => showSampleModal(selPond.id);
      $('#p3dEdit').onclick = () => showPondModal(selPond);
      $('#p3dExch').onclick = async () => {
        await api('/api/farm/action', 'POST', { pond_id: selPond.id, action: 'water_exchange' });
        toast(`3D Water Exchange started on ${selPond.name}!`);
      };
      $('#p3dFeed').onclick = async () => {
        await api('/api/farm/action', 'POST', { pond_id: selPond.id, action: 'feed_pulse' });
        if (realTwin.frame && realTwin.frame.contentWindow) realTwin.frame.contentWindow.postMessage({ type: 'aqua:feed', kg: 5 }, '*');
        toast(`Feed ration dispensed in ${selPond.name}!`);
      };
      $('#p3dAiToggle').onclick = async () => {
        const r = await api('/api/ai/autopilot', 'POST', {});
        toast(r.enabled ? 'AI Auto-Maintenance ON!' : 'AI Auto-Maintenance OFF');
      };
      const syncHw = $('#p3dSyncHw');
      if (syncHw) {
        syncHw.onclick = async () => {
          await api('/api/farm/action', 'POST', { pond_id: selPond.id, action: 'provision_machines' });
          toast(`Synced full Aerator + Pump + Feeder suite for ${selPond.name}.`);
        };
      }
      $$('[data-mid]', root).forEach((b) => {
        b.onclick = async () => {
          const r = await api(`/api/machines/${b.dataset.mid}/toggle`, 'POST');
          toast(`Equipment turned ${r.status ? 'ON' : 'OFF'}`);
        };
      });
    }
  }

  // 3. WATER MONITORING
  function renderWaterMonitoring(root) {
    const { snap } = state;
    const th = snap.thresholds;
    const selPond = state.waterPondFilter === 'all' ? null : snap.ponds.find((p) => p.id === Number(state.waterPondFilter));
    const current = selPond?.latestReading || snap.summary.avgWater;
    const evalRes = selPond
      ? selPond.analysis.waterEval
      : {
          status: snap.summary.criticalCount ? 'Critical' : snap.summary.attentionCount ? 'Attention' : 'Healthy',
          issues: snap.ponds.flatMap((p) => p.analysis.waterEval.issues.map((i) => ({ ...i, label: `${p.name} ${i.label}` }))),
          recommendations: [...new Set(snap.ponds.flatMap((p) => p.analysis.waterEval.recommendations))],
        };

    const chartReadings = (selPond
      ? selPond.recentReadings
      : (snap.ponds[0]?.recentReadings || [])
    ).slice(-12);

    const visibleLogs = selPond
      ? snap.waterReadings.filter((r) => r.pond_id === selPond.id)
      : snap.waterReadings;

    const paramCards = [
      { label: 'Temp', val: `${current.temp_c}°C`, target: `${th.temp_min}–${th.temp_max}°C`, ok: current.temp_c >= th.temp_min && current.temp_c <= th.temp_max },
      { label: 'DO', val: `${current.do_mg_l} mg/L`, target: `>= ${th.do_min} mg/L`, ok: current.do_mg_l >= th.do_min },
      { label: 'pH', val: `${current.ph}`, target: `${th.ph_min}–${th.ph_max}`, ok: current.ph >= th.ph_min && current.ph <= th.ph_max },
      { label: 'Salinity', val: `${current.salinity_ppt} ppt`, target: `${th.salinity_min}–${th.salinity_max} ppt`, ok: current.salinity_ppt >= th.salinity_min && current.salinity_ppt <= th.salinity_max },
      { label: 'NH3', val: `${current.nh3_mg_l} mg/L`, target: `<= ${th.nh3_max} mg/L`, ok: current.nh3_mg_l <= th.nh3_max },
    ];

    root.innerHTML = `
      <div class="page-head">
        <div><h1>Water Monitoring</h1><p>Real-time &amp; manual probe readings evaluated against your pond thresholds.</p></div>
        <div class="head-actions">
          <select class="select" id="wmPondSel">
            <option value="all" ${state.waterPondFilter === 'all' ? 'selected' : ''}>All Ponds (Farm Avg)</option>
            ${snap.ponds.map((p) => `<option value="${p.id}" ${Number(state.waterPondFilter) === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
          </select>
          <button class="btn btn-outline" id="wmToggleSim">${snap.settings.telemetry_sim_enabled === '1' ? 'Pause Auto-Stream' : 'Enable Auto-Stream'}</button>
          <button class="btn btn-primary" id="wmAddBtn">+ Log Reading</button>
        </div>
      </div>

      <div class="grid g5">
        ${paramCards.map((c) => `
          <div class="card" style="border-top:4px solid ${c.ok ? '#22C78A' : '#EF4444'}">
            <small class="muted">${c.label}</small>
            <strong style="font-size:24px;display:block;margin:6px 0">${c.val}</strong>
            <span class="status-pill ${c.ok ? 'ok' : 'warn'}">${c.ok ? 'Safe' : 'Out of Range'} • ${c.target}</span>
          </div>
        `).join('')}
      </div>

      <div class="grid mt-16" style="grid-template-columns:1.6fr .9fr">
        <div class="card">
          <div class="card-head">
            <h2>Parameter History (${selPond ? esc(selPond.name) : esc(snap.ponds[0]?.name || 'Pond 1')})</h2>
            <div style="display:flex;gap:12px;font-size:12px">
              <span><span class="dot" style="background:#F5A623"></span> Temp (°C/3)</span>
              <span><span class="dot" style="background:#2196F3"></span> DO (mg/L)</span>
              <span><span class="dot" style="background:#22C78A"></span> pH</span>
              <span><span class="dot" style="background:#EF4444"></span> NH3 ×100</span>
            </div>
          </div>
          ${AquaCharts.multiLine([
            { name: 'Temp/3', color: '#F5A623', values: chartReadings.map((r) => Number((r.temp_c / 3).toFixed(2))) },
            { name: 'DO', color: '#2196F3', values: chartReadings.map((r) => r.do_mg_l) },
            { name: 'pH', color: '#22C78A', values: chartReadings.map((r) => r.ph) },
            { name: 'NH3×100', color: '#EF4444', values: chartReadings.map((r) => Number((r.nh3_mg_l * 100).toFixed(1))) },
          ], chartReadings.map((r) => fmtTimeShort(r.recorded_at)), { width: 580, height: 200, minY: 0 })}
        </div>

        <div class="card">
          <div class="card-head"><h2>Safety Status</h2><span class="status-pill ${statusClass(evalRes.status)}">${evalRes.status}</span></div>
          ${evalRes.issues.length === 0
            ? `<div class="good-banner">✓ All water parameters are inside configured safe limits.</div>`
            : `<div style="display:flex;flex-direction:column;gap:8px">
                ${evalRes.issues.map((i) => `<div class="ai-box" style="background:#FFF7E6"><b>${esc(i.label)}: ${i.value} ${esc(i.unit)}</b><div class="muted">Target: ${esc(i.target)} (${esc(i.severity)})</div></div>`).join('')}
              </div>`}
          <div class="mt-12">
            <b style="font-size:13px">Recommended Actions</b>
            <ul style="margin-top:8px;padding-left:18px;font-size:13px;display:flex;flex-direction:column;gap:6px">
              ${(evalRes.recommendations.length ? evalRes.recommendations : ['Continue routine morning & afternoon probe checks.']).map((rec) => `<li>${esc(rec)}</li>`).join('')}
            </ul>
          </div>
        </div>
      </div>

      <div class="card mt-16">
        <div class="card-head">
          <h2>Logged Water Readings (${visibleLogs.length})</h2>
          <a class="btn btn-soft btn-sm" href="/api/reports/export?type=water&format=csv" download>Export CSV</a>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Time</th><th>Pond</th><th>Temp</th><th>DO</th><th>pH</th><th>Salinity</th><th>NH3</th><th>TDS</th><th>Source</th><th></th></tr></thead>
            <tbody>
              ${visibleLogs.slice(0, 30).map((r) => {
                const p = snap.ponds.find((x) => x.id === r.pond_id);
                return `<tr>
                  <td>${esc(new Date(r.recorded_at).toLocaleString())}</td>
                  <td><b>${esc(p ? p.name : r.pond_id)}</b></td>
                  <td>${r.temp_c} °C</td>
                  <td style="color:${r.do_mg_l < th.do_min ? 'var(--rd);font-weight:700' : 'inherit'}">${r.do_mg_l} mg/L</td>
                  <td>${r.ph}</td>
                  <td>${r.salinity_ppt} ppt</td>
                  <td style="color:${r.nh3_mg_l > th.nh3_max ? 'var(--rd);font-weight:700' : 'inherit'}">${r.nh3_mg_l} mg/L</td>
                  <td>${r.tds_ppm} ppm</td>
                  <td><span class="tag ok">${esc(r.source)}</span></td>
                  <td><button class="btn btn-danger btn-sm" data-del-reading="${r.id}">Delete</button></td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    $('#wmPondSel').onchange = (e) => { state.waterPondFilter = e.target.value; renderActivePage(); };
    $('#wmAddBtn').onclick = () => showWaterLogModal(selPond?.id);
    $('#wmToggleSim').onclick = async () => {
      const next = snap.settings.telemetry_sim_enabled === '1' ? '0' : '1';
      await api('/api/settings', 'PUT', { telemetry_sim_enabled: next });
      toast(next === '1' ? 'Live telemetry stream enabled (updates every 10s)' : 'Live telemetry stream paused');
    };
    $$('[data-del-reading]', root).forEach((b) => {
      b.onclick = async () => {
        await api(`/api/water-readings/${b.dataset.delReading}`, 'DELETE');
        toast('Reading removed.');
      };
    });
  }

  // 4. AI INTELLIGENCE (SQLite Risk + Python Physics ODE 6h/14d Forecast + 24h What-If Sandbox)
  function renderAIIntelligence(root) {
    const { snap } = state;
    const selPond = snap.ponds.find((p) => p.id === state.selectedPondId) || snap.ponds[0];
    const an = selPond?.analysis;
    const pondSamples = snap.growthSamples.filter((g) => g.pond_id === selPond?.id);
    const allRecs = snap.ponds.flatMap((p) =>
      p.analysis.waterEval.recommendations.map((txt) => ({ pond: p, txt }))
    );
    const pyFc = state.pythonForecasts?.find((f) => f.pond_id === selPond?.id)?.insights || state.whatIfResult?.insights;
    const wi = state.whatIfResult?.scenario;

    root.innerHTML = `
      <div class="page-head">
        <div><h1>AI Intelligence &amp; What-If ODE Engine</h1><p>Bioenergetic growth projections, 6-hour hypoxia forecast, and 24-hour What-If scenario simulations.</p></div>
        <div class="head-actions">
          <select class="select" id="aiPondSel">
            ${snap.ponds.length
              ? snap.ponds.map((p) => `<option value="${p.id}" ${p.id === selPond?.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')
              : '<option value="">No ponds yet</option>'}
          </select>
          <button class="btn btn-soft" id="runPyForecastBtn">⚡ Run Bioenergetic Forecast</button>
          <span class="chip"><b>Last Updated</b>${esc(fmtTimeShort(snap.generatedAt))}</span>
        </div>
      </div>

      ${selPond ? `
      <div class="grid g2">
        <div class="card">
          <div class="card-head">
            <h2>Disease Risk Assessment — ${esc(selPond.name)}</h2>
            <span class="tag ${an.riskPct >= 28 ? 'crit' : an.riskPct >= 10 ? 'warn' : 'ok'}">${esc(an.riskLabel)}</span>
          </div>
          <div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap">
            <div style="padding:16px 22px;border-radius:14px;background:${an.riskPct >= 10 ? '#FFF7E6' : 'var(--lg)'}">
              <div style="font-size:34px;font-weight:800;color:${an.riskPct >= 28 ? 'var(--rd)' : an.riskPct >= 10 ? '#B45309' : 'var(--pd)'}">${an.riskPct}%</div>
              <div class="muted">Composite Stress Score</div>
            </div>
            <div style="flex:1">
              <b>Detected Factors:</b>
              <ul style="margin-top:6px;padding-left:18px;font-size:13px">
                ${(an.riskFactors.length ? an.riskFactors : ['Water parameters & tray feeding remain in optimal range.']).map((f) => `<li>${esc(f)}</li>`).join('')}
              </ul>
            </div>
          </div>
          ${pyFc ? `
            <div class="grid g3 mt-12">
              <div class="ai-box"><small class="muted">6h DO Forecast</small><b>${pyFc.predicted_do_in_6h} mg/L</b></div>
              <div class="ai-box"><small class="muted">14d Projected Weight</small><b>${pyFc.projected_weight_14d_g} g</b></div>
              <div class="ai-box"><small class="muted">ODE Feed Suggest</small><b>${pyFc.suggested_feed_today_kg} kg/d</b></div>
            </div>
          ` : '<p class="muted mt-12">Click <b>Run Bioenergetic Forecast</b> to compute Python 6-hour DO &amp; 14-day Von Bertalanffy growth prediction.</p>'}
        </div>

        <div class="card">
          <div class="card-head"><h2>24h What-If Simulation Sandbox (ODE Engine)</h2><span class="tag ok">digital-aqua-farm</span></div>
          <form id="whatIfForm" class="form-grid">
            <div class="field full">
              <label>Scenario Preset</label>
              <select id="wiPreset" class="select">
                <option value="AERATOR_3H">Stop Night Aeration for 3 Hours</option>
                <option value="AERATOR_6H">Power Outage: Stop Aeration for 6 Hours</option>
                <option value="FEED_30">Increase Feed Ration by +30%</option>
                <option value="HEAT_3C">Extreme Heatwave (+3.0 °C)</option>
                <option value="EXCHANGE_15">15% Fresh Water Exchange</option>
                <option value="CUSTOM">Custom Parameters</option>
              </select>
            </div>
            <div class="field"><label>Stop Aeration (hrs)</label><input name="stop_aeration_hours" id="wiAer" type="number" step="0.5" min="0" max="24" value="3"></div>
            <div class="field"><label>Feed Adjustment (%)</label><input name="feed_adjustment_pct" id="wiFeed" type="number" step="5" min="-50" max="100" value="0"></div>
            <div class="field"><label>Water Exchange (%)</label><input name="water_exchange_pct" id="wiExch" type="number" step="5" min="0" max="50" value="0"></div>
            <div class="field"><label>Temp Shift (°C)</label><input name="temperature_shift_c" id="wiTemp" type="number" step="0.5" min="-5" max="6" value="0"></div>
            <div class="field full">
              <button type="submit" class="btn btn-primary" id="runWhatIfBtn">🔬 Run 24h ODE Simulation</button>
            </div>
          </form>
          ${wi ? `
            <div class="good-banner ${wi.is_safe ? '' : 'crit'}" style="margin-top:12px">
              <b>${wi.is_safe ? '✓ SAFE SCENARIO' : '⚠ HIGH RISK SCENARIO'} (${esc(state.whatIfResult.pondName)})</b><br>
              Min DO: <b>${wi.projected_min_do} mg/L</b> • Max NH3: <b>${wi.projected_max_ammonia} mg/L</b> • Mortality Risk: <b>${wi.projected_mortality_risk_pct}%</b> • Net Impact: <b>${fmtMoney(wi.economic_impact_net_rs)}</b>
              <div style="margin-top:4px;font-weight:500">${esc(wi.recommended_action)}</div>
            </div>
          ` : ''}
        </div>
      </div>

      <div class="card mt-16">
        <div class="card-head"><h2>Growth &amp; Harvest Prediction</h2><span class="tag ok">FCR ${an.fcr || 'N/A'}</span></div>
        <div class="grid g3" style="margin-bottom:10px">
          <div class="ai-box"><small class="muted">Current Avg</small><b>${selPond.avg_weight_g} g</b></div>
          <div class="ai-box"><small class="muted">Target Harvest</small><b>${selPond.target_harvest_g} g</b></div>
          <div class="ai-box"><small class="muted">Est. Harvest</small><b>~${an.daysToHarvest} days</b></div>
        </div>
        ${AquaCharts.multiLine([
          { name: 'Actual Sampled (g)', color: '#0B8F63', values: pondSamples.map((s) => s.avg_weight_g) },
        ], pondSamples.map((s) => `W${s.week_num}`), { width: 640, height: 150, minY: 0 })}
      </div>
      ` : '<div class="card"><p class="muted">Add a pond first to run AI diagnostics and 24-hour What-If ODE simulations.</p></div>'}

      <div class="card mt-16">
        <div class="card-head"><h2>Actionable Recommendations</h2></div>
        ${allRecs.length === 0
          ? `<div class="good-banner">✓ No corrective actions required.</div>`
          : `<div style="display:flex;flex-direction:column;gap:8px">
              ${allRecs.map((item) => {
                const offAerator = item.pond.machines.find((m) => m.type === 'aerator' && m.status === 0);
                return `<div class="ai-box" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
                  <div><b>${esc(item.pond.name)}:</b> ${esc(item.txt)}</div>
                  ${offAerator ? `<button class="btn btn-primary btn-sm" data-start-m="${offAerator.id}">Start ${esc(offAerator.name)}</button>` : ''}
                </div>`;
              }).join('')}
            </div>`}
      </div>

      <div class="card mt-16">
        <div class="card-head"><h2>Pond-by-Pond AI Diagnostic Matrix</h2></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Pond</th><th>DOC</th><th>Biomass</th><th>FCR</th><th>ADG</th><th>Rec. Feed</th><th>Disease Risk</th><th>Est. Harvest</th><th>Status</th></tr></thead>
            <tbody>
              ${snap.ponds.map((p) => `<tr>
                <td><b>${esc(p.name)}</b></td>
                <td>${p.analysis.docDays}d</td>
                <td>${p.analysis.biomassKg} kg</td>
                <td>${p.analysis.fcr || '-'}</td>
                <td>${p.analysis.adgGPerDay} g/d</td>
                <td><b>${p.analysis.recommendedDailyFeedKg} kg/d</b> (${p.analysis.feedingRatePct}%)</td>
                <td><span class="tag ${p.analysis.riskPct >= 28 ? 'crit' : p.analysis.riskPct >= 10 ? 'warn' : 'ok'}">${p.analysis.riskPct}%</span></td>
                <td>~${p.analysis.daysToHarvest} days</td>
                <td><span class="status-pill ${statusClass(p.analysis.waterEval.status)}">${p.analysis.waterEval.status}</span></td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    $('#aiPondSel').onchange = (e) => {
      if (!e.target.value) return;
      state.selectedPondId = Number(e.target.value);
      renderActivePage();
    };

    const fcBtn = $('#runPyForecastBtn', root);
    if (fcBtn) {
      fcBtn.onclick = async () => {
        if (!snap.ponds.length) return toast('Add a pond first.');
        fcBtn.disabled = true;
        fcBtn.textContent = 'Running Python ODE...';
        try {
          const data = await api('/api/twin/forecast', 'POST', {});
          state.pythonForecasts = data.forecasts;
          toast('Bioenergetic forecast updated.');
          renderActivePage();
        } catch (err) {
          toast(err.message);
          fcBtn.disabled = false;
          fcBtn.textContent = '⚡ Run Bioenergetic Forecast';
        }
      };
    }

    const wiPreset = $('#wiPreset', root);
    if (wiPreset) {
      wiPreset.onchange = () => {
        const v = wiPreset.value;
        const map = {
          AERATOR_3H: [3, 0, 0, 0],
          AERATOR_6H: [6, 0, 0, 0],
          FEED_30: [0, 30, 0, 0],
          HEAT_3C: [0, 0, 0, 3],
          EXCHANGE_15: [0, 0, 15, 0],
        };
        if (map[v]) {
          $('#wiAer', root).value = map[v][0];
          $('#wiFeed', root).value = map[v][1];
          $('#wiExch', root).value = map[v][2];
          $('#wiTemp', root).value = map[v][3];
        }
      };
    }

    const whatIfForm = $('#whatIfForm', root);
    if (whatIfForm) {
      whatIfForm.onsubmit = async (e) => {
        e.preventDefault();
        const btn = $('#runWhatIfBtn', root);
        btn.disabled = true;
        btn.textContent = 'Simulating 24h ODE...';
        try {
          const payload = Object.fromEntries(new FormData(e.target).entries());
          payload.pond_id = selPond.id;
          state.whatIfResult = await api('/api/twin/what-if', 'POST', payload);
          toast('24h What-If ODE simulation complete.');
          renderActivePage();
        } catch (err) {
          toast(err.message);
          btn.disabled = false;
          btn.textContent = '🔬 Run 24h ODE Simulation';
        }
      };
    }

    $$('[data-start-m]', root).forEach((b) => {
      b.onclick = async () => {
        await api(`/api/machines/${b.dataset.startM}/toggle`, 'POST');
        toast('Aerator activated!');
      };
    });
  }

  // 5. FEED MANAGEMENT
  function renderFeedManagement(root) {
    const { snap } = state;
    const sum = snap.summary;
    const todayStr = new Date().toISOString().slice(0, 10);
    const totalStock = snap.feedInventory.reduce((a, i) => a + Number(i.stock_kg), 0);

    root.innerHTML = `
      <div class="page-head">
        <div><h1>Feed Management</h1><p>Biomass-calibrated feeding schedules, check-tray tracking, and feed stock inventory.</p></div>
        <div class="head-actions">
          <button class="btn btn-outline" id="restockBtn">+ Restock Feed</button>
          <button class="btn btn-soft" id="addFeedSchedBtn">+ Add Schedule</button>
          <button class="btn btn-primary" id="recordFeedBtn">+ Record Feeding</button>
        </div>
      </div>

      <div class="grid g3">
        <div class="card">
          <div class="card-head"><h2>Daily Feed Target</h2><span class="tag ok">Biomass-Based</span></div>
          <strong style="font-size:28px">${sum.recommendedDailyFeedKg} kg / day</strong>
          <p class="muted mt-12">7-Day Actual Consumed: <b>${sum.feed7dKg} kg</b> (${sum.feedDeltaPct >= 0 ? '+' : ''}${sum.feedDeltaPct}% vs prev week)</p>
        </div>
        <div class="card">
          <div class="card-head"><h2>Feed Stock Inventory</h2><span class="tag ${totalStock < 150 ? 'warn' : 'ok'}">${totalStock.toFixed(1)} kg total</span></div>
          <div style="display:flex;flex-direction:column;gap:6px">
            ${snap.feedInventory.map((i) => `<div style="display:flex;justify-content:space-between;font-size:13px"><span>${esc(i.feed_name)} (${i.protein_pct}%)</span><b>${i.stock_kg.toFixed(1)} kg</b></div>`).join('')}
          </div>
        </div>
        <div class="card">
          <div class="card-head"><h2>Feed Efficiency</h2></div>
          <strong style="font-size:28px">${sum.totalFeedCycleKg} kg</strong>
          <p class="muted mt-12">Total cycle feed across ${sum.totalPonds} ponds • ${Math.max(1, Math.round(totalStock / Math.max(1, sum.recommendedDailyFeedKg)))} days stock left</p>
        </div>
      </div>

      <div class="grid mt-16" style="grid-template-columns:1.35fr 1fr">
        <div class="card">
          <div class="card-head">
            <h2>Feed Consumption Trend (kg)</h2>
            <div style="display:flex;gap:12px;font-size:12px">
              <span><span class="dot" style="background:#22C78A"></span> This Week</span>
              <span><span class="dot" style="background:#2196F3"></span> Last Week</span>
            </div>
          </div>
          ${AquaCharts.groupedBars(snap.feedTrend, 'thisWeek', 'lastWeek', '#22C78A', '#2196F3', 'This Week', 'Last Week', '', ' kg')}
        </div>

        <div class="card">
          <div class="card-head"><h2>Feeding Schedule</h2></div>
          <div style="max-height:245px;overflow-y:auto;display:flex;flex-direction:column;gap:8px">
            ${snap.feedSchedules.map((fs) => {
              const pond = snap.ponds.find((p) => p.id === fs.pond_id);
              const mealKg = pond ? ((pond.analysis.recommendedDailyFeedKg * fs.percentage_of_daily) / 100).toFixed(1) : '10.0';
              const doneToday = fs.last_completed_date === todayStr;
              return `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border:1px solid var(--bd);border-radius:10px">
                <div><b>${esc(fs.pond_name)} • ${esc(fs.feed_time)}</b><div class="muted">${mealKg} kg (${fs.percentage_of_daily}%) • ${esc(fs.feed_type)}</div></div>
                <div style="display:flex;gap:6px">
                  <button class="btn btn-sm ${doneToday ? 'btn-soft' : 'btn-primary'}" data-complete-fs="${fs.id}">${doneToday ? '✓ Done' : 'Feed Now'}</button>
                  <button class="btn btn-sm btn-danger" data-del-fs="${fs.id}">✕</button>
                </div>
              </div>`;
            }).join('')}
          </div>
        </div>
      </div>

      <div class="card mt-16">
        <div class="card-head"><h2>Recent Feeding Logs</h2></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Time</th><th>Pond</th><th>Feed</th><th>Amount</th><th>Tray Leftover</th><th>Notes</th><th></th></tr></thead>
            <tbody>
              ${snap.feedLogs.slice(0, 25).map((l) => `<tr>
                <td>${esc(new Date(l.logged_at).toLocaleString())}</td>
                <td><b>${esc(l.pond_name)}</b></td>
                <td>${esc(l.feed_name)}</td>
                <td><b>${l.amount_kg} kg</b></td>
                <td><span class="tag ${l.tray_leftover_pct > 15 ? 'warn' : 'ok'}">${l.tray_leftover_pct}%</span></td>
                <td class="muted">${esc(l.notes)}</td>
                <td><button class="btn btn-danger btn-sm" data-del-fl="${l.id}">Delete</button></td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    $('#recordFeedBtn').onclick = () => showFeedLogModal();
    $('#restockBtn').onclick = () => {
      openModal('Restock Feed Inventory', `
        <form id="restockForm" class="form-grid">
          <div class="field"><label>Feed Name</label><input name="feed_name" value="Grower Crumble #3" required></div>
          <div class="field"><label>Type</label><select name="feed_type"><option>Starter</option><option selected>Grower</option><option>Finisher</option></select></div>
          <div class="field"><label>Quantity Added (kg)</label><input name="stock_kg" type="number" min="1" value="250" required></div>
          <div class="field"><label>Cost per kg (${esc(snap.settings.currency_symbol)})</label><input name="cost_per_kg" type="number" min="1" value="96" required></div>
          <div class="field full"><label><input type="checkbox" name="record_expense" checked> Automatically record purchase in Financial Ledger</label></div>
          <div class="field full" style="flex-direction:row;justify-content:flex-end;gap:10px">
            <button type="button" class="btn btn-outline" id="cancelBtn">Cancel</button>
            <button type="submit" class="btn btn-primary">Add Stock</button>
          </div>
        </form>
      `, (r) => {
        $('#cancelBtn', r).onclick = closeModal;
        $('#restockForm', r).onsubmit = async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const payload = Object.fromEntries(fd.entries());
          payload.record_expense = fd.has('record_expense');
          await api('/api/feed/inventory', 'POST', payload);
          closeModal();
          toast('Feed inventory updated.');
        };
      });
    };
    $('#addFeedSchedBtn').onclick = () => {
      openModal('Add Daily Feed Schedule', `
        <form id="fsForm" class="form-grid">
          <div class="field"><label>Pond</label><select name="pond_id">${snap.ponds.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
          <div class="field"><label>Feed Time</label><input name="feed_time" type="time" value="14:00" required></div>
          <div class="field"><label>% of Daily Ration</label><input name="percentage_of_daily" type="number" min="5" max="100" value="25" required></div>
          <div class="field"><label>Feed Type</label><select name="feed_type">${snap.feedInventory.map((i) => `<option value="${esc(i.feed_name)}">${esc(i.feed_name)}</option>`).join('')}</select></div>
          <div class="field full" style="flex-direction:row;justify-content:flex-end;gap:10px">
            <button type="button" class="btn btn-outline" id="cancelBtn">Cancel</button>
            <button type="submit" class="btn btn-primary">Save Schedule</button>
          </div>
        </form>
      `, (r) => {
        $('#cancelBtn', r).onclick = closeModal;
        $('#fsForm', r).onsubmit = async (e) => {
          e.preventDefault();
          await api('/api/feed/schedules', 'POST', Object.fromEntries(new FormData(e.target).entries()));
          closeModal();
          toast('Feeding schedule added.');
        };
      });
    };

    $$('[data-complete-fs]', root).forEach((b) => {
      b.onclick = async () => {
        await api(`/api/feed/schedules/${b.dataset.completeFs}/complete`, 'POST');
        toast('Scheduled feed logged & deducted from inventory.');
      };
    });
    $$('[data-del-fs]', root).forEach((b) => {
      b.onclick = async () => { await api(`/api/feed/schedules/${b.dataset.delFs}`, 'DELETE'); toast('Schedule deleted.'); };
    });
    $$('[data-del-fl]', root).forEach((b) => {
      b.onclick = async () => { await api(`/api/feed/logs/${b.dataset.delFl}`, 'DELETE'); toast('Feed log deleted.'); };
    });
  }

  // 6. MACHINE CONTROL
  function renderMachineControl(root) {
    const { snap } = state;
    const sum = snap.summary;
    const rate = Number(snap.settings.electricity_rate_kwh) || 7.5;
    const filteredMachines = state.machinePondFilter === 'all'
      ? snap.machines
      : snap.machines.filter((m) => m.pond_id === Number(state.machinePondFilter));

    const iconFor = (t) => ({ aerator: '🌀', pump: '💧', feeder: '🌾', valve: '🔧' }[t] || '⚙');

    root.innerHTML = `
      <div class="page-head">
        <div><h1>Machine Control</h1><p>Operate aerators, water pumps, feeders, and automated time schedules.</p></div>
        <div class="head-actions">
          <div class="chip"><b>${sum.activePowerKw} kW Active</b>${Number(sum.totalEnergyKwh).toFixed(1)} kWh used</div>
          <select class="select" id="mcPondFilter">
            <option value="all" ${state.machinePondFilter === 'all' ? 'selected' : ''}>All Ponds</option>
            ${snap.ponds.map((p) => `<option value="${p.id}" ${Number(state.machinePondFilter) === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
          </select>
          <button class="btn btn-soft" id="addSchedBtn">+ Set Schedule</button>
          <button class="btn btn-primary" id="addMachineBtn">+ Add Equipment</button>
        </div>
      </div>

      <div class="machine-grid">
        ${filteredMachines.map((m) => `
          <div class="card machine-card ${m.status ? 'on' : ''}">
            <div class="machine-icon">${iconFor(m.type)}</div>
            <b style="font-size:16px">${esc(m.name)}</b>
            <div class="muted">${esc(m.pond_name || 'Farm')} • ${m.power_kw} kW</div>
            <button class="switch-pill ${m.status ? 'on' : 'off'}" data-toggle-m="${m.id}">${m.status ? 'ON' : 'OFF'}</button>
            <div class="muted" style="font-size:12px">Runtime: <b>${fmtDuration(m.runtime_seconds)}</b> • ${Number(m.energy_kwh || 0).toFixed(2)} kWh</div>
            ${m.auto_rule ? `<span class="tag ok">${esc(m.auto_rule)}</span>` : ''}
          </div>
        `).join('')}
      </div>

      <div class="card mt-16">
        <div class="card-head">
          <h2>Control Schedules</h2>
          <span class="muted">Evaluated automatically by the server every 10 seconds</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Label</th><th>Equipment</th><th>Pond</th><th>Window</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              ${snap.machineSchedules.map((ms) => `<tr>
                <td><b>${esc(ms.label)}</b></td>
                <td>${esc(ms.machine_name)}</td>
                <td>${esc(ms.pond_name)}</td>
                <td>${esc(ms.start_time)} – ${esc(ms.end_time)}</td>
                <td><span class="tag ${ms.enabled ? 'ok' : 'warn'}">${ms.enabled ? 'Active' : 'Paused'}</span></td>
                <td style="display:flex;gap:6px">
                  <button class="btn btn-outline btn-sm" data-toggle-ms="${ms.id}">${ms.enabled ? 'Pause' : 'Enable'}</button>
                  <button class="btn btn-danger btn-sm" data-del-ms="${ms.id}">Delete</button>
                </td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    $('#mcPondFilter').onchange = (e) => { state.machinePondFilter = e.target.value; renderActivePage(); };
    $$('[data-toggle-m]', root).forEach((b) => {
      b.onclick = async () => {
        const r = await api(`/api/machines/${b.dataset.toggleM}/toggle`, 'POST');
        toast(`Equipment turned ${r.status ? 'ON' : 'OFF'}`);
      };
    });
    $$('[data-toggle-ms]', root).forEach((b) => {
      b.onclick = async () => { await api(`/api/machine-schedules/${b.dataset.toggleMs}`, 'PUT', {}); toast('Schedule updated.'); };
    });
    $$('[data-del-ms]', root).forEach((b) => {
      b.onclick = async () => { await api(`/api/machine-schedules/${b.dataset.delMs}`, 'DELETE'); toast('Schedule deleted.'); };
    });

    $('#addMachineBtn').onclick = () => {
      openModal('Add Farm Equipment', `
        <form id="mForm" class="form-grid">
          <div class="field"><label>Equipment Name</label><input name="name" placeholder="Aerator 5" required></div>
          <div class="field"><label>Pond</label><select name="pond_id">${snap.ponds.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
          <div class="field"><label>Type</label><select name="type"><option value="aerator">Aerator</option><option value="pump">Water Pump</option><option value="feeder">Auto Feeder</option><option value="valve">Inlet Valve</option></select></div>
          <div class="field"><label>Power (kW)</label><input name="power_kw" type="number" step="0.1" value="1.5" required></div>
          <div class="field full"><label>Automation Rule Note</label><input name="auto_rule" placeholder="Auto-ON if DO < 5.0"></div>
          <div class="field full" style="flex-direction:row;justify-content:flex-end;gap:10px">
            <button type="button" class="btn btn-outline" id="cancelBtn">Cancel</button>
            <button type="submit" class="btn btn-primary">Add Machine</button>
          </div>
        </form>
      `, (r) => {
        $('#cancelBtn', r).onclick = closeModal;
        $('#mForm', r).onsubmit = async (e) => {
          e.preventDefault();
          await api('/api/machines', 'POST', Object.fromEntries(new FormData(e.target).entries()));
          closeModal();
          toast('Equipment added.');
        };
      });
    };

    $('#addSchedBtn').onclick = () => {
      openModal('Add Automated Control Schedule', `
        <form id="msForm" class="form-grid">
          <div class="field full"><label>Schedule Label</label><input name="label" value="Evening Aeration Cycle" required></div>
          <div class="field full"><label>Equipment</label><select name="machine_id">${snap.machines.map((m) => `<option value="${m.id}">${esc(m.name)} (${esc(m.pond_name)})</option>`).join('')}</select></div>
          <div class="field"><label>Start Time</label><input name="start_time" type="time" value="18:00" required></div>
          <div class="field"><label>End Time</label><input name="end_time" type="time" value="22:00" required></div>
          <div class="field full" style="flex-direction:row;justify-content:flex-end;gap:10px">
            <button type="button" class="btn btn-outline" id="cancelBtn">Cancel</button>
            <button type="submit" class="btn btn-primary">Save Schedule</button>
          </div>
        </form>
      `, (r) => {
        $('#cancelBtn', r).onclick = closeModal;
        $('#msForm', r).onsubmit = async (e) => {
          e.preventDefault();
          await api('/api/machine-schedules', 'POST', Object.fromEntries(new FormData(e.target).entries()));
          closeModal();
          toast('Schedule saved.');
        };
      });
    };
  }

  // 7. PRODUCTION MANAGEMENT
  function renderProduction(root) {
    const { snap } = state;
    const sum = snap.summary;
    const selPond = snap.ponds.find((p) => p.id === state.selectedPondId) || snap.ponds[0];
    const samples = snap.growthSamples.filter((g) => g.pond_id === selPond?.id);

    root.innerHTML = `
      <div class="page-head">
        <div><h1>Production Management</h1><p>Track stocking, weekly cast-net sampling, biomass growth, and harvests.</p></div>
        <div class="head-actions">
          <button class="btn btn-outline" id="prodRestockBtn">+ Restock Pond</button>
          <button class="btn btn-soft" id="prodSampleBtn">+ Log Sample</button>
          <button class="btn btn-primary" id="prodHarvestBtn">+ Record Harvest</button>
        </div>
      </div>

      <div class="grid g4">
        <div class="card"><small class="muted">Active Stocking</small><strong style="font-size:24px;display:block;margin-top:4px">${sum.totalStocking.toLocaleString()}</strong><span class="up">Est. Live: ${sum.totalLiveCount.toLocaleString()}</span></div>
        <div class="card"><small class="muted">Weighted Avg Weight</small><strong style="font-size:24px;display:block;margin-top:4px">${sum.avgWeightG} g</strong><span class="up">Target: ${selPond?.target_harvest_g || 22} g</span></div>
        <div class="card"><small class="muted">Survival Rate</small><strong style="font-size:24px;display:block;margin-top:4px">${sum.survivalRate}%</strong><span class="up">Biomass: ${sum.standingBiomassKg} kg</span></div>
        <div class="card"><small class="muted">Expected Harvest</small><strong style="font-size:24px;display:block;margin-top:4px">~${sum.soonestHarvestDays} Days</strong><span class="up">Harvested: ${sum.harvestedKg} kg</span></div>
      </div>

      <div class="card mt-16">
        <div class="card-head">
          <h2>Growth Trajectory — ${selPond ? esc(selPond.name) : ''}</h2>
          <select class="select" id="prodPondSel">
            ${snap.ponds.map((p) => `<option value="${p.id}" ${p.id === selPond?.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
          </select>
        </div>
        ${AquaCharts.multiLine([
          { name: 'Actual Avg Weight (g)', color: '#0B8F63', values: samples.map((s) => s.avg_weight_g) },
          { name: 'Target Benchmark (g)', color: '#2196F3', values: samples.map((s) => Number((s.week_num * 2.2).toFixed(1))) },
        ], samples.map((s) => `Week ${s.week_num}`), { width: 700, height: 190, minY: 0 })}
      </div>

      <div class="card mt-16">
        <div class="card-head"><h2>Active Pond Batches</h2></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Pond</th><th>Stocked Date</th><th>DOC</th><th>Stocking</th><th>Avg Weight</th><th>Survival</th><th>Biomass</th><th>FCR</th><th>Harvest Est.</th></tr></thead>
            <tbody>
              ${snap.ponds.map((p) => `<tr>
                <td><b>${esc(p.name)}</b></td>
                <td>${esc(p.stocked_date)}</td>
                <td>${p.analysis.docDays} d</td>
                <td>${p.stocking_count.toLocaleString()}</td>
                <td>${p.avg_weight_g} g</td>
                <td>${p.survival_rate}%</td>
                <td><b>${p.analysis.biomassKg} kg</b></td>
                <td>${p.analysis.fcr || '-'}</td>
                <td>~${p.analysis.daysToHarvest} days</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card mt-16">
        <div class="card-head"><h2>Recorded Harvests (${snap.harvests.length})</h2></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Date</th><th>Pond</th><th>Type</th><th>Weight</th><th>Buyer</th></tr></thead>
            <tbody>
              ${snap.harvests.map((h) => `<tr>
                <td>${esc(h.harvest_date)}</td>
                <td><b>${esc(h.pond_name)}</b></td>
                <td><span class="tag ok">${esc(h.harvest_type)}</span></td>
                <td><b>${h.weight_kg} kg</b></td>
                <td class="muted">${esc(h.buyer || '-')}</td>
              </tr>`).join('') || '<tr><td colspan="7" class="muted">No harvests recorded yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;

    $('#prodPondSel').onchange = (e) => { state.selectedPondId = Number(e.target.value); renderActivePage(); };
    $('#prodSampleBtn').onclick = () => showSampleModal(selPond?.id);
    $('#prodHarvestBtn').onclick = () => showHarvestModal(selPond?.id);
    $('#prodRestockBtn').onclick = () => {
      openModal('Restock Pond for New Crop', `
        <form id="restockPondForm" class="form-grid">
          <div class="field"><label>Pond</label><select name="pond_id">${snap.ponds.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
          <div class="field"><label>Stocked Date</label><input name="stocked_date" type="date" value="${new Date().toISOString().slice(0, 10)}" required></div>
          <div class="field"><label>Stocking Count (PL)</label><input name="stocking_count" type="number" value="40000" required></div>
          <div class="field"><label>Initial Avg Weight (g)</label><input name="avg_weight_g" type="number" step="0.01" value="0.05" required></div>
          <div class="field"><label>Seed Cost (${esc(snap.settings.currency_symbol)})</label><input name="seed_cost" type="number" value="14000"></div>
          <div class="field"><label>Species</label><input name="species" value="${esc(snap.settings.species)}"></div>
          <div class="field full" style="flex-direction:row;justify-content:flex-end;gap:10px">
            <button type="button" class="btn btn-outline" id="cancelBtn">Cancel</button>
            <button type="submit" class="btn btn-primary">Restock Pond</button>
          </div>
        </form>
      `, (r) => {
        $('#cancelBtn', r).onclick = closeModal;
        $('#restockPondForm', r).onsubmit = async (e) => {
          e.preventDefault();
          await api('/api/production/restock', 'POST', Object.fromEntries(new FormData(e.target).entries()));
          closeModal();
          toast('Pond restocked for new cycle.');
        };
      });
    };
  }

  // 8. FINANCIAL ANALYTICS
  function renderFinancials(root) {
    const { snap } = state;
    const sum = snap.summary;
    const sym = snap.settings.currency_symbol;
    const margin = sum.totalRevenue > 0 ? Math.round((sum.netProfit / sum.totalRevenue) * 100) : 0;

    // Expense breakdown by category
    const expMap = {};
    snap.transactions.filter((t) => t.type === 'Expense').forEach((t) => {
      expMap[t.category] = (expMap[t.category] || 0) + Number(t.amount);
    });
    const expCats = Object.entries(expMap).sort((a, b) => b[1] - a[1]);

    const visibleTx = state.finFilter === 'all'
      ? snap.transactions
      : snap.transactions.filter((t) => t.type === state.finFilter);

    root.innerHTML = `
      <div class="page-head">
        <div><h1>Financial Analytics</h1><p>Track farm revenue, feed/power/seed expenses, and real cycle profitability.</p></div>
        <div class="head-actions">
          <select class="select" id="finFilter">
            <option value="all" ${state.finFilter === 'all' ? 'selected' : ''}>All Transactions</option>
            <option value="Revenue" ${state.finFilter === 'Revenue' ? 'selected' : ''}>Revenue Only</option>
            <option value="Expense" ${state.finFilter === 'Expense' ? 'selected' : ''}>Expenses Only</option>
          </select>
          <button class="btn btn-primary" id="addTxBtn">+ Add Transaction</button>
        </div>
      </div>

      <div class="grid g3">
        <div class="card"><small class="muted">Realized Revenue</small><strong style="font-size:26px;display:block;margin:6px 0;color:#0B8F63">${fmtMoney(sum.totalRevenue)}</strong><span class="up">Proj. Standing Biomass: +${fmtMoney(sum.projectedHarvestRevenue)}</span></div>
        <div class="card"><small class="muted">Total Expenses</small><strong style="font-size:26px;display:block;margin:6px 0;color:#EF4444">${fmtMoney(sum.totalExpenses)}</strong><span class="neu">Cost / kg: ${fmtMoney(sum.totalExpenses / Math.max(1, sum.totalProductionKg))}</span></div>
        <div class="card"><small class="muted">Net Cash Profit</small><strong style="font-size:26px;display:block;margin:6px 0">${fmtMoney(sum.netProfit)}</strong><span class="${sum.netProfit >= 0 ? 'up' : 'dn'}">Margin: ${margin}% • Est. Cycle: ${fmtMoney(sum.estimatedCycleProfit)}</span></div>
      </div>

      <div class="grid mt-16" style="grid-template-columns:1.4fr 1fr">
        <div class="card">
          <div class="card-head">
            <h2>Revenue vs Expenses (Last 4 Weeks)</h2>
            <div style="display:flex;gap:12px;font-size:12px">
              <span><span class="dot" style="background:#22C78A"></span> Revenue</span>
              <span><span class="dot" style="background:#F5A623"></span> Expenses</span>
            </div>
          </div>
          ${AquaCharts.groupedBars(snap.financialWeeks, 'revenue', 'expenses', '#22C78A', '#F5A623', 'Revenue', 'Expenses', sym)}
        </div>

        <div class="card">
          <div class="card-head"><h2>Expense Breakdown</h2></div>
          <div style="display:flex;flex-direction:column;gap:10px">
            ${expCats.map(([cat, amt]) => {
              const pct = sum.totalExpenses > 0 ? Math.round((amt / sum.totalExpenses) * 100) : 0;
              return `<div>
                <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px"><span>${esc(cat)}</span><b>${fmtMoney(amt)} (${pct}%)</b></div>
                <div style="height:8px;background:#EEF3F0;border-radius:99px;overflow:hidden"><div style="width:${pct}%;height:100%;background:var(--sg);border-radius:99px"></div></div>
              </div>`;
            }).join('') || '<p class="muted">No expenses logged yet.</p>'}
          </div>
        </div>
      </div>

      <div class="card mt-16">
        <div class="card-head"><h2>Financial Ledger (${visibleTx.length})</h2></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Description</th><th>Pond</th><th>Amount</th><th></th></tr></thead>
            <tbody>
              ${visibleTx.map((t) => `<tr>
                <td>${esc(t.tx_date)}</td>
                <td><span class="tag ${t.type === 'Revenue' ? 'ok' : 'warn'}">${esc(t.type)}</span></td>
                <td>${esc(t.category)}</td>
                <td>${esc(t.description)}</td>
                <td class="muted">${esc(t.pond_name || 'Farm-wide')}</td>
                <td style="font-weight:700;color:${t.type === 'Revenue' ? 'var(--sg)' : 'var(--rd)'}">${t.type === 'Revenue' ? '+' : '-'}${fmtMoney(t.amount)}</td>
                <td><button class="btn btn-danger btn-sm" data-del-tx="${t.id}">Delete</button></td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    $('#finFilter').onchange = (e) => { state.finFilter = e.target.value; renderActivePage(); };
    $('#addTxBtn').onclick = () => {
      openModal('Add Financial Transaction', `
        <form id="txForm" class="form-grid">
          <div class="field"><label>Type</label><select name="type"><option value="Expense">Expense</option><option value="Revenue">Revenue</option></select></div>
          <div class="field"><label>Category</label><select name="category"><option>Feed</option><option>Seed / PL</option><option>Electricity &amp; Fuel</option><option>Probiotics &amp; Minerals</option><option>Labor</option><option>Maintenance</option><option>Harvest Sale</option><option>Other</option></select></div>
          <div class="field"><label>Amount (${esc(sym)})</label><input name="amount" type="number" min="1" required></div>
          <div class="field"><label>Date</label><input name="tx_date" type="date" value="${new Date().toISOString().slice(0, 10)}" required></div>
          <div class="field"><label>Pond (Optional)</label><select name="pond_id"><option value="">Farm-wide</option>${snap.ponds.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
          <div class="field"><label>Description</label><input name="description" placeholder="Invoice or receipt note" required></div>
          <div class="field full" style="flex-direction:row;justify-content:flex-end;gap:10px">
            <button type="button" class="btn btn-outline" id="cancelBtn">Cancel</button>
            <button type="submit" class="btn btn-primary">Save Entry</button>
          </div>
        </form>
      `, (r) => {
        $('#cancelBtn', r).onclick = closeModal;
        $('#txForm', r).onsubmit = async (e) => {
          e.preventDefault();
          await api('/api/financials', 'POST', Object.fromEntries(new FormData(e.target).entries()));
          closeModal();
          toast('Transaction added to ledger.');
        };
      });
    };
    $$('[data-del-tx]', root).forEach((b) => {
      b.onclick = async () => { await api(`/api/financials/${b.dataset.delTx}`, 'DELETE'); toast('Transaction removed.'); };
    });
  }

  // 9. REPORTS
  function renderReports(root) {
    const tiles = [
      { type: 'daily', title: 'Daily Report', icon: '📅', desc: 'Today’s pond status, DO/pH & biomass' },
      { type: 'weekly', title: 'Weekly Report', icon: '📊', desc: '7-day biomass & harvest outlook' },
      { type: 'monthly', title: 'Monthly Report', icon: '📈', desc: 'Cycle overview & pond metrics' },
      { type: 'water', title: 'Water Quality', icon: '💧', desc: 'Full sensor & manual probe logs' },
      { type: 'feed', title: 'Feed Report', icon: '🌾', desc: 'Rations dispensed & tray check log' },
      { type: 'production', title: 'Production', icon: '🦐', desc: 'Stocking, survival, FCR & biomass' },
      { type: 'ai', title: 'AI Alerts', icon: '🔔', desc: 'Disease risk & stress factors' },
    ];

    root.innerHTML = `
      <div class="page-head">
        <div><h1>Reports</h1><p>Generate real farm reports from your live database — preview, export CSV/JSON, or print PDF.</p></div>
        <div class="head-actions">
          <button class="btn btn-primary" id="printReportBtn">🖨 Print / Save PDF</button>
        </div>
      </div>

      <div class="grid g4">
        ${tiles.map((t) => `
          <div class="card report-tile" data-rtype="${t.type}">
            <div class="report-icon">${t.icon}</div>
            <b>${t.title}</b>
            <span class="muted">${t.desc}</span>
            <div style="display:flex;gap:6px;margin-top:4px">
              <span class="btn btn-soft btn-sm">Preview</span>
              <a class="btn btn-outline btn-sm" href="/api/reports/export?type=${t.type}&format=csv" download onclick="event.stopPropagation()">CSV</a>
            </div>
          </div>
        `).join('')}
      </div>

      <div class="card mt-16" id="reportPreviewBox">
        ${state.reportPreview
          ? `<div class="card-head">
              <h2>${esc(state.reportPreview.title)}</h2>
              <div style="display:flex;gap:8px">
                <a class="btn btn-soft btn-sm" href="/api/reports/export?type=${esc(state.reportPreview.type)}&format=csv" download>Download CSV</a>
                <a class="btn btn-outline btn-sm" href="/api/reports/export?type=${esc(state.reportPreview.type)}&format=json" download>Download JSON</a>
              </div>
            </div>
            <div class="table-wrap">
              <table>
                <thead><tr>${state.reportPreview.headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
                <tbody>
                  ${state.reportPreview.rows.slice(0, 50).map((row) => `<tr>${row.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}
                </tbody>
              </table>
            </div>`
          : '<p class="muted" style="text-align:center;padding:24px">Click any report card above to preview live rows and export CSV/JSON.</p>'}
      </div>
    `;

    $('#printReportBtn').onclick = () => window.print();
    $$('[data-rtype]', root).forEach((el) => {
      el.onclick = async () => {
        const type = el.dataset.rtype;
        const data = await api(`/api/reports/preview?type=${type}`);
        state.reportPreview = { ...data, type };
        renderActivePage();
      };
    });
  }

  // 10. SETTINGS
  function renderSettings(root) {
    const { snap } = state;
    const s = snap.settings;
    const th = snap.thresholds;
    const tabs = [
      { id: 'profile', label: 'Farm Profile' },
      { id: 'ponds', label: 'Pond Settings' },
      { id: 'thresholds', label: 'Thresholds & Auto-Control' },
      { id: 'twin', label: 'Digital Twin Bridge' },
      { id: 'iot', label: 'IoT Sensor API' },
      { id: 'backup', label: 'Data & Backup' },
    ];

    let bodyHtml = '';
    if (state.settingsTab === 'profile') {
      bodyHtml = `
        <h2 style="margin-bottom:14px">Farm Profile</h2>
        <form id="profileForm" class="form-grid">
          <div class="field"><label>Farm Name</label><input name="farm_name" value="${esc(s.farm_name)}" required></div>
          <div class="field"><label>Owner Name</label><input name="owner_name" value="${esc(s.owner_name)}" required></div>
          <div class="field"><label>Owner Role</label><input name="owner_role" value="${esc(s.owner_role)}"></div>
          <div class="field"><label>Farm Size</label><input name="farm_size" value="${esc(s.farm_size)}"></div>
          <div class="field"><label>Primary Species</label><input name="species" value="${esc(s.species)}"></div>
          <div class="field"><label>Location</label><input name="location" value="${esc(s.location)}"></div>
          <div class="field"><label>Currency Symbol</label><input name="currency_symbol" value="${esc(s.currency_symbol)}"></div>
          <div class="field"><label>Market Price / kg</label><input name="market_price_per_kg" type="number" value="${esc(s.market_price_per_kg)}"></div>
          <div class="field"><label>Electricity Rate / kWh</label><input name="electricity_rate_kwh" type="number" step="0.1" value="${esc(s.electricity_rate_kwh)}"></div>
          <div class="field"><label>Local Weather (°C / Condition)</label><div style="display:flex;gap:8px"><input name="weather_temp_c" type="number" style="width:80px" value="${esc(s.weather_temp_c)}"><input name="weather_desc" value="${esc(s.weather_desc)}"></div></div>
          <div class="field full" style="flex-direction:row;justify-content:flex-end;margin-top:8px">
            <button type="submit" class="btn btn-primary">Save Changes</button>
          </div>
        </form>`;
    } else if (state.settingsTab === 'ponds') {
      bodyHtml = `
        <div class="card-head"><h2>Configured Ponds (${snap.ponds.length})</h2>${snap.ponds.length < 1 ? '<button class="btn btn-primary btn-sm" id="setAddPond">+ Add Pond</button>' : ''}</div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Name</th><th>Area</th><th>Species</th><th>Stocking</th><th>Target Harvest</th><th>Actions</th></tr></thead>
            <tbody>
              ${snap.ponds.map((p) => `<tr>
                <td><b>${esc(p.name)}</b></td>
                <td>${p.area_m2} m²</td>
                <td>${esc(p.species)}</td>
                <td>${p.stocking_count.toLocaleString()}</td>
                <td>${p.target_harvest_g} g</td>
                <td style="display:flex;gap:6px">
                  <button class="btn btn-outline btn-sm" data-edit-pond="${p.id}">Edit</button>
                  <button class="btn btn-danger btn-sm" data-del-pond="${p.id}">Delete</button>
                </td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>`;
    } else if (state.settingsTab === 'thresholds') {
      bodyHtml = `
        <h2 style="margin-bottom:14px">Water Thresholds &amp; Automation</h2>
        <form id="threshForm" class="form-grid">
          <div class="field"><label>pH Min</label><input name="ph_min" type="number" step="0.1" value="${th.ph_min}"></div>
          <div class="field"><label>pH Max</label><input name="ph_max" type="number" step="0.1" value="${th.ph_max}"></div>
          <div class="field"><label>DO Min (mg/L)</label><input name="do_min" type="number" step="0.1" value="${th.do_min}"></div>
          <div class="field"><label>DO Max (mg/L)</label><input name="do_max" type="number" step="0.1" value="${th.do_max}"></div>
          <div class="field"><label>Temp Min (°C)</label><input name="temp_min" type="number" step="0.5" value="${th.temp_min}"></div>
          <div class="field"><label>Temp Max (°C)</label><input name="temp_max" type="number" step="0.5" value="${th.temp_max}"></div>
          <div class="field"><label>Salinity Min (ppt)</label><input name="salinity_min" type="number" step="0.5" value="${th.salinity_min}"></div>
          <div class="field"><label>Salinity Max (ppt)</label><input name="salinity_max" type="number" step="0.5" value="${th.salinity_max}"></div>
          <div class="field"><label>Max Safe NH3 (mg/L)</label><input name="nh3_max" type="number" step="0.01" value="${th.nh3_max}"></div>
          <div class="field"><label>Automation</label>
            <label style="font-weight:500"><input type="checkbox" name="ai_autopilot_enabled" ${s.ai_autopilot_enabled === '1' ? 'checked' : ''}> Enable Full AI Farm Auto-Maintenance (Aerators, Pumps, Feeding)</label>
            <label style="font-weight:500"><input type="checkbox" name="auto_control_enabled" ${s.auto_control_enabled === '1' ? 'checked' : ''}> Auto-start Aerator if DO drops below Min</label>
            <label style="font-weight:500"><input type="checkbox" name="telemetry_sim_enabled" ${s.telemetry_sim_enabled === '1' ? 'checked' : ''}> Enable Live Telemetry Stream</label>
          </div>
          <div class="field full" style="flex-direction:row;justify-content:flex-end">
            <button type="submit" class="btn btn-primary">Save Thresholds</button>
          </div>
        </form>`;
    } else if (state.settingsTab === 'twin') {
      const ts = state.twinStatus;
      bodyHtml = `
        <div class="card-head">
          <h2>Connected Digital Twin (digital-aqua-farm)</h2>
          <button class="btn btn-soft btn-sm" id="refreshTwinBtn">↻ Check Connection</button>
        </div>
        <p class="muted">Linked workspace: <code>${esc(ts?.twinRoot || 'digital-aqua-farm')}</code></p>
        <div class="grid g3 mt-12">
          <div class="ai-box"><b>Blender 3D GLB</b><div class="mt-12"><span class="tag ${ts?.glbAvailable ? 'ok' : 'warn'}">${ts?.glbAvailable ? ts.glbFiles.length + ' GLB asset(s) linked' : 'Not checked'}</span></div></div>
          <div class="ai-box"><b>HD Renders</b><div class="mt-12"><span class="tag ${ts?.renders?.length ? 'ok' : 'warn'}">${ts?.renders?.length ? ts.renders.length + ' render(s) linked' : 'Not checked'}</span></div></div>
          <div class="ai-box"><b>Python ODE Engine</b><div class="mt-12"><span class="tag ${ts?.pythonEngineAvailable ? 'ok' : 'warn'}">${ts?.pythonEngineAvailable ? 'WhatIf + Bioenergetics Ready' : 'Not checked'}</span></div></div>
        </div>
        <form id="twinForm" class="form-grid mt-16">
          <div class="field"><label>FastAPI Digital Twin URL</label><input name="twin_api_url" value="${esc(s.twin_api_url || 'http://127.0.0.1:8000')}"></div>
          <div class="field"><label>FastAPI Live Server Status</label>
            <div style="padding:9px 11px;border:1px solid var(--bd);border-radius:10px;background:var(--bg)">
              ${ts?.fastApiReachable ? `<b style="color:var(--sg)">● Online (${ts.fastApiPondCount} pond(s) active)</b>` : `<span class="muted">Offline (run <code>python backend/run_server.py</code> in digital-aqua-farm to stream)</span>`}
            </div>
          </div>
          <div class="field full">
            <label><input type="checkbox" name="twin_sync_enabled" ${s.twin_sync_enabled === '1' ? 'checked' : ''}> Forward equipment ON/OFF commands to FastAPI Digital Twin when online</label>
          </div>
          <div class="field full" style="flex-direction:row;gap:10px;justify-content:flex-end;flex-wrap:wrap">
            <button type="button" class="btn btn-soft" id="syncFastApiBtn">Pull Live Ponds &amp; Telemetry from FastAPI</button>
            <button type="submit" class="btn btn-primary">Save Twin Settings</button>
          </div>
        </form>`;
    } else if (state.settingsTab === 'iot') {
      const origin = window.location.origin;
      const samplePondId = snap.ponds[0]?.id || 1;
      bodyHtml = `
        <h2 style="margin-bottom:10px">Real Hardware / IoT Sensor API</h2>
        <p class="muted">Point your ESP32, Arduino, LoRaWAN gateway, or Python probe script at this local endpoint to push live sensor readings directly into SQLite:</p>
        <div class="code-block mt-12">POST ${esc(origin)}/api/telemetry
Headers: Content-Type: application/json | X-API-Key: ${esc(s.sensor_api_key)}

{
  "pond_id": ${samplePondId},
  "temp_c": 28.6,
  "do_mg_l": 6.4,
  "ph": 7.6,
  "salinity_ppt": 12.5,
  "nh3_mg_l": 0.02,
  "source": "ESP32-Probe-1"
}</div>
        <div class="mt-12" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <button class="btn btn-primary" id="sendTestTelemetry">Send Test IoT Packet Now</button>
          <span class="muted">API Key: <code>${esc(s.sensor_api_key)}</code></span>
        </div>`;
    } else {
      bodyHtml = `
        <h2 style="margin-bottom:10px">Database Backup &amp; Workspace Reset</h2>
        <p class="muted">All data is stored persistently on disk in SQLite (<code>data/aquafarm.db</code>).</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px">
          <a class="btn btn-primary" href="/api/backup" download>Download Full JSON Backup</a>
          <button class="btn btn-danger" id="wipeEmptyBtn">Clear All Farm Data</button>
        </div>`;
    }

    root.innerHTML = `
      <div class="page-head"><div><h1>Settings</h1><p>Configure your farm profile, ponds, water safety thresholds, and sensor API.</p></div></div>
      <div class="settings-layout">
        <div class="card settings-nav">
          ${tabs.map((t) => `<button class="${state.settingsTab === t.id ? 'on' : ''}" data-stab="${t.id}">${t.label}</button>`).join('')}
        </div>
        <div class="card">${bodyHtml}</div>
      </div>
    `;

    $$('[data-stab]', root).forEach((b) => {
      b.onclick = async () => {
        state.settingsTab = b.dataset.stab;
        if (state.settingsTab === 'twin') {
          try { state.twinStatus = await api('/api/twin/status'); } catch {}
        }
        renderActivePage();
      };
    });

    const refreshTwinBtn = $('#refreshTwinBtn', root);
    if (refreshTwinBtn) {
      refreshTwinBtn.onclick = async () => {
        state.twinStatus = await api('/api/twin/status');
        renderActivePage();
        toast('Checked Digital Twin connection.');
      };
    }

    const twinForm = $('#twinForm', root);
    if (twinForm) {
      twinForm.onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const payload = Object.fromEntries(fd.entries());
        payload.twin_sync_enabled = fd.has('twin_sync_enabled') ? '1' : '0';
        await api('/api/settings', 'PUT', payload);
        state.twinStatus = await api('/api/twin/status');
        toast('Digital Twin settings saved.');
      };
    }

    const syncFastApiBtn = $('#syncFastApiBtn', root);
    if (syncFastApiBtn) {
      syncFastApiBtn.onclick = async () => {
        syncFastApiBtn.disabled = true;
        syncFastApiBtn.textContent = 'Syncing...';
        try {
          const urlVal = twinForm ? twinForm.querySelector('[name="twin_api_url"]').value : undefined;
          const res = await api('/api/twin/sync-fastapi', 'POST', { twin_api_url: urlVal });
          toast(`Synced ${res.synced} pond(s) from FastAPI Digital Twin!`);
        } catch (err) {
          toast('FastAPI server offline at ' + (s.twin_api_url || 'http://127.0.0.1:8000') + ' (' + err.message + ')');
          syncFastApiBtn.disabled = false;
          syncFastApiBtn.textContent = 'Pull Live Ponds & Telemetry from FastAPI';
        }
      };
    }

    const profileForm = $('#profileForm', root);
    if (profileForm) {
      profileForm.onsubmit = async (e) => {
        e.preventDefault();
        await api('/api/settings', 'PUT', Object.fromEntries(new FormData(e.target).entries()));
        toast('Farm profile saved.');
      };
    }

    const threshForm = $('#threshForm', root);
    if (threshForm) {
      threshForm.onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const payload = Object.fromEntries(fd.entries());
        payload.ai_autopilot_enabled = fd.has('ai_autopilot_enabled') ? '1' : '0';
        payload.auto_control_enabled = fd.has('auto_control_enabled') ? '1' : '0';
        payload.telemetry_sim_enabled = fd.has('telemetry_sim_enabled') ? '1' : '0';
        await api('/api/settings', 'PUT', payload);
        toast('Thresholds & automation settings saved.');
      };
    }

    const setAddPond = $('#setAddPond', root);
    if (setAddPond) setAddPond.onclick = () => showPondModal(null);
    $$('[data-edit-pond]', root).forEach((b) => {
      b.onclick = () => showPondModal(snap.ponds.find((p) => p.id === Number(b.dataset.editPond)));
    });
    $$('[data-del-pond]', root).forEach((b) => {
      b.onclick = async () => {
        await api(`/api/ponds/${b.dataset.delPond}`, 'DELETE');
        toast('Pond deleted.');
      };
    });

    const testBtn = $('#sendTestTelemetry', root);
    if (testBtn) {
      testBtn.onclick = async () => {
        const pId = snap.ponds[0]?.id;
        if (!pId) return toast('Create a pond first.');
        await api('/api/telemetry', 'POST', {
          api_key: s.sensor_api_key,
          pond_id: pId,
          temp_c: 28.5,
          do_mg_l: 6.7,
          ph: 7.6,
          salinity_ppt: 12.5,
          nh3_mg_l: 0.02,
          source: 'API Test Sensor',
        });
        toast('Test IoT packet ingested into SQLite!');
      };
    }

    const wipeBtn = $('#wipeEmptyBtn', root);
    if (wipeBtn) {
      wipeBtn.onclick = async () => {
        await api('/api/reset', 'POST', { mode: 'empty' });
        toast('Cleared all farm operational records.');
      };
    }
  }

  // ==================== GLOBAL SEARCH & NOTIFICATIONS ====================
  function setupGlobalUI() {
    $('#menuBtn').onclick = () => {
      $('#sidebar').classList.toggle('open');
      $('#backdrop').classList.toggle('show');
    };
    $('#backdrop').onclick = () => {
      $('#sidebar').classList.remove('open');
      $('#backdrop').classList.remove('show');
    };
    $('#modalClose').onclick = closeModal;
    $('#modalBackdrop').onclick = (e) => {
      if (e.target.id === 'modalBackdrop') closeModal();
    };
    $('#userBadge').onclick = (e) => {
      e.stopPropagation();
      const upop = $('#userPopover');
      const u = state.snap?.currentUser;
      upop.innerHTML = `
        <div style="padding:8px 10px;border-bottom:1px solid var(--bd);margin-bottom:6px">
          <b style="font-size:13px">${esc(u?.full_name || state.snap?.settings?.owner_name || 'Farm Owner')}</b>
          <div class="muted" style="font-size:12px">@${esc(u?.username || 'owner')} • ${esc(u?.email || '')}</div>
        </div>
        <button class="user-popover-item" id="popSettingsBtn">⚙ Farm Settings</button>
        <button class="user-popover-item danger" id="popLogoutBtn">↪ Sign Out</button>
      `;
      upop.hidden = !upop.hidden;
      $('#popSettingsBtn', upop).onclick = () => {
        upop.hidden = true;
        navigate('settings');
      };
      $('#popLogoutBtn', upop).onclick = async () => {
        await fetch('/api/auth/logout', { method: 'POST' });
        window.location.href = '/auth/login.html';
      };
    };

    $('#telemetryPill').onclick = async () => {
      if (!state.snap) return;
      const next = state.snap.settings.telemetry_sim_enabled === '1' ? '0' : '1';
      await api('/api/settings', 'PUT', { telemetry_sim_enabled: next });
      toast(next === '1' ? 'Live telemetry stream active' : 'Switched to manual/API DB mode');
    };

    const aiPilotPill = $('#aiPilotPill');
    if (aiPilotPill) {
      aiPilotPill.onclick = async () => {
        if (!state.snap) return;
        try {
          const r = await api('/api/ai/autopilot', 'POST', {});
          toast(r.enabled ? 'AI Auto-Maintenance ON — autonomous control active!' : 'AI Auto-Maintenance OFF — switched to manual control');
        } catch (err) {
          toast(err.message);
        }
      };
    }

    // Notifications popover
    $('#bellBtn').onclick = (e) => {
      e.stopPropagation();
      const pop = $('#notifPopover');
      const notifs = state.snap?.notifications || [];
      pop.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <b>Notifications (${notifs.length})</b>
          <button class="btn btn-soft btn-sm" id="markReadBtn">Mark all read</button>
        </div>
        <div style="max-height:280px;overflow-y:auto;display:flex;flex-direction:column;gap:8px">
          ${notifs.slice(0, 10).map((n) => `
            <div style="padding:8px 10px;border-radius:10px;background:${n.is_read ? '#F8FAFC' : '#FFF7E6'};border:1px solid var(--bd)">
              <b style="font-size:12.5px">${esc(n.title)}</b>
              <div class="muted" style="font-size:12px;margin-top:2px">${esc(n.message)}</div>
            </div>
          `).join('') || '<p class="muted">No notifications.</p>'}
        </div>
      `;
      pop.hidden = !pop.hidden;
      const mr = $('#markReadBtn', pop);
      if (mr) {
        mr.onclick = async () => {
          await api('/api/notifications/read', 'POST', {});
          pop.hidden = true;
        };
      }
    };
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.notif-wrap')) $('#notifPopover').hidden = true;
      if (!e.target.closest('.user-wrap')) $('#userPopover').hidden = true;
      if (!e.target.closest('.search-wrap')) $('#searchResults').hidden = true;
    });

    // Global Search (Ctrl+K)
    const searchInput = $('#globalSearch');
    const searchResults = $('#searchResults');
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInput.focus();
      }
    });
    searchInput.addEventListener('input', () => {
      const q = searchInput.value.trim().toLowerCase();
      if (!q || !state.snap) { searchResults.hidden = true; return; }
      const hits = [];
      state.snap.ponds.forEach((p) => {
        if (p.name.toLowerCase().includes(q) || p.species.toLowerCase().includes(q)) {
          hits.push({ title: `${p.name} — ${p.analysis.biomassKg} kg (${p.analysis.waterEval.status})`, cat: 'Pond', page: 'farm3d', pondId: p.id });
        }
      });
      state.snap.machines.forEach((m) => {
        if (m.name.toLowerCase().includes(q)) {
          hits.push({ title: `${m.name} (${m.pond_name}) — ${m.status ? 'ON' : 'OFF'}`, cat: 'Machine', page: 'machines' });
        }
      });
      state.snap.transactions.forEach((t) => {
        if (t.description.toLowerCase().includes(q) || t.category.toLowerCase().includes(q)) {
        }
      });
      PAGES.forEach((pg) => {
        if (pg.label.toLowerCase().includes(q)) {
          hits.push({ title: `Go to ${pg.label}`, cat: 'Page', page: pg.id });
        }
      });

      searchResults.innerHTML = hits.slice(0, 8).map((h, i) => `
        <button class="sr-item" data-sidx="${i}">
          <span>${esc(h.title)}</span>
          <span class="sr-cat">${esc(h.cat)}</span>
        </button>
      `).join('') || '<div class="muted" style="padding:10px">No matching records found.</div>';
      searchResults.hidden = false;

      $$('[data-sidx]', searchResults).forEach((btn) => {
        btn.onclick = () => {
          const item = hits[Number(btn.dataset.sidx)];
          if (item.pondId) state.selectedPondId = item.pondId;
          searchResults.hidden = true;
          searchInput.value = '';
          navigate(item.page);
        };
      });
    });

    // Live clock update on dashboard
    setInterval(() => {
      const c = $('#liveClock');
      if (c) c.textContent = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    }, 15000);
  }

  async function init() {
    buildNav();
    setupGlobalUI();
    try {
      const snap = await api('/api/bootstrap');
      applySnapshot(snap);

      // Connect real-time SSE stream with coalesced snapshot sync & auto-reconnect
      let refreshTimer = null;
      let refreshing = false;
      let refreshQueued = false;
      async function syncFromServer() {
        if (refreshing) {
          refreshQueued = true;
          return;
        }
        refreshing = true;
        try {
          const nextSnap = await api('/api/bootstrap');
          applySnapshot(nextSnap);
        } catch {}
        finally {
          refreshing = false;
          if (refreshQueued) {
            refreshQueued = false;
            setTimeout(syncFromServer, 200);
          }
        }
      }

      const es = new EventSource('/api/events');
      es.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'update' || (msg.type === 'tick' && msg.changed)) {
            clearTimeout(refreshTimer);
            refreshTimer = setTimeout(syncFromServer, 120);
          }
        } catch {}
      };
    } catch (err) {
      $('#pageRoot').innerHTML = `<div class="card"><h2>Backend Not Running</h2><p class="mt-12">Start the local server with <code>node server.js</code> or <code>start.bat</code> and open <code>http://localhost:3000</code>.</p><p class="muted mt-12">${esc(err.message)}</p></div>`;
    }
  }

  init();
})();

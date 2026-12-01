# Digital Aqua Farm – Smart Prawn Farming Using Digital Twin

> A research-grade, hardware-free digital twin platform for intensive shrimp aquaculture (*Litopenaeus vannamei* & *Penaeus monodon*).

---

## 🚀 Quick Start

### 1. Instant Interactive Web Dashboard (Zero Setup)
Simply open `frontend/index.html` in any web browser (Chrome, Edge, Safari, Firefox, or mobile browser):
* **Path**: `frontend/index.html`
* Runs standalone with client-side physics or connects to the Python backend automatically.

### 2. Python Research Backend (FastAPI + Simulation Engine)
```bash
cd backend
pip install -r requirements.txt
python run_server.py
```
* **API Documentation**: [http://localhost:8000/docs](http://localhost:8000/docs)
* **Live WebSocket Telemetry**: `ws://localhost:8000/ws/live`

---

## 🏗️ Architecture & Features

1. **Virtual IoT Simulation Layer**:
   - Numerical Ordinary Differential Equations (ODEs) for Dissolved Oxygen ($K_L a$, photosynthesis, benthic and shrimp respiration), Temperature, pH, and Nitrification (TAN and $\text{NO}_2^-$).
   - Virtual Actuators: Paddle-wheel aerators, automatic feeders, and water exchange pumps with power and feed cost tracking.
2. **Digital Twin Core**:
   - Synchronous state machine modeling 5 virtual ponds.
   - Dual-species support: Pacific White Shrimp (*L. vannamei*) and Black Tiger Shrimp (*P. monodon*).
3. **Hybrid Visualization**:
   - **3D WebGL (Three.js)**: Live rotating paddle-wheel aerators, procedural water waves, and swimming shrimp.
   - **2D Strata Depth Profile**: Visualizes dissolved oxygen and ammonia concentration gradients from surface to benthic sludge.
4. **AI & Analytics**:
   - 6-hour forward Dissolved Oxygen regression forecasting.
   - Multi-factor disease & anomaly risk scoring (hypoxia, thermal shock, ammonia gill stress).
   - Von Bertalanffy bioenergetic growth curves.
5. **What-If Scenario Sandbox**:
   - Run forward Monte-Carlo / ODE scenarios (e.g. stopping night aeration) to assess biological risk and net economic impact in ₹ before making live decisions.


---

## 🦐 3D Digital Twin Model Deliverables

### Production Assets
- **Master Blender File**: `Digital_Aqua_Farm_Professional.blend` (Clean, metric 1:1 scale, 12 master collections, AgX color management, Cycles + EEVEE shaders).
- **Production glTF/GLB Asset**: `Digital_Aqua_Farm_Professional.glb` (+Y Up, Applied Modifiers, Custom Properties in `extras`, 11 isolated NLA animation clips, 554 KB ultra-optimized web delivery).
- **Inspection Renders**: Located in `renders/`:
  - `render_01_aerial.png` (45° wide overview from South-East)
  - `render_02_top_down.png` (Orthographic engineering top-down plan)
  - `render_03_underwater.png` (Submerged view of *L. vannamei* benthic prawn clusters)
  - `render_04_equipment.png` (Mechanical inspection close-up of paddle aerator & auto feeder)

### Master Scene Hierarchy (12 Collections)
```text
Digital_Aqua_Farm_Professional/
├── 01_LAND (LAND_01: 70m x 50m, top Z = -1.20m)
├── 02_POND (POND_FLOOR, POND_EMBANKMENT, POND_WALKING_PATH, WATER_INLET_*, WATER_OUTLET_*)
├── 03_WATER (WATER_SURFACE, WATER_VOLUME)
├── 04_PRAWNS (PRAWN_SCALE_CONTROL, PRAWN_ARMATURE_ROOT, 15 instanced Litopenaeus vannamei)
├── 05_AERATORS (AERATOR_01_ROOT, AERATOR_02_ROOT, dual rotating 8-blade paddle shafts)
├── 06_FEEDER (FEEDER_01_ROOT, HOPPER, OUTLET, DISC, FEEDER_01_PELLETS)
├── 07_SENSORS (TEMP, DO, PH, SALINITY, AMMONIA, WATER_LEVEL with boom mounts and junction boxes)
├── 08_PUMP_HOUSE (PUMP_HOUSE_BUILDING, ROOF, DOOR, WATER_PUMP_UNIT, PLC_CONTROL_PANEL, PUMP_SUPPLY_PIPE)
├── 09_ENVIRONMENT (SECURITY_FENCE, ENTRANCE_GATE, MAINTENANCE_ROAD, 10 PALM_TREE_* units)
├── 10_CAMERAS (CAM_01_AERIAL, CAM_02_TOP, CAM_03_UNDERWATER, CAM_04_EQUIPMENT, CAM_05_WALKTHROUGH)
├── 11_LIGHTS (SUN_LIGHT: energy 3.5, 0.8° penumbra, tropical world background)
└── 12_FX (AERATOR_01/02_SPLASH, AERATOR_01/02_BUBBLES)
```

### Telemetry Data Contract & glTF `extras`
| Node Name | glTF `extras` Keys | Purpose / Units |
|---|---|---|
| `AERATOR_01_ROOT` | `is_running`, `rpm`, `motor_power_kw`, `simulation_id` | Actuator state (90 RPM, 1.5 kW, "AER_01") |
| `AERATOR_02_ROOT` | `is_running`, `rpm`, `motor_power_kw`, `simulation_id` | Actuator state (90 RPM, 1.5 kW, "AER_02") |
| `FEEDER_01_ROOT` | `feeder_status`, `feed_rate_kg_per_min`, `feeding_duration`, `simulation_id` | Feeder status ("OFF"/"FEEDING", 0.8 kg/min) |
| `DO_SENSOR_01` | `sensor_id`, `sensor_type`, `unit`, `depth_m`, `value`, `status`, `simulation_id` | Dissolved Oxygen telemetry (mg/L, depth -0.6m) |
| `TEMP_SENSOR_01` | `sensor_id`, `sensor_type`, `unit`, `depth_m`, `value`, `status`, `simulation_id` | Temperature telemetry (°C, depth -0.4m) |
| `PH_SENSOR_01` | `sensor_id`, `sensor_type`, `unit`, `depth_m`, `value`, `status`, `simulation_id` | pH telemetry (pH units, depth -0.5m) |
| `SALINITY_SENSOR_01` | `sensor_id`, `sensor_type`, `unit`, `depth_m`, `value`, `status`, `simulation_id` | Salinity telemetry (ppt, depth -0.5m) |
| `AMMONIA_SENSOR_01` | `sensor_id`, `sensor_type`, `unit`, `depth_m`, `value`, `status`, `simulation_id` | Ammonia TAN telemetry (mg/L, depth -0.8m) |
| `WATER_LEVEL_SENSOR_01`| `sensor_id`, `sensor_type`, `unit`, `depth_m`, `value`, `status`, `simulation_id` | Water depth telemetry (m, boom at +0.5m) |
| `WATER_SURFACE` | `current_water_level_m` | Dynamic water height reference |

### Independent NLA Animation Clips
1. `NLA_WATER_SURFACE`: 60-frame cyclic surface oscillation.
2. `NLA_AERATOR_01`: 20-frame continuous 90 RPM rotation around local Y.
3. `NLA_AERATOR_02`: 20-frame continuous 90 RPM rotation around local Y.
4. `NLA_SPLASH_01` & `NLA_SPLASH_02`: 20-frame churning surface froth and spray.
5. `NLA_BUBBLES_01` & `NLA_BUBBLES_02`: 30-frame buoyant aeration micro-bubble streams.
6. `NLA_PRAWN_SWIM`: 30-frame cyclic abdominal and tail kick skeletal undulation.
7. `NLA_PRAWN_FEED`: 90-frame biological foraging convergence towards feeder trajectory.
8. `NLA_FEEDER_01`: 10-frame high-speed centrifugal disc rotation.
9. `NLA_FEED_PARTICLES`: 30-frame continuous ballistic pellet stream projection.
10. `NLA_CAM_WALKTHROUGH`: 600-frame (20s) 360° perimeter orbit inspection path.

### Known Limitations & Integration Guidance
- **Static GLB Autonomy:** A standalone `.glb` file stores data, nodes, and clips, but contains no executable Python or state machine logic. Equipment activation must be controlled via the runtime host (`Three.js` via `mixer.clipAction()`, or `Blender Python` via automation scripts).
- **Scale Factor Notice:** Prawn instances sit under `PRAWN_SCALE_CONTROL` with a $4.0\times$ display scale so biological details remain visible from high aerial viewpoints. For 1:1 true physical scientific measurements, set `PRAWN_SCALE_CONTROL.scale = (1.0, 1.0, 1.0)`.

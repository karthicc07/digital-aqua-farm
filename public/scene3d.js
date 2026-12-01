/**
 * Interactive 3D Isometric/Perspective Canvas & GLB Digital Twin Renderer.
 * Bi-directionally synced with the dashboard:
 * - Renders ponds, water quality colors, prawns, paddlewheel aerators, pumps, feeders, and sensor buoys.
 * - Clicking pond pins selects the pond in Dashboard; clicking 3D equipment hotspots toggles machines in SQLite + Dashboard.
 */
window.AquaScene3D = (function () {
  function project(x, y, z, state, cx, cy) {
    const radY = (state.yaw * Math.PI) / 180;
    const radP = (state.pitch * Math.PI) / 180;

    const x1 = x * Math.cos(radY) - z * Math.sin(radY);
    const z1 = x * Math.sin(radY) + z * Math.cos(radY);

    const y2 = y * Math.cos(radP) - z1 * Math.sin(radP);
    const z2 = y * Math.sin(radP) + z1 * Math.cos(radP);

    const persp = 900 / (900 + z2 * 1.1);
    const scale = state.zoom * persp;
    return {
      sx: cx + x1 * scale,
      sy: cy - y2 * scale,
      depth: z2,
      scale,
    };
  }

  function poly(ctx, pts, fill, stroke, lineWidth = 1.2) {
    ctx.beginPath();
    pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.sx, p.sy) : ctx.lineTo(p.sx, p.sy)));
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }

  function drawBox(ctx, cx0, y0, cz0, w, h, d, colors, state, cx, cy) {
    const hw = w / 2;
    const hd = d / 2;
    const corners = [
      project(cx0 - hw, y0, cz0 - hd, state, cx, cy),
      project(cx0 + hw, y0, cz0 - hd, state, cx, cy),
      project(cx0 + hw, y0, cz0 + hd, state, cx, cy),
      project(cx0 - hw, y0, cz0 + hd, state, cx, cy),
      project(cx0 - hw, y0 + h, cz0 - hd, state, cx, cy),
      project(cx0 + hw, y0 + h, cz0 - hd, state, cx, cy),
      project(cx0 + hw, y0 + h, cz0 + hd, state, cx, cy),
      project(cx0 - hw, y0 + h, cz0 + hd, state, cx, cy),
    ];
    const faces = [
      { idx: [0, 1, 5, 4], color: colors.front },
      { idx: [1, 2, 6, 5], color: colors.side },
      { idx: [2, 3, 7, 6], color: colors.front },
      { idx: [3, 0, 4, 7], color: colors.side },
      { idx: [4, 5, 6, 7], color: colors.top },
    ];
    faces.sort((a, b) => {
      const da = a.idx.reduce((s, i) => s + corners[i].depth, 0) / 4;
      const db = b.idx.reduce((s, i) => s + corners[i].depth, 0) / 4;
      return db - da;
    });
    faces.forEach((f) => poly(ctx, f.idx.map((i) => corners[i]), f.color, colors.stroke || null, 0.8));
  }

  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  function mount(canvas, options = {}) {
    const ctx = canvas.getContext('2d');
    const pose = options.initialPose || {};
    const state = {
      yaw: pose.yaw ?? -32,
      pitch: pose.pitch ?? 34,
      zoom: pose.zoom ?? (options.compact ? 0.94 : 1.24),
      autoRotate: pose.autoRotate ?? false,
      showMachines: pose.showMachines ?? true,
      simulateFlow: pose.simulateFlow ?? true,
      aiAutopilotOn: Boolean(options.aiAutopilotOn),
      selectedPondId: options.selectedPondId || null,
      ponds: options.ponds || [],
      viewW: 600,
      viewH: 340,
      t: 0,
      pins: [],
      machineHotspots: [],
      hoverItem: null,
      mouseX: -100,
      mouseY: -100,
      dragging: false,
      lastX: 0,
      lastY: 0,
      moved: false,
    };

    let rafId = null;

    function notifyPose() {
      if (options.onPoseChange) {
        options.onPoseChange({
          yaw: state.yaw,
          pitch: state.pitch,
          zoom: state.zoom,
          autoRotate: state.autoRotate,
          showMachines: state.showMachines,
          simulateFlow: state.simulateFlow,
        });
      }
    }

    function resize() {
      const rect = canvas.parentElement.getBoundingClientRect();
      const vw = Math.max(300, Math.floor(rect.width || canvas.clientWidth || 600));
      const vh = Math.max(220, Math.floor(rect.height || canvas.clientHeight || 340));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      state.viewW = vw;
      state.viewH = vh;
      canvas.width = Math.floor(vw * dpr);
      canvas.height = Math.floor(vh * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function drawPrawn(px, py, scale, phase, stressed) {
      const s = Math.max(0.55, scale);
      ctx.save();
      ctx.translate(px, py);
      ctx.scale(s, s);
      const wiggle = Math.sin(phase) * (stressed ? 0.1 : 0.22);
      ctx.rotate(wiggle);
      ctx.strokeStyle = stressed ? '#FCA5A5' : '#FB923C';
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-4, 0);
      ctx.quadraticCurveTo(0, -2.5, 4, 0.5);
      ctx.stroke();
      ctx.fillStyle = stressed ? '#FDBA74' : '#F97316';
      ctx.beginPath();
      ctx.arc(3.5, 0.3, 1.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    function draw() {
      const w = state.viewW;
      const h = state.viewH;
      const cx = w * 0.48;
      const cy = h * 0.56;
      const fitScale = Math.max(0.58, Math.min(1.18, Math.min(w / 460, h / 320)));
      const savedZoom = state.zoom;
      state.zoom = savedZoom * fitScale;

      state.t += 0.045;
      if (state.autoRotate && !state.dragging) {
        state.yaw += 0.22;
      }

      // Rich sky & horizon terrain backdrop
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#6BC3E6');
      sky.addColorStop(0.36, '#C4ECE0');
      sky.addColorStop(0.42, '#6BAE5E');
      sky.addColorStop(1, '#3D7A44');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      // Terrain deck
      const gPts = [
        project(-295, -10, -225, state, cx, cy),
        project(295, -10, -225, state, cx, cy),
        project(295, -10, 225, state, cx, cy),
        project(-295, -10, 225, state, cx, cy),
      ];
      poly(ctx, gPts, '#6EAD5D', '#4A8C45', 1.4);

      // Central concrete service pathway
      const roadPts = [
        project(-280, -8, -14, state, cx, cy),
        project(280, -8, -14, state, cx, cy),
        project(280, -8, 14, state, cx, cy),
        project(-280, -8, 14, state, cx, cy),
      ];
      poly(ctx, roadPts, '#DDD5C0', '#BEB49B');

      // Solar control room & Bio-lab shed
      drawBox(ctx, -238, -8, -76, 56, 32, 46, { top: '#1D4ED8', front: '#F1F5F9', side: '#CBD5E1' }, state, cx, cy);
      drawBox(ctx, -238, -8, 72, 50, 24, 42, { top: '#059669', front: '#F8FAFC', side: '#CBD5E1' }, state, cx, cy);

      const ponds = state.ponds;
      const slots = ponds.length <= 1
        ? [{ x: 10, z: 0 }]
        : ponds.length === 2
          ? [{ x: -82, z: 0 }, { x: 96, z: 0 }]
          : ponds.length <= 4
            ? [{ x: -78, z: -76 }, { x: 94, z: -76 }, { x: -78, z: 76 }, { x: 94, z: 76 }]
            : [
                { x: -75, z: -92 },
                { x: 115, z: -92 },
                { x: -75, z: 92 },
                { x: 115, z: 92 },
                { x: 245, z: -92 },
                { x: 245, z: 92 },
              ];

      const pondDrawList = ponds.map((p, idx) => {
        const pos = slots[idx % slots.length];
        const centerProj = project(pos.x, 0, pos.z, state, cx, cy);
        return { pond: p, pos, depth: centerProj.depth, idx };
      });
      pondDrawList.sort((a, b) => b.depth - a.depth);

      state.pins = [];
      state.machineHotspots = [];

      pondDrawList.forEach(({ pond, pos }) => {
        const isSelected = pond.id === state.selectedPondId;
        const status = pond.analysis?.waterEval?.status || 'Healthy';
        const lr = pond.latestReading;

        // Earthen bund with bevel highlight
        drawBox(
          ctx,
          pos.x,
          -8,
          pos.z,
          164,
          14,
          132,
          {
            top: isSelected ? '#DFCFAF' : '#C9B796',
            front: '#9D8A6B',
            side: '#827053',
            stroke: isSelected ? '#22C78A' : null,
          },
          state,
          cx,
          cy
        );

        // Pond water surface
        const waterPts = [
          project(pos.x - 70, 6.4, pos.z - 54, state, cx, cy),
          project(pos.x + 70, 6.4, pos.z - 54, state, cx, cy),
          project(pos.x + 70, 6.4, pos.z + 54, state, cx, cy),
          project(pos.x - 70, 6.4, pos.z + 54, state, cx, cy),
        ];
        const waterColor = status === 'Critical'
          ? '#B45353'
          : status === 'Attention'
            ? '#22879D'
            : '#1497BD';
        poly(ctx, waterPts, waterColor, isSelected ? '#A7F3D0' : '#0E6B8A', isSelected ? 2.2 : 1.2);

        // Water sheen shimmer lines
        if (state.simulateFlow) {
          ctx.strokeStyle = 'rgba(255,255,255,0.16)';
          ctx.lineWidth = 1;
          for (let s = -2; s <= 2; s++) {
            const zOff = s * 18 + Math.sin(state.t + s) * 2.5;
            const pA = project(pos.x - 58, 6.5, pos.z + zOff, state, cx, cy);
            const pB = project(pos.x + 58, 6.5, pos.z + zOff, state, cx, cy);
            ctx.beginPath();
            ctx.moveTo(pA.sx, pA.sy);
            ctx.lineTo(pB.sx, pB.sy);
            ctx.stroke();
          }
        }

        // Stylized swimming prawns visible in water
        const prawnCount = options.compact ? 4 : 6;
        for (let pr = 0; pr < prawnCount; pr++) {
          const ang = state.t * 0.55 + pr * 1.3;
          const rx = pos.x + Math.cos(ang) * (24 + (pr % 3) * 14);
          const rz = pos.z + Math.sin(ang * 0.85) * (18 + (pr % 2) * 12);
          const pp = project(rx, 6.5, rz, state, cx, cy);
          drawPrawn(pp.sx, pp.sy, pp.scale, state.t * 3 + pr, status !== 'Healthy');
        }

        const machines = pond.machines || [];
        const aeratorM = machines.find((m) => m.type === 'aerator');
        const pumpM = machines.find((m) => m.type === 'pump');
        const feederM = machines.find((m) => m.type === 'feeder');

        const aeratorOn = Boolean(aeratorM && aeratorM.status === 1);
        const pumpOn = Boolean(pumpM && pumpM.status === 1);
        const feederOn = Boolean(feederM && feederM.status === 1);

        if (state.showMachines) {
          // 1. Paddlewheel Aerator in pond center
          const aCenter = project(pos.x, 9, pos.z, state, cx, cy);
          drawBox(
            ctx,
            pos.x,
            6.5,
            pos.z,
            28,
            8,
            16,
            { top: aeratorOn ? '#22C78A' : '#64748B', front: '#0F172A', side: '#334155' },
            state,
            cx,
            cy
          );
          if (aeratorOn && state.simulateFlow) {
            for (let ring = 0; ring < 3; ring++) {
              const phase = (state.t * 0.85 + ring * 0.33) % 1;
              const r = (10 + phase * 38) * aCenter.scale;
              ctx.beginPath();
              ctx.ellipse(aCenter.sx, aCenter.sy, r, r * 0.5, 0, 0, Math.PI * 2);
              ctx.strokeStyle = `rgba(224, 247, 255, ${(1 - phase) * 0.72})`;
              ctx.lineWidth = 2;
              ctx.stroke();
            }
          }
          if (aeratorM) {
            state.machineHotspots.push({
              machine: aeratorM,
              x: aCenter.sx - 18,
              y: aCenter.sy - 14,
              w: 36,
              h: 28,
              cx: aCenter.sx,
              cy: aCenter.sy,
            });
          }

          // 2. Water Pump + Pipe Intake on front-left embankment
          const pPos = project(pos.x - 58, 9, pos.z + 42, state, cx, cy);
          drawBox(
            ctx,
            pos.x - 58,
            6.5,
            pos.z + 42,
            16,
            11,
            16,
            { top: pumpOn ? '#06B6D4' : '#94A3B8', front: '#0F172A', side: '#1E293B' },
            state,
            cx,
            cy
          );
          if (pumpOn && state.simulateFlow) {
            const pPipe = project(pos.x - 42, 6.5, pos.z + 28, state, cx, cy);
            ctx.strokeStyle = '#67E8F9';
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            ctx.moveTo(pPos.sx, pPos.sy);
            ctx.lineTo(pPipe.sx, pPipe.sy);
            ctx.stroke();
            const pulseR = ((state.t * 18) % 16) + 5;
            ctx.beginPath();
            ctx.ellipse(pPipe.sx, pPipe.sy, pulseR * pPipe.scale, pulseR * 0.55 * pPipe.scale, 0, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(103, 232, 249, 0.75)';
            ctx.lineWidth = 1.8;
            ctx.stroke();
          }
          if (pumpM) {
            state.machineHotspots.push({
              machine: pumpM,
              x: pPos.sx - 14,
              y: pPos.sy - 14,
              w: 28,
              h: 28,
              cx: pPos.sx,
              cy: pPos.sy,
            });
          }

          // 3. Automatic Feeder on right edge
          const fCenter = project(pos.x + 48, 12, pos.z - 32, state, cx, cy);
          if (feederM) {
            drawBox(
              ctx,
              pos.x + 48,
              6.5,
              pos.z - 32,
              15,
              14,
              15,
              { top: feederOn ? '#F59E0B' : '#94A3B8', front: '#334155', side: '#1E293B' },
              state,
              cx,
              cy
            );
            if (feederOn && state.simulateFlow) {
              const fPos = project(pos.x + 34, 7.5, pos.z - 22, state, cx, cy);
              ctx.fillStyle = 'rgba(251, 191, 36, 0.92)';
              for (let d = 0; d < 5; d++) {
                const ang = state.t * 2.2 + d * 1.25;
                ctx.beginPath();
                ctx.arc(fPos.sx + Math.cos(ang) * 14, fPos.sy + Math.sin(ang) * 7, 2.4, 0, Math.PI * 2);
                ctx.fill();
              }
            }
            state.machineHotspots.push({
              machine: feederM,
              x: fCenter.sx - 14,
              y: fCenter.sy - 14,
              w: 28,
              h: 28,
              cx: fCenter.sx,
              cy: fCenter.sy,
            });
          }

          // 4. Water Quality Sensor Buoy
          const buoy = project(pos.x - 42, 8.5, pos.z - 34, state, cx, cy);
          ctx.fillStyle = '#FFFFFF';
          ctx.beginPath();
          ctx.arc(buoy.sx, buoy.sy, 4.2 * buoy.scale, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = status === 'Critical' ? '#EF4444' : status === 'Attention' ? '#F59E0B' : '#22C78A';
          ctx.beginPath();
          ctx.arc(buoy.sx, buoy.sy - 2 * buoy.scale, 2.5 * buoy.scale, 0, Math.PI * 2);
          ctx.fill();
        }

        // Hover ring on 3D machine hotspots
        state.machineHotspots.forEach((hs) => {
          if (state.hoverItem?.type === 'machine' && state.hoverItem.id === hs.machine.id) {
            ctx.beginPath();
            ctx.arc(hs.cx, hs.cy, 17, 0, Math.PI * 2);
            ctx.strokeStyle = '#FFFFFF';
            ctx.lineWidth = 2;
            ctx.stroke();
          }
        });

        // Floating Pond Label Pin
        const pinPos = project(pos.x, 34, pos.z, state, cx, cy);
        const badgeColor =
          status === 'Critical' ? '#EF4444' : status === 'Attention' ? '#F59E0B' : '#0B8F63';
        const pillW = options.compact ? 112 : 126;
        const pillH = options.compact ? 36 : 42;
        const px = pinPos.sx - pillW / 2;
        const py = pinPos.sy - pillH / 2;

        const basePos = project(pos.x, 7, pos.z, state, cx, cy);
        ctx.beginPath();
        ctx.moveTo(basePos.sx, basePos.sy);
        ctx.lineTo(pinPos.sx, pinPos.sy + pillH / 2);
        ctx.strokeStyle = 'rgba(255,255,255,.78)';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.fillStyle = isSelected ? '#064E3B' : 'rgba(255,255,255,0.96)';
        roundRect(ctx, px, py, pillW, pillH, 10);
        ctx.fill();
        ctx.strokeStyle = badgeColor;
        ctx.lineWidth = isSelected ? 2.5 : 1.7;
        ctx.stroke();

        ctx.fillStyle = isSelected ? '#FFFFFF' : '#172B35';
        ctx.font = '700 12px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(pond.name, pinPos.sx, py + 15);

        const subColor = isSelected
          ? (status === 'Critical' ? '#FCA5A5' : status === 'Attention' ? '#FDE68A' : '#A7F3D0')
          : badgeColor;
        ctx.fillStyle = subColor;
        ctx.font = '600 10.5px Inter, sans-serif';
        ctx.fillText(
          lr ? `DO ${lr.do_mg_l} • NH3 ${lr.nh3_mg_l}` : 'No telemetry yet',
          pinPos.sx,
          py + (options.compact ? 29 : 33)
        );

        state.pins.push({ pondId: pond.id, x: px, y: py, w: pillW, h: pillH });
      });

      // Perimeter trees
      const treeCoords = [
        [-232, -186], [-120, -196], [10, -196], [160, -196],
        [-232, 186], [40, 196], [220, 186],
      ];
      treeCoords.forEach(([tx, tz]) => {
        const tp = project(tx, 10, tz, state, cx, cy);
        ctx.fillStyle = '#387638';
        ctx.beginPath();
        ctx.arc(tp.sx, tp.sy, 11 * tp.scale, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#5CA456';
        ctx.beginPath();
        ctx.arc(tp.sx - 2, tp.sy - 3, 7.5 * tp.scale, 0, Math.PI * 2);
        ctx.fill();
      });

      // Empty state message if farm has 0 ponds yet
      if (ponds.length === 0) {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
        roundRect(ctx, cx - 135, cy - 28, 270, 56, 14);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '700 13px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Add a Pond to Spawn Your 3D Farm', cx, cy - 3);
        ctx.fillStyle = '#A7F3D0';
        ctx.font = '500 11.5px Inter, sans-serif';
        ctx.fillText('Live equipment & AI telemetry sync automatically', cx, cy + 16);
      }

      // AI Auto-Pilot floating HUD status strip in clear upper-left sky zone
      if (state.aiAutopilotOn && ponds.length > 0) {
        const bw = 166;
        const bh = 24;
        const bx = 14;
        const by = (!options.compact && w < 620) ? 114 : 56;
        ctx.fillStyle = 'rgba(6, 78, 59, 0.9)';
        roundRect(ctx, bx, by, bw, bh, 8);
        ctx.fill();
        ctx.strokeStyle = 'rgba(167, 243, 208, 0.65)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = '#A7F3D0';
        ctx.font = '700 10.5px Inter, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('🤖 AI AUTO-PILOT ACTIVE', bx + 9, by + 15.5);
      }

      // Hover tooltip for clickable 3D machines
      if (state.hoverItem?.type === 'machine') {
        const m = state.hoverItem.machine;
        const tip = `Click 3D ${m.name}: ${m.status ? 'ON → Turn OFF' : 'OFF → Turn ON'}`;
        ctx.font = '600 11px Inter, sans-serif';
        const tw = ctx.measureText(tip).width + 18;
        const tx = Math.min(w - tw - 10, Math.max(10, state.mouseX - tw / 2));
        const ty = Math.max(12, state.mouseY - 34);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
        roundRect(ctx, tx, ty, tw, 24, 7);
        ctx.fill();
        ctx.fillStyle = '#F8FAFC';
        ctx.textAlign = 'center';
        ctx.fillText(tip, tx + tw / 2, ty + 16);
      }

      state.zoom = savedZoom;
      rafId = requestAnimationFrame(draw);
    }

    function hitTest(lx, ly) {
      for (const hs of state.machineHotspots) {
        if (lx >= hs.x && lx <= hs.x + hs.w && ly >= hs.y && ly <= hs.y + hs.h) {
          return { type: 'machine', id: hs.machine.id, machine: hs.machine };
        }
      }
      for (const pin of state.pins) {
        if (lx >= pin.x && lx <= pin.x + pin.w && ly >= pin.y && ly <= pin.y + pin.h) {
          return { type: 'pond', pondId: pin.pondId };
        }
      }
      return null;
    }

    canvas.addEventListener('pointerdown', (e) => {
      state.dragging = true;
      state.moved = false;
      state.lastX = e.clientX;
      state.lastY = e.clientY;
    });

    canvas.addEventListener('pointermove', (e) => {
      const rect = canvas.getBoundingClientRect();
      state.mouseX = e.clientX - rect.left;
      state.mouseY = e.clientY - rect.top;
      if (!state.dragging) {
        state.hoverItem = hitTest(state.mouseX, state.mouseY);
        canvas.style.cursor = state.hoverItem ? 'pointer' : 'grab';
      }
    });

    const onWindowMove = (e) => {
      if (!state.dragging) return;
      const dx = e.clientX - state.lastX;
      const dy = e.clientY - state.lastY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) state.moved = true;
      state.yaw += dx * 0.45;
      state.pitch = Math.max(14, Math.min(68, state.pitch + dy * 0.35));
      state.lastX = e.clientX;
      state.lastY = e.clientY;
    };

    const onWindowUp = (e) => {
      if (!state.dragging) return;
      state.dragging = false;
      if (state.moved) {
        notifyPose();
        return;
      }
      const rect = canvas.getBoundingClientRect();
      const lx = e.clientX - rect.left;
      const ly = e.clientY - rect.top;
      const hit = hitTest(lx, ly);
      if (hit?.type === 'machine' && options.onToggleMachine) {
        options.onToggleMachine(hit.machine.id, hit.machine);
      } else if (hit?.type === 'pond' && options.onSelectPond) {
        state.selectedPondId = hit.pondId;
        options.onSelectPond(hit.pondId);
      }
    };

    window.addEventListener('pointermove', onWindowMove);
    window.addEventListener('pointerup', onWindowUp);

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      state.zoom = Math.max(0.65, Math.min(2.1, state.zoom + (e.deltaY < 0 ? 0.08 : -0.08)));
      notifyPose();
    }, { passive: false });

    let resizeRaf = null;
    const ro = new ResizeObserver(() => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(resize);
    });
    ro.observe(canvas.parentElement);
    resize();
    draw();

    return {
      update(ponds, selectedPondId, aiAutopilotOn) {
        state.ponds = ponds || [];
        if (selectedPondId !== undefined) state.selectedPondId = selectedPondId;
        if (aiAutopilotOn !== undefined) state.aiAutopilotOn = Boolean(aiAutopilotOn);
      },
      toggleRotate() { state.autoRotate = !state.autoRotate; notifyPose(); return state.autoRotate; },
      zoomIn() { state.zoom = Math.min(2.1, state.zoom + 0.16); notifyPose(); },
      zoomOut() { state.zoom = Math.max(0.65, state.zoom - 0.16); notifyPose(); },
      toggleMachines() { state.showMachines = !state.showMachines; notifyPose(); return state.showMachines; },
      toggleSimulate() { state.simulateFlow = !state.simulateFlow; notifyPose(); return state.simulateFlow; },
      reset() {
        state.yaw = -32;
        state.pitch = 34;
        state.zoom = options.compact ? 0.94 : 1.24;
        state.autoRotate = false;
        notifyPose();
      },
      destroy() {
        if (rafId) cancelAnimationFrame(rafId);
        if (resizeRaf) cancelAnimationFrame(resizeRaf);
        window.removeEventListener('pointermove', onWindowMove);
        window.removeEventListener('pointerup', onWindowUp);
        ro.disconnect();
      },
    };
  }

  function mountGLB(container, options = {}) {
    if (typeof THREE === 'undefined' || typeof THREE.GLTFLoader === 'undefined') {
      if (options.onError) options.onError('Three.js GLTFLoader unavailable');
      return null;
    }

    const w = Math.max(320, container.clientWidth || 720);
    const h = Math.max(280, container.clientHeight || 500);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x9bd7ec);
    scene.fog = new THREE.FogExp2(0x9bd7ec, 0.008);

    const camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 300);
    camera.position.set(16, 13, 18);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const controls = typeof THREE.OrbitControls !== 'undefined'
      ? new THREE.OrbitControls(camera, renderer.domElement)
      : null;
    if (controls) {
      controls.enableDamping = true;
      controls.dampingFactor = 0.06;
      controls.maxPolarAngle = Math.PI / 2.04;
      controls.target.set(0, 0, 0);
    }

    const hemi = new THREE.HemisphereLight(0xe0f7ff, 0x3b6e3c, 0.85);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 1.35);
    sun.position.set(20, 30, 18);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 1024;
    sun.shadow.mapSize.height = 1024;
    scene.add(sun);

    let mixer = null;
    const clips = {};
    let autoRotate = false;
    let equipState = { aeratorOn: Boolean(options.aeratorOn), feederOn: Boolean(options.feederOn), pumpOn: Boolean(options.pumpOn) };
    let rafId = null;
    const clock = new THREE.Clock();

    function applyEquipmentClips() {
      Object.entries(clips).forEach(([name, action]) => {
        const up = name.toUpperCase();
        if (up.includes('AERATOR') || up.includes('SPLASH') || up.includes('BUBBLES')) {
          action.paused = !equipState.aeratorOn;
        } else if (up.includes('FEEDER') || up.includes('FEED_PARTICLES') || up.includes('PRAWN_FEED')) {
          action.paused = !equipState.feederOn;
        } else if (up.includes('PUMP') || up.includes('PIPE') || up.includes('FLOW')) {
          action.paused = !equipState.pumpOn;
        } else if (up.includes('CAM_WALKTHROUGH')) {
          action.stop();
        } else {
          action.paused = false;
        }
      });
    }

    const loader = new THREE.GLTFLoader();
    loader.load(
      options.glbUrl || '/twin-assets/Digital_Aqua_Farm_Professional.glb',
      (gltf) => {
        const model = gltf.scene;
        const box = new THREE.Box3().setFromObject(model);
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z) || 20;
        const scale = 24 / maxDim;
        model.scale.setScalar(scale);
        model.position.sub(center.multiplyScalar(scale));
        model.position.y += 0.5;
        scene.add(model);

        if (gltf.animations && gltf.animations.length) {
          mixer = new THREE.AnimationMixer(model);
          gltf.animations.forEach((clip) => {
            const action = mixer.clipAction(clip);
            action.play();
            clips[clip.name] = action;
          });
          applyEquipmentClips();
        }
        if (options.onLoaded) options.onLoaded(gltf.animations.length);
      },
      undefined,
      (err) => {
        if (options.onError) options.onError(err?.message || 'Could not load GLB model');
      }
    );

    let glbResizeRaf = null;
    const ro = new ResizeObserver(() => {
      if (glbResizeRaf) cancelAnimationFrame(glbResizeRaf);
      glbResizeRaf = requestAnimationFrame(() => {
        const nw = Math.max(300, container.clientWidth);
        const nh = Math.max(240, container.clientHeight);
        camera.aspect = nw / nh;
        camera.updateProjectionMatrix();
        renderer.setSize(nw, nh);
      });
    });
    ro.observe(container);

    function animate() {
      rafId = requestAnimationFrame(animate);
      const dt = clock.getDelta();
      if (mixer) mixer.update(dt);
      if (controls) {
        controls.autoRotate = autoRotate;
        controls.update();
      }
      renderer.render(scene, camera);
    }
    animate();

    return {
      setCamera(view) {
        if (view === 'aerial') camera.position.set(16, 13, 18);
        else if (view === 'top') camera.position.set(0, 26, 0.2);
        else if (view === 'underwater') camera.position.set(4, 1.2, 6);
        else if (view === 'equipment') camera.position.set(7, 4.5, 8);
        if (controls) { controls.target.set(0, 0, 0); controls.update(); }
      },
      toggleRotate() { autoRotate = !autoRotate; return autoRotate; },
      zoomIn() { camera.position.multiplyScalar(0.84); },
      zoomOut() { camera.position.multiplyScalar(1.18); },
      updateEquipment(aeratorOn, feederOn, pumpOn) {
        equipState = { aeratorOn: Boolean(aeratorOn), feederOn: Boolean(feederOn), pumpOn: Boolean(pumpOn) };
        applyEquipmentClips();
      },
      reset() {
        autoRotate = false;
        camera.position.set(16, 13, 18);
        if (controls) { controls.target.set(0, 0, 0); controls.update(); }
      },
      destroy() {
        if (rafId) cancelAnimationFrame(rafId);
        if (glbResizeRaf) cancelAnimationFrame(glbResizeRaf);
        ro.disconnect();
        renderer.dispose();
        container.innerHTML = '';
      },
    };
  }

  function drawStrata(canvas, pond) {
    if (!canvas) return;
    const w = Math.max(320, canvas.clientWidth || 700);
    const h = Math.max(260, canvas.clientHeight || 420);
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const lr = pond?.latestReading;

    ctx.fillStyle = '#7dd3fc';
    ctx.fillRect(0, 0, w, 74);

    const grad = ctx.createLinearGradient(0, 74, 0, h);
    grad.addColorStop(0, '#0284c7');
    grad.addColorStop(0.55, '#0f766e');
    grad.addColorStop(0.85, '#115e59');
    grad.addColorStop(1, '#451a03');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 74, w, h - 74);

    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.setLineDash([6, 6]);
    [74 + (h - 74) * 0.35, 74 + (h - 74) * 0.75].forEach((y) => {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    });
    ctx.setLineDash([]);

    ctx.fillStyle = '#0f172a';
    ctx.font = '700 13px Inter, sans-serif';
    ctx.fillText(pond ? `${pond.name} — Depth ${pond.depth_m || 1.4} m` : 'Add a pond to display water depth telemetry', 20, 64);

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 13px Inter, sans-serif';
    ctx.fillText(`Surface Zone (0.0m): DO ${lr ? lr.do_mg_l + ' mg/L' : '--'} • Temp ${lr ? lr.temp_c + ' °C' : '--'} • pH ${lr ? lr.ph : '--'}`, 20, 110);
    ctx.fillText(`Mid-Water Column: Salinity ${lr ? lr.salinity_ppt + ' ppt' : '--'} • Biomass ${pond ? pond.analysis.biomassKg + ' kg' : '--'}`, 20, 74 + (h - 74) * 0.52);
    ctx.fillText(`Benthic Sludge Layer: NH3 ${lr ? lr.nh3_mg_l + ' mg/L' : '--'} • Survival ${pond ? pond.survival_rate + '%' : '--'}`, 20, h - 28);
  }

  return { mount, mountGLB, drawStrata };
})();

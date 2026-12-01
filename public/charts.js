/**
 * Clean, responsive SVG chart builders for Digital Aqua Farm.
 */
window.AquaCharts = (function () {
  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function sparkline(values, color) {
    const arr = values && values.length >= 2 ? values : [1, 1];
    const min = Math.min(...arr);
    const max = Math.max(...arr);
    const span = Math.max(0.001, max - min);
    const pts = arr
      .map((v, i) => {
        const x = (i * 90) / (arr.length - 1);
        const y = 36 - ((v - min) / span) * 28;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    return `<svg viewBox="0 0 92 42" class="kpi-spark" aria-hidden="true">
      <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }

  function gaugeArc(value, min, max, label, statusColor) {
    const v = Number(value) || 0;
    const f = Math.max(0, Math.min(1, (v - min) / Math.max(0.001, max - min)));
    const a = Math.PI * (1 - f);
    const x = 100 + 76 * Math.cos(a);
    const y = 102 - 76 * Math.sin(a);
    return `<svg viewBox="0 0 200 122" style="width:100%;max-width:210px">
      <path d="M 24 102 A 76 76 0 0 1 176 102" fill="none" stroke="#E5EDE8" stroke-width="15" stroke-linecap="round"/>
      <path d="M 24 102 A 76 76 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)}" fill="none" stroke="${statusColor}" stroke-width="15" stroke-linecap="round"/>
      <text x="100" y="88" text-anchor="middle" font-size="31" font-weight="700" fill="#172B35">${v.toFixed(2).replace(/\.00$/, '')}</text>
      <text x="100" y="110" text-anchor="middle" font-size="12" fill="#64748B">${esc(label)}</text>
    </svg>`;
  }

  function donut(pct, subtitle, color) {
    const p = Math.max(0, Math.min(100, Number(pct) || 0));
    const circ = 2 * Math.PI * 46;
    const dash = (p / 100) * circ;
    return `<svg viewBox="0 0 120 120" width="126" height="126" aria-label="${p}% ${esc(subtitle)}">
      <circle cx="60" cy="60" r="46" fill="none" stroke="#E6F8EF" stroke-width="13"/>
      <circle cx="60" cy="60" r="46" fill="none" stroke="${color}" stroke-width="13"
        stroke-dasharray="${dash.toFixed(1)} ${circ.toFixed(1)}"
        transform="rotate(-90 60 60)" stroke-linecap="round"/>
      <text x="60" y="61" text-anchor="middle" font-size="22" font-weight="700" fill="#172B35">${p}%</text>
      <text x="60" y="78" text-anchor="middle" font-size="11" fill="#64748B">${esc(subtitle)}</text>
    </svg>`;
  }

  function multiLine(series, xLabels, opts = {}) {
    const w = opts.width || 460;
    const h = opts.height || 170;
    const padL = 34;
    const padR = 26;
    const padT = 16;
    const padB = 28;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const allVals = series.flatMap((s) => s.values).filter((v) => v !== null && v !== undefined && !Number.isNaN(v));
    const minVal = opts.minY !== undefined ? opts.minY : Math.min(0, ...(allVals.length ? allVals : [0]));
    const maxVal = opts.maxY !== undefined ? opts.maxY : Math.max(10, ...(allVals.length ? allVals : [10])) * 1.1;
    const span = Math.max(0.001, maxVal - minVal);

    let grid = '';
    for (let g = 0; g <= 3; g++) {
      const y = padT + (g * plotH) / 3;
      const val = maxVal - (g * span) / 3;
      grid += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="#EEF3F0" stroke-width="1"/>`;
      grid += `<text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748B">${val.toFixed(val < 10 ? 1 : 0)}</text>`;
    }

    const n = Math.max(1, xLabels.length);
    const xPos = (i) => (n === 1 ? padL + plotW / 2 : padL + (i * plotW) / (n - 1));
    const yPos = (v) => padT + plotH - ((v - minVal) / span) * plotH;

    let labelsSvg = '';
    const step = Math.max(1, Math.ceil(n / 7));
    xLabels.forEach((lbl, i) => {
      if (i % step === 0 || i === n - 1) {
        labelsSvg += `<text x="${xPos(i).toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="10" fill="#64748B">${esc(lbl)}</text>`;
      }
    });

    let pathsSvg = '';
    series.forEach((s) => {
      const pts = [];
      let dots = '';
      s.values.forEach((v, i) => {
        if (v === null || v === undefined || Number.isNaN(v)) return;
        const x = xPos(i);
        const y = yPos(v);
        pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
        dots += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.2" fill="${s.color}"><title>${esc(s.name)}: ${v} (${esc(xLabels[i] || '')})</title></circle>`;
      });
      if (pts.length) {
        pathsSvg += `<polyline fill="none" stroke="${s.color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="${pts.join(' ')}"/>${dots}`;
      }
    });

    return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto">${grid}${pathsSvg}${labelsSvg}</svg>`;
  }

  function comboBarLine(buckets, currency) {
    const w = 480;
    const h = 215;
    const padL = 44;
    const padR = 44;
    const padT = 18;
    const padB = 30;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const n = Math.max(1, buckets.length);

    const maxProd = Math.max(200, ...buckets.map((b) => b.productionKg)) * 1.15;
    const maxProf = Math.max(10000, ...buckets.map((b) => Math.abs(b.profit))) * 1.18;

    let grid = '';
    for (let g = 0; g <= 3; g++) {
      const y = padT + (g * plotH) / 3;
      const pv = Math.round(maxProd - (g * maxProd) / 3);
      const fv = Math.round(maxProf - (g * maxProf) / 3);
      grid += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="#EEF3F0"/>`;
      grid += `<text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748B">${pv}</text>`;
    }

    const barSpace = plotW / n;
    const barW = Math.min(34, barSpace * 0.56);
    let bars = '';
    const linePts = [];
    let dots = '';

    buckets.forEach((b, i) => {
      const cx = padL + i * barSpace + barSpace / 2;
      const bh = (b.productionKg / maxProd) * plotH;
      const by = padT + plotH - bh;
      bars += `<rect x="${(cx - barW / 2).toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="5" fill="#22C78A"><title>${esc(b.label)} Production: ${b.productionKg} kg</title></rect>`;
      bars += `<text x="${cx.toFixed(1)}" y="${h - 9}" text-anchor="middle" font-size="11" fill="#64748B">${esc(b.label)}</text>`;
    });

    return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto">
      ${grid}
      ${bars}
    </svg>`;
  }

  function groupedBars(items, keyA, keyB, colorA, colorB, labelA, labelB, unitPrefix = '', unitSuffix = '') {
    const w = 480;
    const h = 210;
    const padL = 46;
    const padR = 16;
    const padT = 18;
    const padB = 30;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const n = Math.max(1, items.length);
    const maxV = Math.max(10, ...items.flatMap((x) => [Number(x[keyA]) || 0, Number(x[keyB]) || 0])) * 1.15;

    let grid = '';
    for (let g = 0; g <= 3; g++) {
      const y = padT + (g * plotH) / 3;
      const v = maxV - (g * maxV) / 3;
      const txt = v >= 1000 ? `${unitPrefix}${Math.round(v / 1000)}k` : `${unitPrefix}${Math.round(v)}`;
      grid += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="#EEF3F0"/>`;
      grid += `<text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748B">${txt}</text>`;
    }

    const groupW = plotW / n;
    const bw = Math.min(22, groupW * 0.34);
    let bars = '';
    items.forEach((item, i) => {
      const cx = padL + i * groupW + groupW / 2;
      const va = Number(item[keyA]) || 0;
      const vb = Number(item[keyB]) || 0;
      const ha = (va / maxV) * plotH;
      const hb = (vb / maxV) * plotH;
      bars += `<rect x="${(cx - bw - 2).toFixed(1)}" y="${(padT + plotH - ha).toFixed(1)}" width="${bw.toFixed(1)}" height="${ha.toFixed(1)}" rx="4" fill="${colorA}"><title>${esc(labelA)}: ${unitPrefix}${va}${unitSuffix}</title></rect>`;
      bars += `<rect x="${(cx + 2).toFixed(1)}" y="${(padT + plotH - hb).toFixed(1)}" width="${bw.toFixed(1)}" height="${hb.toFixed(1)}" rx="4" fill="${colorB}"><title>${esc(labelB)}: ${unitPrefix}${vb}${unitSuffix}</title></rect>`;
      bars += `<text x="${cx.toFixed(1)}" y="${h - 9}" text-anchor="middle" font-size="11" fill="#64748B">${esc(item.label)}</text>`;
    });

    return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto">${grid}${bars}</svg>`;
  }

  return { sparkline, gaugeArc, donut, multiLine, comboBarLine, groupedBars };
})();

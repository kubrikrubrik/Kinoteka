// Графики статистики на SVG: зеркальная гистограмма, гантели по жанрам, столбцы.
// Цвет — только для людей (Егор / Катя), подписи — цветом текста.
import { html, useState } from './lib.js';
import { showTip, hideTip } from './ui.js';
import { fmtScore } from './util.js';

// Столбик с закруглением 4px только на конце данных.
function barPath(x, y0, w, h, up) {
  const r = Math.min(4, Math.abs(h), w / 2);
  if (Math.abs(h) < 0.5) return '';
  if (up) {
    const y = y0 - h;
    return `M${x},${y0} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y0} Z`;
  }
  const y = y0 + h;
  return `M${x},${y0} V${y - r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y - r} V${y0} Z`;
}

function TableToggle({ head, rows, label }) {
  const [open, setOpen] = useState(false);
  return html`<div>
    <button class="btn quiet sm table-toggle" onClick=${() => setOpen(!open)} aria-expanded=${open}>${open ? 'Скрыть таблицу' : 'Показать таблицей'}</button>
    ${open && html`<table class="datatable" aria-label=${label}><thead><tr>${head.map((h) => html`<th>${h}</th>`)}</tr></thead>
      <tbody>${rows.map((r) => html`<tr>${r.map((c) => html`<td>${c}</td>`)}</tr>`)}</tbody></table>`}
  </div>`;
}

// Распределение оценок: Егор вверх, Катя вниз от общей оси.
export function Butterfly({ egor, katya }) {
  const W = 640, H = 270, padL = 8, padR = 8, mid = H / 2, gapH = 11, maxH = mid - gapH - 22;
  const max = Math.max(1, ...egor, ...katya);
  const bw = (W - padL - padR) / 10;
  const gap = 2;
  return html`<figure style="margin:0; display:grid; gap:12px">
    <div class="legend"><span><i class="egor" />Егор</span><span><i class="katya" />Катя</span></div>
    <svg class="chart" viewBox=${`0 0 ${W} ${H}`} role="img" aria-label="Распределение оценок Егора и Кати по баллам">
      ${egor.map((n, i) => {
        const x = padL + i * bw + gap * 2, w = bw - gap * 4;
        const he = (n / max) * maxH, hk = (katya[i] / max) * maxH;
        const tip = `${i + 1}${i < 9 ? `–${i + 1}.5` : ''}: Егор — ${egor[i]}, Катя — ${katya[i]}`;
        return html`<g>
          <path d=${barPath(x, mid - gapH, w, he, true)} class="egor" />
          <path d=${barPath(x, mid + gapH, w, hk, false)} class="katya" />
          ${egor[i] > 0 && html`<text x=${x + w / 2} y=${mid - gapH - he - 6} text-anchor="middle" class="val">${egor[i]}</text>`}
          ${katya[i] > 0 && html`<text x=${x + w / 2} y=${mid + gapH + hk + 15} text-anchor="middle" class="val">${katya[i]}</text>`}
          <rect x=${padL + i * bw} y="0" width=${bw} height=${H} class="hit" onMouseMove=${(e) => showTip(e, tip)} onMouseLeave=${hideTip} />
        </g>`;
      })}
      ${egor.map((_, i) => html`<text x=${padL + i * bw + bw / 2} y=${mid + 4} text-anchor="middle" class="lbl" style="font-size:12px">${i + 1}</text>`)}
    </svg>
    <${TableToggle} label="Распределение оценок" head=${['Балл', 'Егор', 'Катя']} rows=${egor.map((n, i) => [`${i + 1}${i < 9 ? `–${i + 1}.5` : ''}`, n, katya[i]])} />
  </figure>`;
}

// Средние по жанрам: две точки на шкале 1–10, соединённые линией.
export function Dumbbell({ rows }) {
  if (!rows.length) return null;
  const W = 640, rowH = 34, padL = 132, padR = 40, top = 28;
  const H = top + rows.length * rowH + 10;
  const lo = Math.max(1, Math.floor(Math.min(...rows.flatMap((r) => [r.e, r.k].filter((x) => x !== null))) - 0.5));
  const hi = 10;
  const sx = (v) => padL + ((v - lo) / (hi - lo)) * (W - padL - padR);
  const ticks = [];
  for (let t = Math.ceil(lo); t <= hi; t++) ticks.push(t);
  return html`<figure style="margin:0; display:grid; gap:12px">
    <div class="legend"><span><i class="egor" />Егор</span><span><i class="katya" />Катя</span></div>
    <svg class="chart" viewBox=${`0 0 ${W} ${H}`} role="img" aria-label="Средние оценки по жанрам">
      <g class="grid">${ticks.map((t) => html`<line x1=${sx(t)} x2=${sx(t)} y1=${top - 8} y2=${H - 6} />`)}</g>
      ${ticks.map((t) => html`<text x=${sx(t)} y=${top - 14} text-anchor="middle">${t}</text>`)}
      ${rows.map((r, i) => {
        const y = top + i * rowH + rowH / 2;
        const tip = `${r.label}: Егор ${r.e === null ? '—' : fmtScore(r.e, 1)} (${r.ne}), Катя ${r.k === null ? '—' : fmtScore(r.k, 1)} (${r.nk})`;
        return html`<g>
          <text x=${padL - 14} y=${y + 4} text-anchor="end" class="lbl">${r.label}</text>
          ${r.e !== null && r.k !== null && html`<line x1=${sx(r.e)} x2=${sx(r.k)} y1=${y} y2=${y} stroke="var(--milk-3)" stroke-width="2" />`}
          ${r.e !== null && html`<circle cx=${sx(r.e)} cy=${y} r="6" class="egor" stroke="var(--ink)" stroke-width="2" />`}
          ${r.k !== null && html`<circle cx=${sx(r.k)} cy=${y} r="6" class="katya" stroke="var(--ink)" stroke-width="2" />`}
          <rect x="0" y=${y - rowH / 2} width=${W} height=${rowH} class="hit" onMouseMove=${(e) => showTip(e, tip)} onMouseLeave=${hideTip} />
        </g>`;
      })}
    </svg>
    <${TableToggle} label="Средние по жанрам" head=${['Жанр', 'Егор', 'Катя']}
      rows=${rows.map((r) => [r.label, r.e === null ? '—' : `${fmtScore(r.e, 1)} (${r.ne})`, r.k === null ? '—' : `${fmtScore(r.k, 1)} (${r.nk})`])} />
  </figure>`;
}

// Активность по месяцам: одна серия, без легенды.
export function Bars({ rows, label }) {
  const W = 640, H = 180, padB = 26, top = 18;
  const max = Math.max(1, ...rows.map((r) => r.value));
  const bw = W / Math.max(1, rows.length);
  return html`<figure style="margin:0; display:grid; gap:12px; max-width:820px">
    <svg class="chart" viewBox=${`0 0 ${W} ${H}`} role="img" aria-label=${label}>
      <line x1="0" x2=${W} y1=${H - padB} y2=${H - padB} stroke="var(--rule)" />
      ${rows.map((r, i) => {
        const h = (r.value / max) * (H - padB - top);
        const w = Math.min(bw - 6, 22), x = i * bw + (bw - w) / 2;
        return html`<g>
          <path d=${barPath(x, H - padB, w, h, true)} fill="var(--milk-2)" />
          ${r.value > 0 && html`<text x=${x + w / 2} y=${H - padB - h - 5} text-anchor="middle" class="val">${r.value}</text>`}
          <text x=${x + w / 2} y=${H - 8} text-anchor="middle">${r.label}</text>
          <rect x=${i * bw} y="0" width=${bw} height=${H} class="hit" onMouseMove=${(e) => showTip(e, r.tip)} onMouseLeave=${hideTip} />
        </g>`;
      })}
    </svg>
    <${TableToggle} label=${label} head=${['Месяц', 'Просмотров']} rows=${rows.map((r) => [r.tip.split(':')[0], r.value])} />
  </figure>`;
}

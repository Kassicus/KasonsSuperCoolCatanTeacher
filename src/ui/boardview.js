// Draws the board as SVG.
//
// Number chips grow with how often their number is rolled, so the board itself
// shows where the income is. Terrain is coded by pattern as well as colour.

import { TERRAIN, PIPS } from '../engine/constants.js';
import { colorHex, TERRAIN_NAME, escapeHtml } from './text.js';

const U = 100; // pixels per hex "size" unit
const TILE = 0.955; // tiles are drawn slightly small so the sea shows between them
const PAPER = '#F7F9F5';
const INK = '#16262B';

export const TERRAIN_COLOR = {
  woodland: '#2F7D55',
  claybank: '#C85A3A',
  meadow: '#A8D06A',
  farmland: '#F0BE4A',
  crag: '#8B90AD',
  waste: '#D8C9A3',
};

// Shared <defs>, injected once into the page so every SVG can use the patterns.
export function patternDefs() {
  return `
<svg class="defs" width="0" height="0" aria-hidden="true" focusable="false">
  <defs>
    <pattern id="pat-woodland" width="40" height="36" patternUnits="userSpaceOnUse">
      <path d="M10 3l8 14h-16zM30 21l8 14h-16z" fill="rgba(0,0,0,.17)"/>
    </pattern>
    <pattern id="pat-claybank" width="44" height="28" patternUnits="userSpaceOnUse">
      <path d="M0 1.5H44M0 15.5H44M11 1.5V15.5M33 15.5V29.5" stroke="rgba(0,0,0,.2)" stroke-width="3" fill="none"/>
    </pattern>
    <pattern id="pat-meadow" width="26" height="26" patternUnits="userSpaceOnUse">
      <circle cx="6.5" cy="6.5" r="3.3" fill="rgba(255,255,255,.42)"/><circle cx="19.5" cy="19.5" r="3.3" fill="rgba(255,255,255,.42)"/>
    </pattern>
    <pattern id="pat-farmland" width="22" height="22" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
      <rect width="9" height="22" fill="rgba(255,255,255,.3)"/>
    </pattern>
    <pattern id="pat-crag" width="44" height="30" patternUnits="userSpaceOnUse">
      <path d="M-2 26L11 7 22 23 33 7 46 26" stroke="rgba(255,255,255,.32)" stroke-width="4" fill="none"/>
    </pattern>
    <pattern id="pat-waste" width="48" height="40" patternUnits="userSpaceOnUse">
      <path d="M6 10h10M30 28h10" stroke="rgba(0,0,0,.15)" stroke-width="3" stroke-linecap="round"/>
    </pattern>
  </defs>
</svg>`;
}

const hexPoints = (cx, cy, r) => {
  const pts = [];
  for (let k = 0; k < 6; k++) {
    const a = (Math.PI / 180) * (60 * k - 90);
    pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(' ');
};

const has = (set, id) => !!set && (set instanceof Set ? set.has(id) : set.includes(id));

export function villagePath() {
  return 'M-13 12V-3L0-15 13-3V12Z';
}
export function townPath() {
  return 'M-20 14V-7L-9-18 2-7V-1H20V14Z';
}

function chip(h, { raided, paying }) {
  const pips = PIPS[h.number];
  const cx = h.x * U;
  const cy = h.y * U;
  const s = 44 + 6 * pips;
  const hot = pips === 5;
  const fs = 21 + 4.4 * pips;
  const dots = [];
  for (let i = 0; i < pips; i++) dots.push(`<circle cx="${(i - (pips - 1) / 2) * 7.4}" cy="${s / 2 - 9}" r="2.6"/>`);
  return `
  <g class="chip${hot ? ' hot' : ''}${raided ? ' raided' : ''}${paying ? ' paying' : ''}" transform="translate(${cx.toFixed(1)} ${cy.toFixed(1)})">
    <rect class="chip-shadow" x="${-s / 2}" y="${-s / 2 + 4}" width="${s}" height="${s}" rx="${s * 0.24}"/>
    <rect class="chip-face" x="${-s / 2}" y="${-s / 2}" width="${s}" height="${s}" rx="${s * 0.24}"/>
    <text class="chip-num" y="${fs * 0.2}" font-size="${fs.toFixed(1)}">${h.number}</text>
    <g class="chip-pips">${dots.join('')}</g>
  </g>`;
}

function raidersGlyph(h) {
  const cx = h.x * U;
  const cy = h.y * U - (h.number ? 60 : 0);
  return `
  <g class="raiders" transform="translate(${cx.toFixed(1)} ${cy.toFixed(1)})">
    <title>The raiders: this tile produces nothing while they are here.</title>
    <path d="M-30 15L-15-13 0 15ZM-10 15L5-21 20 15ZM12 15L22-7 32 15Z"/>
  </g>`;
}

function portGlyph(board, port) {
  const px = (port.x + port.nx * 0.74) * U;
  const py = (port.y + port.ny * 0.74) * U;
  const [a, b] = port.vertices.map((v) => board.vertices[v]);
  const any = port.type === 'any';
  const terrain = Object.keys(TERRAIN).find((t) => TERRAIN[t] === port.type);
  const label = any ? '3:1' : '2:1';
  const tip = any ? 'Port: trade any 3 matching cards for 1.' : `Port: trade 2 ${port.type} for 1 of anything.`;
  const w = any ? 58 : 78;
  return `
  <g class="port">
    <title>${tip}</title>
    <path class="pier" d="M${(a.x * U).toFixed(1)} ${(a.y * U).toFixed(1)}L${px.toFixed(1)} ${py.toFixed(1)}L${(b.x * U).toFixed(1)} ${(b.y * U).toFixed(1)}"/>
    <g transform="translate(${px.toFixed(1)} ${py.toFixed(1)})">
      <rect class="port-pill" x="${-w / 2}" y="-18" width="${w}" height="36" rx="18"/>
      ${
        any
          ? ''
          : `<circle cx="${-w / 2 + 19}" cy="0" r="11" fill="${TERRAIN_COLOR[terrain]}"/><circle cx="${-w / 2 + 19}" cy="0" r="11" fill="url(#pat-${terrain})"/>`
      }
      <text class="port-text" x="${any ? 0 : 12}" y="6.5">${label}</text>
    </g>
  </g>`;
}

// state: needs { board, vOwner, eOwner, raiders, players }.
// view: {
//   vertices, edges, hexes, towns  - ids the player may click right now
//   picks: [{ label, kind, id, also }] - coach markers
//   showValues - print pip totals on free spots
//   paying - Set of tiles that just produced; fresh - { kind, id } just built
// }
export function renderBoard(state, view = {}) {
  const { board } = state;
  const b = board.bounds;
  // room for the port labels: they stick out further sideways than up and down
  const mx = 1.22;
  const my = 0.78;
  const vb = [(b.minX - mx) * U, (b.minY - my) * U, (b.maxX - b.minX + 2 * mx) * U, (b.maxY - b.minY + 2 * my) * U];
  const out = [];
  out.push(
    `<svg class="board" viewBox="${vb.map((n) => n.toFixed(0)).join(' ')}" role="img" aria-label="Game board" xmlns="http://www.w3.org/2000/svg">`
  );

  // shallows around the island
  out.push('<g class="shallows">');
  for (const h of board.hexes) out.push(`<polygon class="s2" points="${hexPoints(h.x * U, h.y * U, 1.52 * U)}"/>`);
  for (const h of board.hexes) out.push(`<polygon class="s1" points="${hexPoints(h.x * U, h.y * U, 1.22 * U)}"/>`);
  out.push('</g>');

  // tiles
  out.push('<g class="tiles">');
  for (const h of board.hexes) {
    const pts = hexPoints(h.x * U, h.y * U, TILE * U);
    const res = TERRAIN[h.terrain];
    const tip = res
      ? `${TERRAIN_NAME[h.terrain]}: produces ${res} on a roll of ${h.number} (${PIPS[h.number]} of 36 rolls).`
      : 'Wasteland: produces nothing.';
    out.push(
      `<g class="tile t-${h.terrain}"><title>${tip}</title><polygon points="${pts}" fill="${TERRAIN_COLOR[h.terrain]}"/><polygon points="${pts}" fill="url(#pat-${h.terrain})"/></g>`
    );
  }
  out.push('</g>');

  out.push('<g class="ports">');
  for (const port of board.ports) out.push(portGlyph(board, port));
  out.push('</g>');

  out.push('<g class="chips">');
  for (const h of board.hexes) {
    if (h.number) out.push(chip(h, { raided: state.raiders === h.id, paying: has(view.paying, h.id) }));
  }
  out.push('</g>');

  // clickable tiles (moving the raiders)
  if (view.hexes && view.hexes.length) {
    out.push('<g class="hex-hits">');
    for (const id of view.hexes) {
      const h = board.hexes[id];
      out.push(
        `<polygon class="hex-hit" data-hex="${id}" tabindex="0" role="button" aria-label="Move the raiders to ${h.terrain} ${h.number || ''}" points="${hexPoints(h.x * U, h.y * U, TILE * U)}"/>`
      );
    }
    out.push('</g>');
  }

  if (state.raiders !== null && state.raiders !== undefined) out.push(raidersGlyph(board.hexes[state.raiders]));

  // roads
  out.push('<g class="roads">');
  state.eOwner.forEach((p, id) => {
    if (p === null || p === undefined) return;
    const e = board.edges[id];
    const a = board.vertices[e.a];
    const c = board.vertices[e.b];
    const x1 = (a.x + (c.x - a.x) * 0.2) * U;
    const y1 = (a.y + (c.y - a.y) * 0.2) * U;
    const x2 = (a.x + (c.x - a.x) * 0.8) * U;
    const y2 = (a.y + (c.y - a.y) * 0.8) * U;
    const fresh = view.fresh && view.fresh.kind === 'edge' && view.fresh.id === id ? ' fresh' : '';
    const d = `M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`;
    out.push(`<g class="road${fresh}"><path class="road-edge" d="${d}"/><path class="road-fill" d="${d}" stroke="${colorHex(state.players[p].color)}"/></g>`);
  });
  out.push('</g>');

  // legal road spots
  if (view.edges && view.edges.length) {
    out.push('<g class="edge-spots">');
    for (const id of view.edges) {
      const e = board.edges[id];
      const a = board.vertices[e.a];
      const c = board.vertices[e.b];
      const x1 = (a.x + (c.x - a.x) * 0.22) * U;
      const y1 = (a.y + (c.y - a.y) * 0.22) * U;
      const x2 = (a.x + (c.x - a.x) * 0.78) * U;
      const y2 = (a.y + (c.y - a.y) * 0.78) * U;
      const d = `M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`;
      out.push(`<g class="edge-spot" data-edge="${id}" tabindex="0" role="button" aria-label="Build a road here"><path class="edge-hit" d="${d}"/><path class="edge-mark" d="${d}"/></g>`);
    }
    out.push('</g>');
  }

  // buildings
  out.push('<g class="buildings">');
  state.vOwner.forEach((o, id) => {
    if (!o) return;
    const v = board.vertices[id];
    const fresh = view.fresh && view.fresh.kind === 'vertex' && view.fresh.id === id ? ' fresh' : '';
    const P = state.players[o.p];
    out.push(
      `<g class="piece ${o.t}${fresh}" transform="translate(${(v.x * U).toFixed(1)} ${(v.y * U).toFixed(1)})"><title>${escapeHtml(P.name)}'s ${o.t}</title><path d="${o.t === 'town' ? townPath() : villagePath()}" fill="${colorHex(P.color)}"/></g>`
    );
  });
  out.push('</g>');

  // pip totals on open spots
  const legalV = view.vertices || [];
  if (view.showValues) {
    out.push('<g class="values">');
    for (const v of board.vertices) {
      if (state.vOwner[v.id] || v.adj.some((a) => state.vOwner[a])) continue;
      if (has(legalV, v.id)) continue;
      const pips = v.hexes.reduce((s, h) => s + (PIPS[board.hexes[h].number] || 0), 0);
      out.push(`<g class="value" transform="translate(${(v.x * U).toFixed(1)} ${(v.y * U).toFixed(1)})"><circle r="12"/><text y="5">${pips}</text></g>`);
    }
    out.push('</g>');
  }

  // legal village spots
  if (legalV.length) {
    out.push('<g class="vertex-spots">');
    for (const id of legalV) {
      const v = board.vertices[id];
      const pips = v.hexes.reduce((s, h) => s + (PIPS[board.hexes[h].number] || 0), 0);
      const strength = pips >= 11 ? ' strong' : pips >= 8 ? ' fair' : '';
      out.push(
        `<g class="spot${strength}" data-vertex="${id}" tabindex="0" role="button" aria-label="Build here: ${pips} pips" transform="translate(${(v.x * U).toFixed(1)} ${(v.y * U).toFixed(1)})"><title>${pips} pips${v.port ? `, ${v.port === 'any' ? '3:1' : `2:1 ${v.port}`} port` : ''}</title><circle class="spot-hit" r="24"/><circle class="spot-ring" r="15.5"/>${view.showValues ? `<text y="5.5">${pips}</text>` : ''}</g>`
      );
    }
    out.push('</g>');
  }

  // villages that may become towns
  if (view.towns && view.towns.length) {
    out.push('<g class="town-spots">');
    for (const id of view.towns) {
      const v = board.vertices[id];
      out.push(
        `<g class="spot upgrade" data-vertex="${id}" tabindex="0" role="button" aria-label="Upgrade this village to a town" transform="translate(${(v.x * U).toFixed(1)} ${(v.y * U).toFixed(1)})"><circle class="spot-hit" r="26"/><circle class="spot-ring" r="25"/></g>`
      );
    }
    out.push('</g>');
  }

  // coach markers
  if (view.picks && view.picks.length) {
    out.push('<g class="picks">');
    for (const pick of view.picks) {
      let x;
      let y;
      if (pick.kind === 'vertex') {
        const v = board.vertices[pick.id];
        x = v.x * U;
        y = v.y * U - 42;
      } else if (pick.kind === 'edge') {
        const e = board.edges[pick.id];
        x = e.x * U;
        y = e.y * U;
        const a = board.vertices[e.a];
        const c = board.vertices[e.b];
        out.push(`<path class="pick-road" d="M${(a.x * U).toFixed(1)} ${(a.y * U).toFixed(1)}L${(c.x * U).toFixed(1)} ${(c.y * U).toFixed(1)}"/>`);
        if (pick.also !== null && pick.also !== undefined) {
          const t = board.vertices[pick.also];
          out.push(`<circle class="pick-target" cx="${(t.x * U).toFixed(1)}" cy="${(t.y * U).toFixed(1)}" r="21"/>`);
        }
      } else {
        const h = board.hexes[pick.id];
        x = h.x * U + 52;
        y = h.y * U - 52;
        out.push(`<polygon class="pick-hex" points="${hexPoints(h.x * U, h.y * U, 0.9 * U)}"/>`);
      }
      if (pick.kind === 'vertex') {
        const v = board.vertices[pick.id];
        out.push(`<circle class="pick-target" cx="${(v.x * U).toFixed(1)}" cy="${(v.y * U).toFixed(1)}" r="21"/>`);
      }
      out.push(`<g class="pick" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><circle r="21"/><text y="7.5">${pick.label}</text></g>`);
    }
    out.push('</g>');
  }

  out.push('</svg>');
  return out.join('');
}

// A small swatch of a terrain, used for resource cards and cost lists.
export function swatch(terrain, size = 18) {
  return `<svg class="swatch" width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="9" fill="${TERRAIN_COLOR[terrain]}"/><rect width="40" height="40" rx="9" fill="url(#pat-${terrain})"/></svg>`;
}

export function pieceIcon(kind, color, size = 22) {
  if (kind === 'road') {
    return `<svg width="${size}" height="${size}" viewBox="-20 -20 40 40" aria-hidden="true"><path d="M-13 9L13-9" stroke="${PAPER}" stroke-width="12" stroke-linecap="round"/><path d="M-13 9L13-9" stroke="${color}" stroke-width="7.5" stroke-linecap="round"/></svg>`;
  }
  return `<svg width="${size}" height="${size}" viewBox="-24 -22 48 42" aria-hidden="true"><path d="${kind === 'town' ? townPath() : villagePath()}" fill="${color}" stroke="${PAPER}" stroke-width="3.5" stroke-linejoin="round"/></svg>`;
}

export { PAPER, INK };

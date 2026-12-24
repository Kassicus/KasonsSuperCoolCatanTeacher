// Board geometry and generation.
//
// Tiles are pointy-top hexagons of size 1 laid out in rows. Corners ("spots",
// where villages go) and sides ("edges", where roads go) are shared between
// neighbouring tiles and given stable integer ids.

import { BOARDS } from './constants.js';
import { shuffle, randInt } from './rng.js';

const SQ3 = Math.sqrt(3);
const key = (x, y) => `${Math.round(x * 1000)},${Math.round(y * 1000)}`;

function layout(rows) {
  const hexes = [];
  const vertices = [];
  const edges = [];
  const vIndex = new Map();
  const eIndex = new Map();

  rows.forEach((count, r) => {
    for (let c = 0; c < count; c++) {
      hexes.push({
        id: hexes.length,
        x: (c - (count - 1) / 2) * SQ3,
        y: (r - (rows.length - 1) / 2) * 1.5,
        row: r,
        col: c,
        terrain: null,
        number: null,
        vertices: [],
        edges: [],
        neighbors: [],
      });
    }
  });

  for (const h of hexes) {
    for (let k = 0; k < 6; k++) {
      const a = (Math.PI / 180) * (60 * k - 90);
      const x = h.x + Math.cos(a);
      const y = h.y + Math.sin(a);
      const kk = key(x, y);
      let id = vIndex.get(kk);
      if (id === undefined) {
        id = vertices.length;
        vIndex.set(kk, id);
        vertices.push({ id, x, y, hexes: [], edges: [], adj: [], port: null });
      }
      h.vertices.push(id);
      vertices[id].hexes.push(h.id);
    }
    for (let k = 0; k < 6; k++) {
      const v1 = h.vertices[k];
      const v2 = h.vertices[(k + 1) % 6];
      const a = Math.min(v1, v2);
      const b = Math.max(v1, v2);
      const kk = `${a}-${b}`;
      let id = eIndex.get(kk);
      if (id === undefined) {
        id = edges.length;
        eIndex.set(kk, id);
        edges.push({
          id,
          a,
          b,
          hexes: [],
          x: (vertices[a].x + vertices[b].x) / 2,
          y: (vertices[a].y + vertices[b].y) / 2,
        });
        vertices[a].edges.push(id);
        vertices[b].edges.push(id);
        vertices[a].adj.push(b);
        vertices[b].adj.push(a);
      }
      h.edges.push(id);
      edges[id].hexes.push(h.id);
    }
  }

  for (const e of edges) {
    if (e.hexes.length === 2) {
      const [h1, h2] = e.hexes;
      hexes[h1].neighbors.push(h2);
      hexes[h2].neighbors.push(h1);
    }
  }
  return { hexes, vertices, edges };
}

// Coastal edges in order around the shoreline.
function coastline({ vertices, edges }) {
  const coastal = edges.filter((e) => e.hexes.length === 1);
  const byVertex = new Map();
  for (const e of coastal) {
    for (const v of [e.a, e.b]) {
      if (!byVertex.has(v)) byVertex.set(v, []);
      byVertex.get(v).push(e.id);
    }
  }
  // start at the edge closest to "north" so the walk is deterministic
  let start = coastal[0];
  for (const e of coastal) {
    if (e.y < start.y - 1e-6 || (Math.abs(e.y - start.y) < 1e-6 && e.x < start.x)) start = e;
  }
  const cycle = [start.id];
  let at = start.b;
  let cur = start.id;
  for (let guard = 0; guard < coastal.length + 2; guard++) {
    const next = byVertex.get(at).find((id) => id !== cur);
    if (next === undefined || next === start.id) break;
    cycle.push(next);
    const e = edges[next];
    at = e.a === at ? e.b : e.a;
    cur = next;
  }
  return cycle;
}

export function buildBoard(kind, rngHolder) {
  const spec = BOARDS[kind];
  if (!spec) throw new Error(`Unknown board: ${kind}`);
  const { hexes, vertices, edges } = layout(spec.rows);

  // terrain + numbers; the two most frequent numbers (6 and 8) never touch
  const terrains = [];
  for (const [t, n] of Object.entries(spec.terrain)) for (let i = 0; i < n; i++) terrains.push(t);
  const numbers = spec.numbers.slice();
  for (let attempt = 0; attempt < 2000; attempt++) {
    shuffle(rngHolder, terrains);
    shuffle(rngHolder, numbers);
    let ni = 0;
    hexes.forEach((h, i) => {
      h.terrain = terrains[i];
      h.number = h.terrain === 'waste' ? null : numbers[ni++];
    });
    const hot = (n) => n === 6 || n === 8;
    const clash = hexes.some((h) => hot(h.number) && h.neighbors.some((o) => o > h.id && hot(hexes[o].number)));
    if (!clash) break;
  }

  // ports, evenly spaced along the coast
  const coast = coastline({ vertices, edges });
  const types = shuffle(rngHolder, spec.ports.slice());
  const offset = randInt(rngHolder, coast.length);
  const ports = types.map((type, i) => {
    const e = edges[coast[(offset + Math.floor((i * coast.length) / types.length)) % coast.length]];
    const h = hexes[e.hexes[0]];
    // direction from the tile centre out to sea, for drawing
    const dx = e.x - h.x;
    const dy = e.y - h.y;
    const len = Math.hypot(dx, dy) || 1;
    vertices[e.a].port = type;
    vertices[e.b].port = type;
    return { id: i, type, edge: e.id, vertices: [e.a, e.b], x: e.x, y: e.y, nx: dx / len, ny: dy / len };
  });

  const xs = vertices.map((v) => v.x);
  const ys = vertices.map((v) => v.y);
  return {
    kind,
    hexes,
    vertices,
    edges,
    ports,
    coast,
    bounds: { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) },
  };
}

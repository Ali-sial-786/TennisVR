// Blind audit 11's look, checked without a GPU: spectators with arms, the Performance tier's front rows, the leaves
// round the trees, the hatch and the door in the right wall, clay's shade.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom } from './helpers/fakeDom.js';

installFakeDom();

const { MeshBuilder } = await import('../src/world/builder.js');
const { createStadium, HATCH, SERVICE_DOOR } = await import('../src/world/stadium.js');
const { createCrowd, FRONT, CROWD_TRIS, playDist } = await import('../src/world/crowd.js');
const { DAY_SHADE } = await import('../src/world/court.js');
const { WALL } = await import('../src/world/layout.js');

const seats = [];
const venue = new MeshBuilder();
createStadium({ quality: 'high', atlas: null }).build(venue, seats);

test('the Performance tier: whole figures in the first rows beside you, the light one behind them, one program', () => {
  const c = createCrowd(seats, { quality: 'low' });
  const front = c.far.find((m) => m.name === 'crowd-front');
  const rest = c.far.find((m) => m.name === 'crowd');
  const tri = (m) => m.geometry.attributes.position.count / 3;
  assert.equal(tri(front), CROWD_TRIS.full);
  assert.equal(tri(rest), CROWD_TRIS.end);
  assert.ok(front.count > 150 && front.count < 260, `${front.count} people`);
  assert.equal(front.material.customProgramCacheKey(), rest.material.customProgramCacheKey());
  const near = seats.filter((s) => s.long && s.row < FRONT.rows && playDist(s.x, s.y + 1, s.z) < FRONT.dist);
  assert.ok(front.count <= near.length);
  const spent = front.count * tri(front) + rest.count * tri(rest) - c.count * CROWD_TRIS.lite;
  assert.ok(spent > 10000 && spent < 21000, `${spent} triangles more than the light figure everywhere`);
});

test('the right wall: a photographers\' hatch and a service door, built where the names on the dado leave room', () => {
  const at = (z0, z1, y0, y1) => {
    let n = 0;
    for (let i = 0; i < venue.vertexCount; i++) {
      const [x, y, z] = [venue.pos[i * 3], venue.pos[i * 3 + 1], venue.pos[i * 3 + 2]];
      if (x > WALL.x - 0.4 && x < WALL.x + 0.9 && z > z0 && z < z1 && y > y0 && y < y1) n++;
    }
    return n;
  };
  assert.ok(at(HATCH.z - HATCH.w / 2 - 0.1, HATCH.z + HATCH.w / 2 + 0.1, HATCH.y0 - 0.05, HATCH.y1 + 0.05) > 100, 'the hatch and its two photographers');
  assert.ok(at(SERVICE_DOOR.z - SERVICE_DOOR.w, SERVICE_DOOR.z + SERVICE_DOOR.w, 0, SERVICE_DOOR.h + 0.3) > 20, 'the door');
});

test('clay by day: its shade takes more of the sky, blue first', () => {
  for (const [id, s] of Object.entries(DAY_SHADE)) assert.ok(s[2] >= s[1] && s[1] >= s[0] && s[2] <= 0.25, id);
  assert.ok(DAY_SHADE.clay[2] > 0.1);
});

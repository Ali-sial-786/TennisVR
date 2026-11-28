// The chair umpire and line judges for one point attempt.
//
// The game makes a new Referee for every serve attempt (serveNumber 1 or 2)
// and feeds it what the ball did: racket hits, bounces, net contacts, walls
// and the ball coming to rest. Each handler returns null while play goes on,
// or a Decision the moment the attempt is settled:
//   {type:'fault'|'let'|'point', winner?, reason, call, detail?}
// After a Decision the referee is 'over' and ignores everything else.
//
// The referee only starts listening once the server's racket meets the ball:
// a dropped toss is the game's business, not a fault.
//
// Line calls use the ball's centre at the bounce. A ball is in when its centre
// lies within the outer edge of the line plus LINE_TOLERANCE: a real ball
// squashes into a footprint a few cm across, and touching any part of the
// line is in. The centre service line is shared: half of its 5 cm belongs to
// each service box.
import { NEAR, FAR, other, zSign, COURT } from '../core/constants.js';

export const LINE_TOLERANCE = 0.03;

// Painted service box (to the outer edges of its lines) that a serve from
// `server` on `serveSide` must land in. The deuce court is the server's right
// as they face the net: x > 0 for the NEAR server (facing -z), x < 0 for the
// FAR server (facing +z). The target box is diagonally opposite.
export function serviceBox(server, serveSide) {
  const halfCentre = COURT.lineWidth / 2;
  const xs = (server === NEAR ? -1 : 1) * (serveSide === 'ad' ? -1 : 1); // sign of x in the target box
  const zs = zSign(other(server));
  const xMin = xs < 0 ? -COURT.singlesHalf : -halfCentre;
  const xMax = xs < 0 ? halfCentre : COURT.singlesHalf;
  const zMin = zs < 0 ? -COURT.serviceLine : 0;
  const zMax = zs < 0 ? 0 : COURT.serviceLine;
  return { xMin, xMax, zMin, zMax };
}

// Is a bounce at `position` in?
//   opts.service = {server, serveSide}: must be in that serve's box
//   opts.side    = NEAR | FAR: must be in that half of the singles court
//   neither      : anywhere in the singles court
// The net edge has no tolerance: a ball exactly under the net is not over.
export function isIn(position, opts = {}) {
  const x = position.x;
  const z = position.z;
  const t = opts.tolerance ?? LINE_TOLERANCE;
  if (opts.service) {
    const b = serviceBox(opts.service.server, opts.service.serveSide);
    if (x < b.xMin - t || x > b.xMax + t) return false;
    if (b.zMax === 0) return z < 0 && z >= b.zMin - t;
    return z > 0 && z <= b.zMax + t;
  }
  if (Math.abs(x) > COURT.singlesHalf + t) return false;
  if (Math.abs(z) > COURT.halfLength + t) return false;
  if (opts.side === NEAR) return z > 0;
  if (opts.side === FAR) return z < 0;
  return true;
}

// Which half a bounce is on; z === 0 counts as neither (returns null).
const halfOf = (z) => (z > 0 ? NEAR : z < 0 ? FAR : null);

export class Referee {
  constructor({ server = NEAR, serveSide = 'deuce', serveNumber = 1 } = {}) {
    this.server = server;
    this.receiver = other(server);
    this.serveSide = serveSide;
    this.serveNumber = serveNumber;
    this.phase = 'serve';
    this.lastHitter = null;
    this.bounces = 0; // legal bounces since the last hit (0 or 1)
    this.rallyLength = 0; // legal hits, serve included
    this.isServeInPlay = false; // the serve landed in the box (stays true for the rest of the point)
    this.returned = false; // the receiver has hit the ball
    this.letPending = false; // serve clipped the tape
    this.netTouched = false; // ball touched the net since the last hit
    this.netKind = null;
    this.decision = null;
  }

  get isOver() {
    return this.phase === 'over';
  }

  _end(d) {
    this.phase = 'over';
    this.decision = d;
    return d;
  }

  _point(winner, reason, call = '', detail) {
    const d = { type: 'point', winner, reason, call };
    if (detail) d.detail = detail;
    return this._end(d);
  }

  _fault(reason) {
    if (this.serveNumber >= 2) {
      return this._end({ type: 'point', winner: this.receiver, reason: 'double-fault', call: 'DOUBLE FAULT', detail: reason });
    }
    return this._end({ type: 'fault', reason, call: 'FAULT' });
  }

  // The hitter's shot failed (didn't land in the opponent's court).
  // A failed return of serve is a service winner for the server.
  _error(cause) {
    const winner = other(this.lastHitter);
    const call = cause === 'net' ? 'NET' : 'OUT';
    if (this.rallyLength === 2 && this.lastHitter === this.receiver) {
      return this._point(winner, 'service-winner', call, cause);
    }
    return this._point(winner, cause, call);
  }

  // The ball beat the player it was hit to (second bounce, wall or rest
  // after a good bounce).
  _winner(detail) {
    if (!this.returned) return this._point(this.server, 'ace', '', detail);
    return this._point(this.lastHitter, 'winner', '', detail);
  }

  onHit(side) {
    if (this.phase === 'over') return null;
    if (this.phase === 'serve') {
      if (side !== this.server) return null;
      this.phase = 'serveFlight';
      this.lastHitter = side;
      this.rallyLength = 1;
      return null;
    }
    if (this.phase === 'serveFlight') {
      if (side === this.receiver) return this._point(this.server, 'volleyed-serve', '');
      return this._fault('double-hit');
    }
    // rally
    if (side === this.lastHitter) return this._point(other(side), 'double-hit', '');
    this.lastHitter = side;
    this.bounces = 0;
    this.netTouched = false;
    this.netKind = null;
    this.rallyLength++;
    if (side === this.receiver) this.returned = true;
    return null;
  }

  onNet(kind) {
    if (this.phase === 'over' || this.phase === 'serve') return null;
    this.netTouched = true;
    this.netKind = kind;
    if (this.phase === 'serveFlight' && kind === 'tape') this.letPending = true;
    return null;
  }

  onBounce(position) {
    if (this.phase === 'over' || this.phase === 'serve') return null;
    if (this.phase === 'serveFlight') {
      if (isIn(position, { service: { server: this.server, serveSide: this.serveSide } })) {
        if (this.letPending) return this._end({ type: 'let', reason: 'net-cord', call: 'LET' });
        this.phase = 'rally';
        this.bounces = 1;
        this.isServeInPlay = true;
        return null;
      }
      const ownHalf = halfOf(position.z) !== this.receiver;
      const neverCrossed = ownHalf || (this.netTouched && this.netKind !== 'tape');
      return this._fault(neverCrossed ? 'net' : 'out');
    }
    // rally
    if (this.bounces === 0) {
      const target = other(this.lastHitter);
      if (isIn(position, { side: target })) {
        this.bounces = 1;
        return null;
      }
      return this._error(halfOf(position.z) === target ? 'out' : 'net');
    }
    return this._winner('double-bounce');
  }

  onWall() {
    if (this.phase === 'over' || this.phase === 'serve') return null;
    if (this.phase === 'serveFlight') return this._fault('out');
    if (this.bounces === 0) return this._error('out');
    return this._winner('wall');
  }

  onRest() {
    if (this.phase === 'over' || this.phase === 'serve') return null;
    if (this.phase === 'serveFlight') return this._fault(this.netTouched ? 'net' : 'out');
    if (this.bounces === 0) return this._error(this.netTouched ? 'net' : 'out');
    return this._winner('rest');
  }
}

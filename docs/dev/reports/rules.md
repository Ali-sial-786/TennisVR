# RULES worker report (src/game/score.js, src/game/referee.js) — read the source for full detail

## score.js — `class MatchScore`
constructor({setsToWin = 1, tiebreakAt = 6, firstServer = NEAR} = {})
pointWonBy(side) -> events[] ([] for an ordinary point). Order: game, set, match, tiebreak-start, change-ends.
 {type:'game', winner, games:[n,f], server, broken, tiebreak}, {type:'set', winner, games, setIndex, tiebreak?},
 {type:'match', winner, sets}, {type:'tiebreak-start'}, {type:'change-ends'}, {type:'deuce'}, {type:'advantage', side}
Getters: server, receiver, serveSide ('deuce'|'ad'), isTiebreak, isOver, winner, sets, games{near,far}, points{near,far},
 setsWon, pointsInGame, pointsPlayed, setNumber, gamePointFor, isBreakPoint, setPointFor, matchPointFor.
pointsText(): server first: '15–30', 'Deuce', 'Ad In'/'Ad Out', tiebreak '5–4'.
callText(names?={near:'You',far:'Opponent'}): 'Fifteen–love', 'Thirty all', 'Deuce', 'Advantage <name>', 'Game <name>',
 'Game and set <name>', 'Game, set and match <name>', tiebreak 'Four–one <leader>'.
snapshot() -> {sets, points:{near,far} strings, server, serveSide, isTiebreak, isOver, winner, setsWon, setsToWin, text}
clone(), reset().

## referee.js
LINE_TOLERANCE = 0.03; serviceBox(server, serveSide) -> {xMin,xMax,zMin,zMax}; isIn(position, {service?:{server,serveSide}, side?, tolerance?})
class Referee: constructor({server = NEAR, serveSide = 'deuce', serveNumber = 1} = {})
 onHit(side), onBounce(position), onNet(kind), onWall(), onRest() -> null | Decision {type:'fault'|'let'|'point', winner?, reason, call, detail?}
 state: phase ('serve'|'serveFlight'|'rally'|'over'), server, receiver, serveSide, serveNumber, lastHitter, bounces, rallyLength,
 isServeInPlay, returned, letPending, netTouched, decision, isOver.
Notes:
- Before the server's hit (phase 'serve') everything is ignored except onHit(server).
- New Referee per serve attempt. On 'fault' → new one with serveNumber 2. On 'let' → same serveNumber.
- reasons: 'ace', 'service-winner' (receiver touched the serve but return failed; call 'OUT'/'NET'), 'winner' (detail 'double-bounce'|'wall'|'rest'),
  'out', 'net', 'double-fault' (detail = fault reason), 'double-hit', 'volleyed-serve'. Key line calls on `call`, not `reason`.

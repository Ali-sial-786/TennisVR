# UI + AUDIO worker report (index.html, src/ui/*, src/audio/audio.js) — read the source headers for full detail

Integrator must know:
- index.html already wires `#toggle` and `?nopanel` inline; main.js must NOT bind #toggle again. `window.tennisPanel.show()/.hide()`.
  It has #app, #panel, #vr-slot (mount three's VRButton there; CSS restyles it), #status. Control ids == settings keys.
- Add `menu.object3D` to the scene root (not the locomotion rig); poses passed to open()/update() are WORLD poses.
- Scoreboard.set() allocates → call only on change; draw() every frame is free when clean.
- Crowd buffers are built ~155 ms after resume(); early applause is silent, early crowd('ambient') starts when ready.

settings.js: DEFAULT_SETTINGS (16 keys: hand, mode, difficulty, surface, sets, turnMode, snapDeg, vignette, moveSpeed, gripRollDeg,
 gripPitchDeg, gripOffsetMm, swingScale, tossAssist, volume, voice), STORAGE_KEY, SETTING_OPTIONS[key] ({type:'choice',label,choices:[{value,label}]} |
 {type:'range',label,min,max,step,format} | {type:'bool',label}), loadSettings(opts?) (storage + URL overrides), saveSettings(settings),
 bindSettingsPanel(root, settings, onChange(key, value)) -> {refresh()}, validateSetting(key, raw), validateSettings(obj), queryOverrides(search),
 formatSetting(key, value), cycleSetting(key, value, dir=1).
 VR menu press: s[k] = cycleSetting(k, s[k]); menu.setItems(... value: formatSetting(k, s[k]) ...).

Scoreboard: new Scoreboard({width=3.2, height=1.6}); mesh, texture, canvas; set(snapshot | null, extras {names:{near,far}, info, sub, mode}); draw(); dispose().
 Takes MatchScore.snapshot() as is. snapshot=null → practice board.
Callout: new Callout(); object3D; show(text, {sub, color='#fff', seconds=1.6}); update(dt, camera); clear(); active.
VRMenu: new VRMenu({items:[{id,label,value?,tone?:'primary'|'danger'}], title='Paused', footer}); setItems(items); setTitle(title, footer?);
 open(headPose {position, quaternion}); close(); update(aimPoseWorld|null, triggerPressed) -> id|null; object3D (contains the laser); isOpen; hoveredId; hoverChanged.
GameAudio: new GameAudio({volume=0.8, voice=true}); resume(); setVolume(v); setVoiceEnabled(b); setListener(position, forward, up);
 hit({speed, quality:'sweet'|'strings'|'frame'|'throat'|'handle', position}); bounce({speed, surface (id string), position}); net({kind, speed, position});
 crowd('ambient'|'applause'|'bigApplause'|'gasp'|'groan'|'stop'); hush(seconds=12); unhush(); say(text); step({surface, intensity, position}); click(select).

## Round 8 integration: the caption slot

About a dozen producers share the one caption slot in front of you (the
ready step's and the lesson's panels are separate). Before this, any
newcomer cut the current caption after 0.45 s (`MIN_HOLD`), the slot froze
whenever the game was paused (a room check, a held card), and a one-time
notice whose flag was cleared when it was *queued* could be cut and lost.
Now every caption has a class (`src/ui/callout.js` `CAPTION_CLASS`), the
presenter tells the slot when it is between points (`quiet`) and which gap
between points it is in (`gap`, one more at each decided point), and
main.js tells it while the ready step or the lesson runs (`lessonActive`).

| Class | Captions | Rules |
| --- | --- | --- |
| urgent (4) | "Ready…" after a system overlay, "Something went wrong" (both `force`: at once); the Hawk-Eye "CHALLENGE?" prompt; the room's "Step back to the middle of your space" while its hold lasts | take the slot from anything lower after `MIN_HOLD` (forced ones at once); a card or notice they cut comes back after them |
| card (3) | the pre-match / format card, the end screen, the practice and ball-machine summaries, the ball machine's "another round" prompt, the tournament's draw and trophy panels | wait for you; never dropped; one card cuts another after `MIN_HOLD` as before; the trigger OK acts only on the card that is drawn now (main.js `cardDrawn`) |
| call (2) | point calls (OUT, FAULT, ACE …), GAME / SET / MATCH, the score caption before a serve (`now`: only into an empty slot), the serve hint, the toss prompt, Easy's toss hint, the ball machine's first-ball instruction | cut one another after `MIN_HOLD` as before; a call that waited `WAIT_MAX` (2.5 s: held, or behind a higher class) is stale and dropped |
| notice (1) | the coach's suggestion, the blink and stick notices, "Graphics adjusted", "Height set for you", "Floor looks off", "Racket looks tilted?", "Hold B / Y for the menu" | start only between points, never in the ready step or the lesson, at most one in a gap between points; up for at least 3 s or 0.35 s a word; never cut by another notice, never dropped (a call or card that cuts one puts it back, first of its class; `clear()` keeps them); `onDone` runs only once one has been up its whole time, and the one-time flags (`blinkNotice`, `moveNotice`, the Align offer, the graphics note) are cleared there |

The slot ages on real time whenever the pause menu is not open (the
presenter passes the frame's real dt), so a room check or a held card no
longer freezes the caption over it. At match point the coach's suggestion is
a line on the end screen (`card.advice`) rather than a caption the match's
calls would cut. Tests: `test/round8Review.test.js` (A4 / A5: every producer
at once, their order, durations and that nothing is lost; the real-time
ageing; the coach at match point).

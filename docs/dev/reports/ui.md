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

// The chair umpire's voice: the browser's speechSynthesis, made as calm and
// as safe as that API allows, plus a classifier the fallback cues use.
//
// - Voice: picked deterministically from the voice list by a score (English,
//   en-GB first then en-US, local voices only: a network voice would send
//   the call text off the device, so it is never chosen; "natural" /
//   "neural" / "enhanced" / "premium" voices first; then by name). The list
//   often arrives late (voiceschanged), so the choice is redone when it does.
//   Polish pass 2: the choice is made once and remembered (VOICE_STORAGE:
//   the voice's name); while that voice is still in the list it is the one
//   used, so the umpire never changes voice between sessions. Apple's
//   character voices (Eddy, Flo, Grandma, Reed, Rocko, Sandy, Shelley, ...),
//   child and novelty voices are never chosen.
// - Delivery: rate 0.9, pitch 0.92: measured and a little low.
// - Never stale: every call cancels whatever is still being spoken; nothing
//   queues behind it.
// - Never blocks play: the first speak() can stall the main thread while the
//   platform's engine starts (Android TTS on the Quest), so prime() speaks a
//   silent utterance on the user gesture that starts the audio, long before
//   the first call.
// - Availability: `state` is 'unknown' until the primer reports back:
//   'ok' when the engine started it, 'none' when there is no engine, no
//   English voice, or it failed / never started within 2.5 s. GameAudio
//   plays its non-speech cues while the state is 'none'.

const LINE_CALL = /^(out|fault|let|double fault|foot fault|net)\b/i;
export const VOICE_STORAGE = 'tennisvr.umpireVoice';

// What kind of call a text is: 'line' (Out, Fault, Let: shouted by line
// judges, allowed during play), 'game' / 'set' / 'match' (end of a game,
// set, match) or 'score' (any other score call).
export function callKind(text) {
  const s = String(text || '').trim();
  if (LINE_CALL.test(s)) return 'line';
  if (/^game,? set and match\b/i.test(s)) return 'match';
  if (/^game and set\b/i.test(s)) return 'set';
  if (/^game\b/i.test(s)) return 'game';
  return 'score';
}

// Score a voice for the chair: higher is better; -1 = never use it.
export function voiceScore(v) {
  if (!v) return -1;
  const lang = String(v.lang || '').replace('_', '-').toLowerCase();
  const name = String(v.name || '');
  if (!lang.startsWith('en')) return -1;
  if (v.localService === false) return -1; // network voice: the call text would leave the device
  let s = 10;
  if (lang === 'en-gb') s += 40;
  else if (lang === 'en-us') s += 30;
  else if (/^en-(au|ie|nz|ca|za)/.test(lang)) s += 20;
  if (/natural|neural|enhanced|premium|wavenet/i.test(name)) s += 25;
  if (/\b(daniel|george|arthur|oliver|ryan|thomas|malcolm|male)\b/i.test(name)) s += 6; // calm, low voices first
  if (/compact|novelty|whisper|bad news|good news|bells|boing|bubbles|cellos|zarvox|trinoids|albert|jester|organ|superstar|wobble|deranged|hysterical|bahh|ralph|junior|princess|child|kid\b/i.test(name)) s -= 60;
  // (polish pass 2) Apple's character voices: novelty for an umpire
  if (/\b(eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i.test(name)) s -= 40;
  if (v.default) s += 2;
  return s;
}

// The best voice in a list, deterministically (score, then name).
export function pickVoice(list) {
  let best = null;
  let bestScore = -1;
  for (const v of list || []) {
    const s = voiceScore(v);
    if (s < 0) continue;
    if (s > bestScore || (s === bestScore && String(v.name) < String(best.name))) {
      best = v;
      bestScore = s;
    }
  }
  return best;
}

export class UmpireVoice {
  // env: {synth: speechSynthesis-like, Utterance: constructor} (tests inject
  // fakes); defaults to the browser's.
  constructor(env = null) {
    let synth = null;
    let Utt = null;
    // (polish pass 2) where the chosen voice's name is kept: env.storage (tests), else localStorage
    this._storage = env && 'storage' in env ? env.storage : typeof localStorage !== 'undefined' ? localStorage : null;
    try {
      synth = env ? env.synth : typeof speechSynthesis !== 'undefined' ? speechSynthesis : null;
      Utt = env ? env.Utterance : typeof SpeechSynthesisUtterance !== 'undefined' ? SpeechSynthesisUtterance : null;
    } catch {
      synth = null;
    }
    this.synth = synth && Utt ? synth : null;
    this.Utterance = Utt;
    this.state = this.synth ? 'unknown' : 'none';
    this.voice = null;
    this.rate = 0.9;
    this.pitch = 0.92;
    this.volume = 1;
    this.primed = false;
    this.current = null;
    this._timer = null;
    this._voicesSeen = false;
    if (this.synth) {
      const refresh = () => this._refreshVoice();
      try {
        if (this.synth.addEventListener) this.synth.addEventListener('voiceschanged', refresh);
        else this.synth.onvoiceschanged = refresh;
      } catch {
        /* ignore */
      }
    }
  }

  get available() {
    return this.state !== 'none';
  }

  _refreshVoice() {
    if (!this.synth) return null;
    try {
      const list = this.synth.getVoices() || [];
      if (list.length) this._voicesSeen = true;
      // (polish pass 2) the voice chosen before, while it is still here and usable; else the best, remembered
      let kept = null;
      try {
        const name = this._storage ? this._storage.getItem(VOICE_STORAGE) : null;
        if (name) kept = list.find((v) => v && v.name === name && voiceScore(v) >= 0) || null;
      } catch {
        kept = null;
      }
      this.voice = kept || pickVoice(list);
      if (this.voice && !kept) {
        try {
          if (this._storage) this._storage.setItem(VOICE_STORAGE, String(this.voice.name));
        } catch {
          /* storage blocked: chosen again next time, the same way */
        }
      }
      // the list is in and holds no English voice we may use: no umpire voice
      if (this._voicesSeen && !this.voice) this.state = 'none';
      else if (this.voice && this.state === 'none') this.state = 'ok'; // a usable voice arrived late
    } catch {
      /* keep what we had */
    }
    return this.voice;
  }

  // On the user gesture that starts audio: start the engine with a silent
  // utterance so the first real call does not stall. Safe to call often.
  prime(timeoutMs = 2500) {
    if (!this.synth || this.primed) return;
    this.primed = true;
    try {
      this._refreshVoice();
      const u = new this.Utterance('Quiet, please.');
      if (this.voice) u.voice = this.voice;
      u.lang = this.voice ? this.voice.lang : 'en-GB';
      u.volume = 0;
      u.rate = 1.4;
      let settled = false;
      const ok = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.state === 'unknown') this.state = 'ok';
      };
      const fail = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        // the primer failed or never started: without a known voice nothing will speak
        if (this.state === 'unknown') this.state = this.voice ? 'ok' : 'none';
      };
      u.onstart = ok;
      u.onend = ok;
      u.onerror = fail;
      const timer = setTimeout(() => {
        this._refreshVoice();
        fail();
      }, timeoutMs);
      this.synth.speak(u);
    } catch {
      this.state = 'none';
    }
  }

  // Speak now, cancelling anything older. Returns false if nothing was said.
  // onEnd (optional): called once when this call ends or fails (not when a
  // newer call cancels it): GameAudio lifts the crowd's duck with it.
  speak(text, volume = this.volume, onEnd = null) {
    if (!this.synth || this.state === 'none' || !text) return false;
    try {
      if (!this.voice) this._refreshVoice();
      if (this.state === 'none') return false;
      const busy = this.synth.speaking || this.synth.pending;
      if (busy) this.synth.cancel();
      const u = new this.Utterance(String(text));
      if (this.voice) u.voice = this.voice;
      u.lang = this.voice ? this.voice.lang : 'en-GB';
      u.rate = this.rate;
      u.pitch = this.pitch;
      u.volume = Math.max(0, Math.min(1, volume));
      if (onEnd) {
        let done = false;
        u.onend = u.onerror = () => {
          if (done || this.current !== u) return;
          done = true;
          onEnd();
        };
      }
      this.current = u;
      const go = () => {
        if (this.current === u) this.synth.speak(u);
      };
      // Chrome on Android can drop a speak() issued in the same task as cancel()
      clearTimeout(this._timer);
      if (busy) this._timer = setTimeout(go, 40);
      else go();
      return true;
    } catch {
      return false;
    }
  }

  cancel() {
    clearTimeout(this._timer);
    this.current = null;
    try {
      if (this.synth) this.synth.cancel();
    } catch {
      /* ignore */
    }
  }
}

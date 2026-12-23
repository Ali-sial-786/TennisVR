// The sound banks a rally does not need first (the crowd, steps, stings),
// synthesised off the page's thread (audio.js _startWorker). Their longest
// single steps took 10-34 ms on a desktop, whatever the slice's budget: a
// visible hitch in a headset session started before they were done. The same
// jobs from the same seeds in the same order as audio.js would run them, so
// the samples are identical; the page still turns each into an AudioBuffer.
//
// in: {seed, names}; out, per bank and in order: {name, pcm, settle, rev, ms}
import { jobList, runJob, settlesOf, backwards, SETTLES } from './audio.js';

self.onmessage = (e) => {
  const { seed, names } = e.data;
  const want = new Set(names);
  const store = Object.create(null); // name -> pcm: a later job may read an earlier one's (the clap grains)
  for (const j of jobList(seed)) {
    if (!want.has(j.name)) continue;
    const t = performance.now();
    const pcm = runJob(j, store);
    const settle = SETTLES.test(j.name) ? settlesOf(pcm, Array.isArray(pcm[0])) : null;
    const rev = j.name === 'murmur' ? pcm.map(backwards) : null;
    const move = new Set();
    if (j.name === 'grains') store.grains = pcm; // (kept here as well: copied, not moved)
    else {
      const walk = (v) => (ArrayBuffer.isView(v) ? move.add(v.buffer) : Array.isArray(v) && v.forEach(walk));
      walk(pcm);
      if (rev) walk(rev);
    }
    self.postMessage({ name: j.name, pcm, settle, rev, ms: performance.now() - t }, [...move]);
  }
  self.close();
};

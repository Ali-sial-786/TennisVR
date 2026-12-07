// Node flags for a child process that measures heap allocation per call
// (V8's used-heap counter before and after a loop).
//
//   --expose-gc                   gc() before the measured loop
//   --min/--max-semi-space-size   a 64 MB young generation: a scavenge (which
//                                 would hide garbage) is rare in the window
//   --single-threaded             no background threads at all, so nothing in
//                                 the measurement depends on timing:
//     * the optimising compiler runs on the main thread when a function gets
//       hot (by call count), not on a background thread that finishes "some
//       time later". With concurrent compilation, a busy machine (the full
//       test suite runs files in parallel) left the measured loop in
//       unoptimised code, which boxes every double it passes: 78 B per
//       PerfGovernor.feed, 16-114 B per HitFlash frame, where the optimised
//       code allocates nothing. Reproduced on an idle machine with
//       --concurrent-recompilation-delay=200; with these flags the readings
//       are identical with or without that delay.
//     * no concurrent marking or sweeping moves the counter behind our back.
// It measures the same optimised code the game runs, so the guarantee is
// unchanged; it only stops the reading from depending on CPU load.
export const ALLOC_FLAGS = Object.freeze(['--expose-gc', '--no-deprecation', '--single-threaded', '--min-semi-space-size=64', '--max-semi-space-size=64']);

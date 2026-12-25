// Decode a Session report code (the "XXXX-XXXX-XX" on the pause menu's Session
// report page, or on the landing page after a session) into its numbers.
//
//   node tools/decode-report.mjs ESKA-Z519-N0 [more codes...]
//
// The encoding is documented in docs/dev/reports/session-report.md and
// implemented in src/ui/sessionReport.js (encodeReport / decodeReportCode).
import { decodeReportCode } from '../src/ui/sessionReport.js';

const codes = process.argv.slice(2);
if (!codes.length) {
  console.log('usage: node tools/decode-report.mjs XXXX-XXXX-XX [...]');
  process.exit(2);
}
let bad = 0;
for (const code of codes) {
  const r = decodeReportCode(code);
  if (!r) {
    console.log(`${code}: not a report code (10 characters, 8 before perf pass 8, of 0-9 A-Z without I, L, O, U)`);
    bad++;
    continue;
  }
  console.log(`${code.toUpperCase()}`);
  for (const [k, v] of Object.entries(r.text)) console.log(`  ${k.padEnd(22)} ${v}`);
  console.log(`  ${'raw fields'.padEnd(22)} ${JSON.stringify(r.fields)}`);
}
process.exit(bad ? 1 : 0);

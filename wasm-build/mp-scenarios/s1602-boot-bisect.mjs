// Copyright (C) 2025-2026 Virtastic - https://virtastic.app
// SPDX-License-Identifier: GPL-3.0-or-later | part of opentes3
// s1602: SINGLE-CLIENT BOOT BISECT for the hotfix 13 boot hang (OT3-1065,
// docs/graphics-overhaul/hotfix13-boot-hang.md). Boots ONE retail client at Seyda Neen with the
// page query from BISECT_QUERY (or S1602_QUERY, which run-harness.sh passes into the container;
// default empty = baseline), waits up to 180 s for Joined, and logs the boot timeline while it
// waits: the loading screen's title/status, window.__omwBoot marks (incl. the first frame), and
// the GL counters (programsNew / linkMs / linkMaxMs, as the [telemetry] line prints them).
// Every eval is bounded (a main thread spinning in a link or a call_once cannot answer).
// The last line is the verdict the driver ~/opentes3-work/bin/boot-bisect.sh greps:
//   [bisect] verdict query=<q> joined in N s   |   [bisect] verdict query=<q> hung (...)
// RETAIL DATA REQUIRED. Run alone: HARNESS_LANES=1 HARNESS_RETRY=0.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
export const JOIN_TIMEOUT_MS = 180_000;
export const POLL_MS = 5_000;
export const bootTimeoutMs = JOIN_TIMEOUT_MS + 60_000;
export const managedPeer = true;

/** The bisect query, without a leading ? or &. BISECT_QUERY wins over S1602_QUERY. */
export function bisectQuery(env) {
  const q = String(env.BISECT_QUERY || env.S1602_QUERY || '').trim();
  return q.replace(/^[?&]+/, '');
}
/** As launchClient's extraParams (appended to the page's own query). */
export function extraParams(q) { return q ? '&' + q : ''; }
export function verdictLine(q, joinedMs, lastScreen) {
  const label = q || '(baseline)';
  return joinedMs != null
    ? `[bisect] verdict query=${label} joined in ${(joinedMs / 1000).toFixed(1)} s`
    : `[bisect] verdict query=${label} hung (no Joined in ${JOIN_TIMEOUT_MS / 1000} s; last screen: ${lastScreen || '?'})`;
}

const SAMPLE = `JSON.stringify({
  st: String((window.omw && window.omw.state && window.omw.state.state) || ''),
  title: String((document.getElementById('ld-title') || {}).textContent || ''),
  status: String((document.getElementById('ld-status') || {}).textContent || ''),
  boot: window.__omwBoot || null,
  gl: window.__omwGlPerf ? { programsNew: window.__omwGlPerf.programsNew || 0, linkMs: Math.round(window.__omwGlPerf.linkMs || 0), linkMaxMs: Math.round(window.__omwGlPerf.linkMaxMs || 0) } : null,
  tier: (window.__omwTier && window.__omwTier.tier) || null,
  engine: String(window.__ENGINE_VER || '')
})`;

function bounded(p, ms) {
  return Promise.race([p.catch((e) => `ERR ${e.message}`), new Promise((r) => setTimeout(() => r(null), ms))]);
}

export default async function run(ctx) {
  if (!existsSync(join(ROOT, 'play', 'mwdata', 'Morrowind.esm'))) {
    ctx.log('SKIP: play/mwdata/Morrowind.esm absent (retail data required)');
    return;
  }
  const q = bisectQuery(process.env);
  ctx.log(`[bisect] query=${q || '(baseline)'} SMOKE_GL=${process.env.SMOKE_GL || '-'}`);
  const t0 = Date.now();
  // noJoin: return once the page has loaded; this scenario polls for Joined itself so it can log
  // the timeline of a boot that never gets there.
  const a = await ctx.launchClient('bisect', extraParams(q), { retail: true, noJoin: true, joinTimeoutMs: 60_000 });
  let joinedMs = null, lastScreen = '', prev = '';
  while (Date.now() - t0 < JOIN_TIMEOUT_MS) {
    const raw = await bounded(a.eval(SAMPLE), 4_000);
    const t = ((Date.now() - t0) / 1000).toFixed(0);
    if (raw == null) { ctx.log(`[bisect] t=${t}s no answer in 4 s (main thread blocked)`); }
    else if (String(raw).startsWith('ERR ')) { ctx.log(`[bisect] t=${t}s ${raw}`); }
    else {
      const s = JSON.parse(raw);
      lastScreen = [s.title, s.status].filter(Boolean).join(' / ') || s.st;
      const line = `state=${s.st} screen="${lastScreen}" boot=${JSON.stringify(s.boot)} gl=${JSON.stringify(s.gl)} tier=${s.tier}`;
      if (line !== prev) ctx.log(`[bisect] t=${t}s ${line}${s.engine ? ' engine=' + s.engine : ''}`);
      prev = line;
      if (s.st === 'Joined') { joinedMs = Date.now() - t0; break; }
      if (s.st === 'Failed') break;
    }
    await ctx.sleep(POLL_MS);
  }
  for (const l of a.logMatches(/\[(boot|telemetry)\]/).slice(-6)) ctx.log(`[bisect] page ${l}`);
  const v = verdictLine(q, joinedMs, lastScreen);
  ctx.log(v);
  if (joinedMs == null) throw new Error(`${v}\n--- last logs ---\n${a.logTail(30)}`);
  ctx.log('ok: joined');
}

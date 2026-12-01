// Copyright (C) 2025-2026 Virtastic - https://virtastic.app
// SPDX-License-Identifier: AGPL-3.0-or-later | part of opentes3
// OT3-1174 (WR1): the water ripple map sleeps after 4 s without a wake (its two full-map passes ran
// on every exterior frame, away from any water too) and is 512 texels at 5 units a texel, 30 Hz, on
// low (the same area and wave speed as 1024 at 2.5 and 60 Hz, an eighth of the work). Checks: the
// clock header (mwrender/ripplestep.hpp) compiled and run on the host, ripples.cpp's use of it (the
// layout everywhere the size was a constant, the wake's clear), the water shader defines, the
// setting and the page's tier table and switches, and the WebGPU path (dispatch size, permutations).

import test from 'node:test';
import assert from 'node:assert/strict';
import { srcMatch, srcNoMatch } from './srcassert';
import { withPageFns } from './pagecut';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import vm from 'node:vm';
import { tmpDir } from './tmpdirs';

const ROOT = join(import.meta.dirname, '..', '..');
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8');
const opts = existsSync(join(ROOT, 'openmw', 'apps')) && existsSync(join(ROOT, 'play', 'index.html')) ? {} : { skip: 'openmw/ and play/ are not part of the server image' };
const MW = ['openmw', 'apps', 'openmw', 'mwrender'];

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

/** Compiles `body` (a main()) against ripplestep.hpp and runs it; returns its stdout. */
function runHost(t: Any, body: string): string | null {
  const cxx = process.env['CXX'] || 'c++';
  if (spawnSync(cxx, ['--version']).status !== 0) { t.skip('no host C++ compiler'); return null; }
  const dir = tmpDir('ripplestep-');
  const file = join(dir, 't.cpp');
  writeFileSync(file, `#include <cstdio>\n#include <initializer_list>\n#include "${join(ROOT, ...MW, 'ripplestep.hpp')}"\nusing namespace MWRender::RippleStep;\nint main() {\n${body}\n}\n`);
  const exe = join(dir, 't');
  const cc = spawnSync(cxx, ['-std=c++17', '-O0', '-o', exe, file], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stderr);
  const r = spawnSync(exe, [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return r.stdout;
}

test('OT3-1174: the layouts cover the same 2,560 units at the same wave speed; 512 is an eighth of the work', opts, (t) => {
  const out = runHost(t, `for (int n : { 0, 256, 512, 513, 1024, 4096 }) { Layout l = layoutFor(n); std::printf("%d %zu %g %g\\n", n, l.mSize, l.mWorldScale, l.mFrequency); } return 0;`);
  if (out === null) return;
  const rows = Object.fromEntries(out.trim().split('\n').map((l) => { const [n, size, scale, hz] = l.split(' ').map(Number); return [n, { size, scale, hz }]; }));
  assert.deepEqual(rows[512], { size: 512, scale: 5, hz: 30 });
  assert.deepEqual(rows[256], { size: 512, scale: 5, hz: 30 });
  for (const n of [0, 513, 1024, 4096]) assert.deepEqual(rows[n], { size: 1024, scale: 2.5, hz: 60 }, String(n));
  for (const l of [rows[512], rows[1024]]) {
    assert.equal(l.size * l.scale, 2560, 'the same area');
    assert.ok(Math.abs(Math.sqrt(0.28) * l.scale * l.hz - 79.4) < 0.5, 'the same wave speed (0.53 texels a step)');
  }
  assert.equal((rows[1024].size ** 2 * rows[1024].hz) / (rows[512].size ** 2 * rows[512].hz), 8);
});

test('OT3-1174: the map sleeps after 4 s without a stamp (0.98 a step: under 1% left), and before the first', opts, (t) => {
  const out = runHost(t, `std::printf("%d %d %d %d %d %g\\n", asleep(10.0, -1.0), asleep(10.0, 10.0), asleep(14.0, 10.0), asleep(14.01, 10.0), asleep(100.0, 99.5), kSleepAfter); return 0;`);
  if (out === null) return;
  assert.equal(out.trim(), '1 0 0 1 0 4');
  assert.ok(0.98 ** (4 * 60) < 0.01, 'decayed below 1% at 60 Hz');
  assert.ok(0.98 ** (4 * 30) < 0.1, 'and below 10% at 30 Hz (the 512 map)');
});

test('OT3-1174: ripples.cpp sizes everything from the layout, sleeps, and clears the map on waking', opts, () => {
  const cpp = read(...MW, 'ripples.cpp');
  srcMatch(cpp, /mLayout\(RippleStep::layoutFor\(Settings::water\(\)\.mRippleMapSize\)\)/);
  srcMatch(cpp, /mSleepEnabled\(Settings::water\(\)\.mWebRippleSleep\)/);
  // No pass, texture, viewport, dispatch or position math reads the constant any more.
  srcNoMatch(cpp.replace(/\/\/[^\n]*/g, ''), /sRTTSize|sWorldScaleFactor/);
  srcMatch(cpp, /texture->setTextureSize\(static_cast<int>\(mLayout\.mSize\), static_cast<int>\(mLayout\.mSize\)\)/);
  assert.equal(cpp.match(/glDispatchCompute\(static_cast<GLuint>\(mLayout\.mSize \/ 16\)/g)?.length, 2);
  const upd = cpp.slice(cpp.indexOf('void RipplesSurface::updateState'), cpp.indexOf('void RipplesSurface::traverse'));
  srcMatch(upd, /const double updateFrequency = mLayout\.mFrequency;/);
  srcMatch(upd, /if \(mPositionCount > 0\)\s*mLastStampTime = simulationTime;/);
  srcMatch(upd, /if \(mSleepEnabled && RippleStep::asleep\(simulationTime, mLastStampTime\)\)\s*\{[^}]*state\.mPaused = true;\s*return;/);
  // The wake: reset on, the offset off the map, no stamps; the uniform set every stepping frame.
  srcMatch(upd, /if \(mAsleep\)\s*\{[\s\S]*?state\.mReset = true;\s*offset = osg::Vec2f\(4\.f \* size, 4\.f \* size\);\s*mPositionCount = 0;/);
  srcMatch(upd, /getUniform\("rippleReset"\)->set\(state\.mReset \? 1 : 0\)/);
  for (const tree of ['openmw/files/shaders/compatibility', 'fsroot/resources/shaders/compatibility']) {
    const f = read(tree, 'ripples_blobber.frag');
    srcMatch(f, /uniform int rippleReset;/);
    srcMatch(f, /vec4 color = rippleReset != 0 \? vec4\(0\.0\) : texture2D\(imageIn, uv\);/);
  }
  // The compute blobbers read nothing off the map (the wake's offset): GLSL imageLoad gives 0 there, the WGSL load() too.
  srcMatch(read('wasm-build', 'webgpu', 'wgsl', 'templates', 'core', 'ripples_blobber.comp.wgsl'), /if \(any\(t < vec2<i32>\(0\)\) \|\| any\(t >= d\)\) \{\s*return vec4<f32>\(0\.0\);/);
  // The water shader reads the instance's layout.
  const water = read(...MW, 'water.cpp');
  srcMatch(water, /defineMap\["rippleMapWorldScale"\] = std::to_string\(rippleLayout\.mWorldScale\);/);
  srcMatch(water, /defineMap\["rippleMapSize"\] = std::to_string\(rippleLayout\.mSize\) \+ "\.0";/);
  srcMatch(water, /mRipples->mRipples->getRTTSize\(\), mRipples->mRipples->getWorldScaleFactor\(\)/);
  // WebGPU dispatches the instance's size.
  srcMatch(read('wasm-build', 'webgpu', 'osg', 'osg_wgpu_bridge.cpp'), /const std::uint32_t n = static_cast<std::uint32_t>\(surface\.getRTTSize\(\)\);/);
});

/** The page's settings block, run as the page runs it (webgfxsettings.test.ts runs the same slice). */
function pageCfg(search: string, deviceMemory = 8): string {
  const html = read('play', 'index.html');
  const at = html.indexOf('var rW = (typeof window!==');
  const end = html.indexOf("FS.writeFile('/settings.cfg', settingsCfg);", at);
  const ctx: Record<string, unknown> = { window: {}, navigator: { deviceMemory, hardwareConcurrency: 8 }, location: { search }, ENV: {}, append: () => {},
    StreamFS: { engineOpts: () => [], applySetting: (s: string) => s } };
  vm.runInNewContext(`${withPageFns(html, html.slice(at, end))}\nthis.__out = settingsCfg;`, ctx);
  return String(ctx.__out);
}
const waterOf = (cfg: string) => { const a = cfg.indexOf('[Water]\n'); const b = cfg.indexOf('\n[', a + 1); return cfg.slice(a, b); };

test('OT3-1174: the page writes a 512 map on low and 1024 on mid and high; ?ripplemap and ?ripplesleep for the A/B', opts, () => {
  srcMatch(read('openmw', 'files', 'settings-default.cfg'), /\[Water\][\s\S]*\nripple map size = 1024\n[\s\S]*\nweb ripple sleep = true\n/);
  srcMatch(read('openmw', 'components', 'settings', 'categories', 'water.hpp'), /SettingValue<int> mRippleMapSize\{ mIndex, "Water", "ripple map size", makeEnumSanitizerInt\(\{ 512, 1024 \}\) \};/);
  srcMatch(waterOf(pageCfg('?tier=low')), /^ripple map size = 512$/m);
  srcMatch(waterOf(pageCfg('?tier=mid')), /^ripple map size = 1024$/m);
  srcMatch(waterOf(pageCfg('?tier=high')), /^ripple map size = 1024$/m);
  srcMatch(waterOf(pageCfg('?tier=low&ripplemap=1024')), /^ripple map size = 1024$/m);
  srcMatch(waterOf(pageCfg('?tier=high&ripplemap=777')), /^ripple map size = 1024$/m, 'only 512 or 1024');
  srcNoMatch(pageCfg('?tier=low'), /web ripple sleep/);
  srcMatch(waterOf(pageCfg('?tier=low&ripplesleep=0')), /^web ripple sleep = false$/m);
  srcMatch(waterOf(pageCfg('?tier=low&ripplesleep=1')), /^web ripple sleep = true$/m);
});

test('OT3-1174: the WebGPU permutations carry the low tier\'s water and fragment ripple passes at 512', opts, async () => {
  const PERMS = join(ROOT, 'wasm-build', 'webgpu', 'permutations.mjs');
  if (!existsSync(PERMS)) return;
  const m: Any = await import(PERMS);
  const perms = m.permutations();
  const waters = perms.filter(([tp]: [string]) => tp === 'water.frag').map(([, d]: [string, Any]) => `${d.rippleMapSize}@${d.rippleMapWorldScale}`);
  assert.ok(waters.includes('1024.0@2.500000') && waters.includes('512.0@5.000000'), waters.join(' '));
  for (const tp of ['ripples_blobber.frag', 'ripples_simulate.frag']) {
    const sizes = perms.filter(([x]: [string]) => x === tp).map(([, d]: [string, Any]) => d.rippleMapSize).sort();
    assert.deepEqual(sizes, ['1024.0', '512.0'], tp);
  }
});

# Hotfix 13 boot hang: ranked suspects (OT3-1065, read-only triage, 2026-12-04)

Symptom: images `morrowind:h8093645c` / `openmw-mp:h8093645c` (OpenTES3 `8093645c3`), harness on
`SMOKE_GL=angle-gpu` (Mesa Arc). Some clients sit at `booting` for 7+ min at 100% CPU; others in
the same lane join in 17 s. Range read: `git log 16cdd7c51..8093645c3 -- openmw/ play/ wasm-build/webgpu`.
No code was run; this is a reading of the diff.

## First finding: most of the batch is OFF at boot

These new paths do not run on a default boot, so they are unlikely causes unless the scenario's
URL turns them on (check the lane's page query first):

- HDR float scene / filmic / eye adaptation (1bd7910d8): `OMW_HDR_TIER_DEFAULTS = false`,
  settings default false. On only with `?hdr=1|tier`, `?floatscene=1`, `?filmic=1`, `?adapt=1`.
- PBR-lite + materials.yaml (b31d5d9ac, a3f3ece2f): `PBR_TIER_DEFAULTS = false`. The one place
  that could truly spin is `Resource::sharedMaterials` (components/resource/materialsvfs.cpp:16):
  a `std::call_once` that reads the VFS. On wasm pthreads, a main-thread wait on a `call_once`
  held by a loader thread busy-spins (100% CPU), and if that thread's VFS read is proxied to
  the main thread, it deadlocks. It is reached only with `pbr lite = true`
  (shadervisitor.cpp:425, scenemanager.cpp:1127) or generated maps (generatedmaps.cpp:157/249).
  **If the hanging lanes pass `?pbr=1` or `?gennormals=1|2` / `?genmaps=1`, this is suspect #1.**
- Generated normal maps (a7b8918b1): `__genNormals` is 0 unless the query asks for it.
- SSAO / god rays / aerial haze (ad7bbb919, 6d5f00c1b, 7a2de98b6): off without `?ssao=`,
  `?godrays=1`, `?volfog=1`.
- Realistic water (0684fca3d): caustics, colour 2 and foam are off (`REALWATER_TIER_DEFAULTS = false`).

## Ranked suspects among what IS on at default boot

1. **Bigger shader permutation set compiled at the first frames** (stall, not a busy-wait). The
   new global define `weatherLight` (2b09ab81b, renderingmanager.cpp:289) and the new `glowMap`
   slot (3c5b71cde OT3-1170, shadervisitor.cpp:291-293, objects.frag:50/305, objects.vert:33)
   add program variants. objects/terrain/water.frag and fog.glsl all grew. With several
   ANGLE contexts on one Mesa iris device, ANGLE `gl-egl` compiles and links on its own thread,
   and the client's first-frame `getProgramParameter(LINK_STATUS)` blocks. If many links queue at
   once, they can starve one context for minutes. This fits "some clients fine, some stuck".
   Disable: `?wxlight=0` (weather light = false, which drops the define path). `?glowlit=0` only
   changes the emissive setting, not the slot. No page query drops the glowMap permutation.
   Bisect by tier: `?tier=low`.
2. **First-person viewmodel depth** (d3330b62e OT3-1185; `web viewmodel depth = true` by
   default). It adds a `viewmodelDepth` uniform on the scene root (renderingmanager.cpp:435),
   overrides it on the first-person root (npcanimation.cpp:454/592), and adds a vertex-shader
   branch (objects.vert). Every objects program gains an active uniform, and the player's
   first-person setup runs exactly at the booting to Joined step.
   Disable: `?vmdepth=0`.
3. **Shadow cull changes** (6d8b386e0 OT3-1415 `components/sceneutil/webshadowfit.hpp`, called from
   mwshadowtechnique.cpp; ae0b3bded OT3-1670 the reused `_disabledDummyStateSet` in
   `MWShadowTechnique::cull`). The new fit uses a per-view grow-only pow2 size latch. A
   NaN/inf frustum on the first frames could only latch an inf size. Checked: there is no loop. `pow2Ceil` (webshadowfit.hpp:33-37) is a closed form,
   `pow(2, ceil(log2(v)))`, so at worst it gives a bad shadow frame, not a spin. The OT3-1670 placeholder is a single cached StateSet and is harmless on WebGL2.
   Disable: no shadow-only query. Use `?tier=low` (1 map, 512 distance), or an interior start
   (shadows off indoors) to bisect.
4. **Water ripple sleep / fixed step** (9514eee18, 29313150f; on by default). `stepsFor`
   (mwrender/ripplestep.hpp:45) is bounded (at most 2 steps), and a NaN `remaining` only returns 0.
   Low risk. Disable: `?ripplesleep=0&ripplestep=0`, `?ripplemap=1024`.
5. **Weather particle eye fade** (8b5cf3138 OT3-1260, sky.cpp:775; on by default) and additive
   particle sort skip (13a8e6039 OT3-1271). These are per-frame math only. Disable: `?eyefade=0`
   (particle sort: no query).
6. **OpenAL listener throttle** (74c6331a1 OT3-1166, mwsound/listenerthrottle.hpp:30-35, a
   bounded `for` over N floats). It cannot spin. No query; `?mute`-style audio off, if the harness
   has one, rules it out.
7. **Telemetry EM_ASM per frame** (f87512ae4 OT3-1239 page side; 8093645c3 / fce30bda7
   renderingmanager.cpp:912, a synchronous `EM_ASM` every 4th frame; :854 a
   MAIN_THREAD_ASYNC every 120th, only with generated maps). If the frame loop runs on a pthread,
   `EM_ASM` writes the worker's `globalThis`, which is harmless and not proxied. It cannot hang
   boot. No query.
8. **Fog glide** (87bdb56eb OT3-1047, webfog.hpp:45 `ViewGlide`; viewdist.lua passes a snap
   flag) and **stage anims** Lua (abf35f8a7, bounded `ipairs`). Low risk.

## Suggested one-client bisect order

1. Read the hanging client's URL. If it has `pbr`, `gennormals`, `genmaps`, `hdr`, `floatscene`,
   `adapt`, `ssao` or `godrays`, drop those first (the `call_once` spin above).
2. `?vmdepth=0&wxlight=0&eyefade=0&ripplesleep=0&ripplestep=0`: if that joins, halve it.
3. `?tier=low` (fewer shadow maps, smaller variants), then an interior start, for the shadow fit.
4. If all of these still hang, the cause is probably not a hotfix-13 page or engine change.
   Suspect the 3-contexts-on-one-Arc environment (ANGLE gl-egl link contention) and compare
   with `HARNESS_GPU=0` (SwiftShader) on the same images.

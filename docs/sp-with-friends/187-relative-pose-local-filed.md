# 187: a relative move's done-state local was filed, but the moved pose is lost at relog (OT3-1671)

- **Where:** `server/tools/scan-quests.mjs` `menuLocals` -> new `poseLocals` (menu-locals.json, the table of
  findings 171/175: never filed, never replayed, old rows dropped by `ContentTable.isMenuWait`).
- **What:** the desktop save keeps both an object's script-moved pose and its script locals. The browser
  never loads a save: objects come from the content files, and the server replays filed locals. A script whose
  only lasting effect is a relative `Move`/`MoveWorld`/`Rotate`/`RotateWorld` keeps its "already moved" flag in a
  local, so after a relog the flag says moved while the object stands at its content pose:
  - `Shishi_door` (Shishi, the skull switch): `doOnce` 2 -> the platform is back up and the skull never lowers it again.
  - `HolamayanCover` (main-quest monastery entrance): `open` 1 -> the cover stays shut through the dawn/dusk window, then turns the wrong way at close (its SetAtStart heals it afterwards).
  - `BarDoor` (13 shop/tavern bar doors, Balmora, Suran, Vivec, Molag Mar, Tel Branora, Mournhold): `Open` 1 -> the next push swings it the wrong way.
  - `MoveTriolith` (`On` 2), same shape; no placed ref in retail.
- **Reproduce (before):** in Shishi, activate the skull (platform sinks), relog, activate again: nothing moves.
- **Who:** any character who relogs after using one. **Severity:** medium (Shishi blocked path), rest cosmetic/low.
- **Class audit (what the vanilla save holds that we re-derive):** positions/rotations by script (this finding:
  relative ones; absolute SetPos/SetAngle re-derive from locals/globals: plaguerock1-3, tr_weathmachine,
  changewater; world-class crank doors run on the persistent peer, relayed as poses), animation states (finding
  186), scale (only the spriggans' combat SetScale: transient), water levels (OT3-943 own water), door
  open/closed (doors close on cell load in vanilla too), enable/disable and locks (phase refs and facts), item
  conditions on world items (server item state), sound loops (re-started by their scripts each frame).
  Only the relative-pose class was a real gap.
- **Fix:** `poseLocals`: a script with a relative move/turn and no other lasting effect (items, journal, globals or
  other objects' members, enable/disable, SetPos/SetAngle/Position, PlayGroup, water, AI, CellChanged, a menu)
  has every non-zero literal value of its locals listed as a menu-wait value. After a relog the script starts from
  the pose it actually finds (the skull works again, the cover opens at dawn). Retail: shishi_door, holamayancover,
  bardoor, movetriolith (+ cosmetic float/signrotate swing timers, and unplaced test scripts).
- **Proof:** `server/test/menuwaits.test.ts` synthetic + retail checks; 2 fail before, 6/6 after; menuwaits +
  questscan + quests 84/84; tsc clean. Needs a peer rebuild (phase tables). Scenario s1595 (skull, relog, skull
  again; plan test s1595plan 3/3) is written, unrun: its first sweep is the proof.

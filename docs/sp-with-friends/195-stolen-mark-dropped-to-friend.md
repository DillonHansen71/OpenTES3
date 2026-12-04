# 195: a stolen item dropped for a friend arrives clean; the thief keeps the mark

- **Where:** the drop and pick-up path (`objects.lua` drops, `worldstate.ts` ObjectSpawn / ObjectTakeRequest) against
  the stolen registry (`doc.stolen`, OT3-505, `server/src/core/stolen.ts`).
- **What:** a trade and the mail move the stolen marks with the items (`moveStolen`). A drop does not. The dropped net
  object has no owner, so the friend's engine records nothing when it is picked up, and the dropper's registry keeps
  its marks.
- **Reproduce:** steal a silver spoon from Arrille, drop it, and have a friend pick it up. The friend holds a clean
  spoon: an arrest does not take it, and the robbed owner's side sees nothing stolen. The thief keeps a mark for
  a spoon they no longer hold. The registry works per id, so an honest spoon they buy later can be taken on arrest.
- **Who:** friends who pass stolen goods by hand on the floor. This is the same laundering path that 194 closed
  for trades.
- **Severity:** low. Single player has no second player to pick the item up. Dropping a stolen item and picking it up
  yourself stays vanilla.
- **Root cause:** the marks live only in each character's registry, and only trade and mail move them.
- **Fix (open, OT3-1689):** record the dropper's marks for the dropped stack on the player-dropped net object
  (`moveStolen` into a carried list). On an accepted take, move them to the taker. Push the new lists to both
  clients (as `TradeApply.stolen` does) so that the next `PlayerStolen` snapshot does not overwrite them. Needs
  client Lua and the server, and then a rebake.
- **Proof:** none yet. The fix needs a harness scenario: drop a stolen item, have a friend take it, then check both
  `doc.stolen` lists.

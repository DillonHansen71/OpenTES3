# 192: drinking from the Bittercup is noted as an implausible stat raise

- **Where:** `server/src/core/playerstate.ts` (stat_raise signal); retail script `bittercup`.
- **What:** activating the Bittercup and choosing to drink raises the highest attribute by 20 and lowers the lowest
  by 20 (`Player->Mod<Attr>, 20`). The +20 is one step over STAT_IMPLAUSIBLE_STEP (15): one `stat_raise` anomaly.
  `noteGain` ignores causes; an `activate` cause is present but too general to accept on its own.
- **Who:** anyone who drinks from the Bittercup (one-time). **Severity:** low (one observe flag).
- **Status:** open (OT3-1682). Fix direction: a content-derived "this activation's script raises an attribute by N"
  table (scan-quests), accepted only after activating that object.

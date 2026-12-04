---
description: What evidence proves Pico's adapter behavior works, beyond the claims Workbench's verification rule covers.
---

# Adapter evidence

Workbench's verification rule says what evidence each completion claim needs. Pico adds two claims that a green gate never proves:

| Claim | Required evidence | Insufficient |
| --- | --- | --- |
| Adapter behavior works | A real Sesh session exercising it, output read this turn | Unit tests, a hand-driven protocol probe |
| The prototype is complete | Every acceptance criterion in `PROTOTYPE.md` exercised in Sesh | The gate passing, the code looking right |

Telling the user a prototype capability is available is a completion claim too: exercise it in Sesh first.

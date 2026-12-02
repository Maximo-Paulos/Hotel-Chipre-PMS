# Resumen Graphify

Generado: 2026-12-02T22:25:25.265577+00:00
Commit: `4858156a910b228126421cded8277fae444dd0bb`

`graphify summary .graphify/graph.json`:
```text
Graphify First-Hop Summary
Graph: 16403 nodes, 79732 edges, 966 communities, density 0.0006, average degree 9.7216, undirected

Top hubs:
  1. Reservation (degree 545, community 2 Community 2, app/models/reservation.py)
  2. HotelConfiguration (degree 529, community 6 Community 6, app/models/hotel_config.py)
  3. ReservationStatusEnum (degree 481, community 5 Community 5, app/models/reservation.py)
  4. Base (degree 452, community 3 Community 3, app/database.py)
  5. Room (degree 357, community 5 Community 5, app/models/room.py)

Key communities:
  1. Community 0 - Community 0: 514 nodes, 34558 internal edges, density 0.2621; top nodes: edc799f Add FX payment currency and hotel-currency change flow (#130), 56a2230 Merge pull request #127 from Maximo-Paulos/refactor/pms-efficiency-remediation, 46969e1 Improve PMS efficiency and deposit policies [skip render]
  2. Community 1 - Community 1: 413 nodes, 810 internal edges, density 0.0095; top nodes: BaseModel, ReservationSourceEnum, PaymentLinkCreate
  3. Community 2 - Community 2: 382 nodes, 1944 internal edges, density 0.0267; top nodes: Reservation, TransactionTypeEnum, Transaction
  4. Community 3 - Community 3: 312 nodes, 644 internal edges, density 0.0133; top nodes: Base, Base, RuntimeError
  5. Community 4 - Community 4: 289 nodes, 1293 internal edges, density 0.0311; top nodes: AuditActionEnum, SecurityAuditLog, HotelMembership

Next best action: Start with get_neighbors on "Reservation", then use query_graph for the user's specific question.
```
`graphify check-update .`:
```text
[graphify check-update] Graph state looks current for /Users/maximopaulos/AI-Workspace/projects/Hotel-Chipre-PMS/.claude/worktrees/sena-transferencia.
```
Fuente técnica: `.graphify/`. Este artefacto no reemplaza `GRAPH_REPORT.md`.

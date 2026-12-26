# ReliefFlow AI — Security Rules Specification & Red Team Matrix (Phase 2)

> **Status:** Draft (`DRAFT_firestore.rules`) — **not deployed**.
> **Admin Bootstrap:** Option A (manual promotion of a verified Google account's `users/{uid}.role` to `"admin"` in the Firebase Console). No personal emails are hardcoded anywhere in code or rules.

## 1. Data Invariants

1. **Default-deny baseline**: Any unmatched document path denies all reads and writes.
2. **Verified active identity**: Operational reads and writes require a signed-in user with `email_verified == true` and an active `/users/{uid}` document (`active == true`).
3. **No self-promotion**: On `/users/{uid}` create, `role` must be `"responder"` and `active` must be `true`. On self-update, `role` and `active` cannot change. Only an active `admin` can modify another user's `role` or `active` status (admins cannot accidentally demote/deactivate themselves).
4. **PII isolation**: Verified email addresses live exclusively in `/users/{uid}/private/info`, readable only by the owning user or an active `admin`. Only `admin` may list `/users` or `/users/{uid}/private`.
5. **Strict schema & size enforcement**: Every write passes its `isValid[Entity]()` helper enforcing exact required/allowed keys, types, enums, regex IDs (`^[a-zA-Z0-9_\-]+$`, max 128 chars), string length limits, bounded arrays, and numeric caps matching `firebase-blueprint.json` and `server.ts`.
6. **Temporal & author integrity**: Server timestamps (`request.time`) are enforced on `createdAt`, `updatedAt`, `reportedAt` (create), `timestamp` (dispatch), and `seededAt`. `createdByUid` and `updatedByUid` must match `request.auth.uid`; `createdByUid` and `reportedAt` are immutable after creation.
7. **Inventory conservation & restock separation**:
   - Inventory quantities (`available`, `distributed`, `minReserve`) can never be negative.
   - `version` starts at `1` on create (with no `lastDispatchId`) and must strictly increment (`existing().version + 1`) on every update.
   - **Restock (Coordinator+)**: Only `available`, `version`, `updatedByUid`, `updatedAt` change; `available >= existing().available` (prevents disguising an untracked deduction as a restock); `distributed` and `lastDispatchId` remain untouched; **zero** dispatch document reads.
   - **Downward manual correction / reset (Admin only)**: Only `admin` can adjust `available` downward without a dispatch or change `minReserve` / reset `distributed`.
   - Inventory documents cannot be deleted.
8. **Bidirectional atomic dispatch binding (acyclic, O(1) reads)**:
   - `/dispatches/{dispatchId}` and `/dispatches/{dispatchId}/items/{locationId}` are strictly append-only (`update` and `delete` denied), and `items/{locationId}` may only be created in the exact same transaction as its brand-new parent dispatch (`!exists` + `existsAfter` + `createdByUid` + `timestamp == request.time`).
   - **Direction 1 (`dispatch → inventory`)**: Creating `/dispatches/{dispatchId}` verifies via `get()` + `getAfter()` that every resource with `totals[key] > 0` updates `/inventory/{key}` in the exact same transaction with `lastDispatchId == dispatchId`, `version + 1`, exact deduction, exact `distributed` increment, `available >= 0`, `updatedByUid == request.auth.uid`, and `updatedAt == request.time`.
   - **Direction 2 (`inventory → dispatch`)**: Every Coordinator+ dispatch deduction on `/inventory/{key}` requires a brand-new `lastDispatchId` (`!exists(dispPath)` + `existsAfter(dispPath)` + `lastDispatchId != before.lastDispatchId`) where the dispatch doc's `id`, `createdByUid`, `timestamp == request.time`, and `totals[key]` equal the exact deducted amount.
   - Firestore evaluates `getAfter()` against the post-transaction document state without recursively re-running rules, so this two-way binding is **completely acyclic**.
9. **Terminal state locking**: Once an emergency reaches `status == "resolved"`, only an active `admin` can modify or reopen it.
10. **Seed sentinel guard**: `/meta/seed_v1` can only be created or updated by an active `admin` with `seeded == true` and `seededAt == request.time`.

## 2. Role Matrix

| Operation | Unauthenticated | Responder | Coordinator | Admin |
|---|:---:|:---:|:---:|:---:|
| Read own `users/{uid}` & `users/{uid}/private/info` | DENY | ALLOW | ALLOW | ALLOW |
| Create own `users/{uid}` with `role: "responder"` | DENY | ALLOW | ALLOW | ALLOW |
| Read another user's `users/{uid}` or `private/info` | DENY | DENY | DENY | ALLOW |
| List `users` / promote roles / deactivate accounts | DENY | DENY | DENY | ALLOW |
| Read `emergencies`, `facilities`, `inventory`, `dispatches`, `meta/seed_v1` | DENY | ALLOW | ALLOW | ALLOW |
| Create `emergencies` (active, valid schema) | DENY | ALLOW | ALLOW | ALLOW |
| Update own active emergency `aiAnalysis` only | DENY | ALLOW | ALLOW | ALLOW |
| Edit emergency severity, requirements, status | DENY | DENY | ALLOW *(if active)* | ALLOW *(incl. resolved)* |
| Delete `emergencies` | DENY | DENY | DENY | ALLOW |
| Update `facilities.status` only | DENY | ALLOW | ALLOW | ALLOW |
| Create / edit full `facilities` | DENY | DENY | ALLOW | ALLOW |
| Delete `facilities` | DENY | DENY | DENY | ALLOW |
| Restock `inventory` (`available >= existing`, no dispatch needed) | DENY | DENY | ALLOW | ALLOW |
| Decrease `inventory` without dispatch / update `minReserve` / reset `distributed` | DENY | DENY | DENY | ALLOW |
| Delete `inventory` docs | DENY | DENY | DENY | DENY |
| Commit atomic dispatch (`dispatches` ↔ `inventory` two-way tx) | DENY | DENY | ALLOW | ALLOW |
| Update / delete `dispatches` or `dispatches/items` | DENY | DENY | DENY | DENY |
| Write `meta/seed_v1` | DENY | DENY | DENY | ALLOW |

## 3. Adversarial Attack Matrix ("Dirty Dozen" + Two-Way Binding)

| # | Attack Class | Payload / Action | Expected | Rule Gate Blocking It |
|---|---|---|---|---|
| 1 | Self-promotion on signup | Create `users/u1` with `{ role: "admin" }` | `PERMISSION_DENIED` | `incoming().role == 'responder'` |
| 2 | Self-promotion on update | Responder updates own `users/u1` `{ role: "coordinator" }` | `PERMISSION_DENIED` | `affectedKeys().hasOnly(['displayName', 'photoURL', 'updatedAt'])` |
| 3 | Unverified email spoof | Create `emergencies/e1` with `email_verified: false` | `PERMISSION_DENIED` | `isVerifiedUser()` |
| 4 | PII scraping | Responder reads `users/otherUid/private/info` or lists `/users` | `PERMISSION_DENIED` | `request.auth.uid == userId \|\| isAdmin()` |
| 5 | Shadow / ghost field | Coordinator creates `emergencies/e1` with extra `{ isApproved: true }` | `PERMISSION_DENIED` | `keys().hasOnly(...)` inside `isValidEmergency()` |
| 6 | Author spoofing | Responder creates `emergencies/e1` with `createdByUid: "otherUid"` | `PERMISSION_DENIED` | `incoming().createdByUid == request.auth.uid` |
| 7 | Negative inventory | Coordinator updates `inventory/food` to `{ available: -50 }` | `PERMISSION_DENIED` | `data.available >= 0` |
| 8 | Stale / skipped version | Coordinator updates `inventory/food` with `version: existing.version` | `PERMISSION_DENIED` | `incoming().version == existing().version + 1` |
| 9 | Unbacked dispatch (`dispatch → inv`) | Create `dispatches/d1` (`food: 100`) without updating `inventory/food` | `PERMISSION_DENIED` | `inventoryMatchesDispatch()` |
| 10 | Missing dispatch (`inv → dispatch`) | Deduct `inventory/food` (`available -= 100`, `distributed += 100`) with no `dispatches/{id}` | `PERMISSION_DENIED` | `dispatchMatchesInventoryDeduction()` (`existsAfter`) |
| 11 | Replayed dispatch ID | Deduct `inventory/food` pointing `lastDispatchId` at an already-existing dispatch | `PERMISSION_DENIED` | `!exists(dispPath)` & `dispId != before.lastDispatchId` |
| 12 | Mismatched totals | Create `dispatches/d2` (`food: 100`) while deducting `food: 250` from `inventory/food` | `PERMISSION_DENIED` | Exact equality in both helpers |
| 13 | Disguised deduction as restock | Coordinator lowers `inventory/food.available` via restock branch | `PERMISSION_DENIED` | `incoming().available >= existing().available` |
| 14 | Wrong `lastDispatchId` / creator UID | Inventory sets `lastDispatchId: "d-other"` or dispatch sets another user's UID | `PERMISSION_DENIED` | `invAfter.lastDispatchId == dispatchId` & `createdByUid == request.auth.uid` |
| 15 | Tampered dispatch ledger | Admin tries to `update` or `delete` `dispatches/d1` | `PERMISSION_DENIED` | `allow update, delete: if false;` |
| 16 | Resolved emergency reopen | Coordinator edits `emergencies/eResolved` (`status: "resolved"`) | `PERMISSION_DENIED` | `existing().status == 'active'` (only `isAdmin()` overrides) |

## 4. Enterprise Transaction Read-Budget Analysis

- **Restock**: **1** distinct doc access (`users/{uid}`). Zero dispatch reads.
- **Core two-way dispatch** (`dispatches/{id}` + 4 `inventory/{key}` updates): **6** distinct doc paths (`users/{uid}` + 4 inventory docs + `dispatches/{id}`), strictly **O(1)** and far below Firestore's **20-doc** multi-document transaction limit.
- **With `items/{locationId}` subcollection**: Adds 1 `exists(emergencies/{locationId})` lookup per served zone (up to ~14 served zones inside one transaction; larger batches can split across sub-batches in Phase 4 if ever needed).
- **No circular dependency**: `getAfter()` inspects the committed post-write document image and never re-evaluates security rules recursively.

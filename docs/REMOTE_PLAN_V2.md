# Private plan synchronization V2

Supersedes experimental V1 (PR #52); V1 was never deployed. This branch is NOT evidence of production readiness. Do not send live plans before the Worker, migration and designated device have been verified.

## Contract

The private repository is AlbertoRacerro/-Aurelius-Personal. Verify private visibility and choose the explicitly designated client. Read its latest acknowledged state/<client_id>.json. Never copy contents to public GitHub or logs. State is device-owned.

Envelope schema 2: update_id, target_client_id, base_revision, base_data_hash, base_captured_at, generated_at, expires_at (<=24 h), plan (aurelius-plan-patch version 2, id=update_id), optional task_changes array. See CAMPAIGN_PLAN_V2.md. Exact base hash and revision required; no overwrite/automatic retry on conflict. Publish planning/updates/<client_id>.json on private main using expected SHA; never replace unacknowledged updates. The next acknowledged snapshot must include update_id in importedPlans before declaring application. Missing/expired/conflicting updates leave local plan untouched.

- Calendar: days[] entries specify date, exact expectedBlocks, new blocks. Use explicit dates for weekly changes (up to 90 days). Do not rewrite recurring template or old occurrences. A future provisional template may be replaced using the existing narrow local validator. Fixed, started and recorded blocks protected. No overlaps, including adjacent dates.
- Campaigns, new objectives and moves: reuse the existing V2 validator and its revision/dependency rules.
- Task changes: [{id,expected,changes}]. New ordinary task: expected:null, changes:{text,act,priority,intent,due?,importance?}, intent must or want. Existing open task: expected is the exact taskProjection(state,task) from src/remote-plan-contract.js, changes contains only changed fields. Ordinary tasks can change text, act, priority, due, importance and explicit intent. Campaign objectives can change text, priority, importance, due, criterion, estimate range and stage; use moves[] for date assignment. No delete, complete, ledger, reminders, arbitrary settings or credentials. Completed/active tasks protected. Explicit reminder attached to a task prevents remote due change. No task may be edited twice in a patch.
- Undo: user-triggered, last remote patch only, within 24h, compare planning scopes, reject if a modified block has started or a changed task has an intervening attempt. Never delete ledger or replay receipt. No arbitrary backup restore.

## Identity and migration

0005_private_client_bindings.sql creates immutable association for every existing private client, including empty/unbound IDs. Before GitHub access, uploads and delivery must prove the associated push device; pauses also require it. Same endpoint token rotation preserves device ID. If subscription/device ID changes, or an old unbound identity gains push, user explicitly creates a new local identity; old copies stay intact. Never reassign an old ID. Old clients without push remain unbound. If disabling push, a bound client requires a new identity for unbound backup; this conservative tradeoff avoids impersonation. No shared token or VAPID rotation. An existing unbound/paused pre-migration ID cannot be retroactively authenticated.

## Release gate

Deploy with existing authorized worker/upgrade-editorial.sh (applies idempotent migrations, no secret rotation). The public app is opt-in. Confirm new Worker version, then enable in Altro > Memoria privata on designated phone, sync copy, write harmless future patch, open app, verify local result and importedPlans in next private copy. Verify stale/paused/wrong device and undo. No claims of native alarm editing or background instant delivery. LocalStorage CAS is conservative but not a cross-tab transaction; use one designated PWA instance and don't edit the same state simultaneously in multiple tabs. Remote checks occur only while app is foreground/online; old local import remains fallback. Do not infer real device delivery from CI.

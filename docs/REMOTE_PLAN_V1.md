# Experimental inbound plan v1

Status: code and tests, not a production Worker deployment. Opt-in is per device, off by default. Existing private copy, inbox and notification protocol are unchanged. No token is written to GitHub. Requires registered Web Push device and existing personal authorization.

Only add new objectives to existing active, auto-planned campaigns. No modifications to existing objectives, milestones, schedule blocks, routines, settings, completed work or history. New objectives must be unlocked, unscheduled and due by the campaign horizon. Local deterministic allocation assigns days or reports capacity failure. Full schedule edits and changing existing objectives remain explicit local plan imports. The experimental protocol is not the whole SPEC E.

## Writer

Check repository visibility is private before reading or writing. Select one explicitly authorized client, not all devices. Read its last acknowledged copy from state/<client_id>.json. Do not copy its contents into the public repo. Publish at planning/updates/<client_id>.json on the private repository main branch using expected blob SHA (CAS) on replacement. Never replace a pending unapplied update without reconciling its receipt first.

Envelope: schema=1, unique update_id (also plan.id), target_client_id, base_revision, base_data_hash, base_captured_at, generated_at, expires_at (at most 24 h). Use exact revision/data_hash/captured_at from the copy. plan uses aurelius-plan-patch version 2 with objectives only (max 100). See CAMPAIGN_PLAN_V2.md for objective shape. No arbitrary code or URLs, no tokens. A stale base is not retried blindly.

## Reader

Worker POST /v1/personal/plan authenticates personal bearer and the push device currently bound to this client in D1, checks private visibility and copy SHA/revision/context/data digest, validates the proposal against the copy, and returns none/stale/ready. Read-only endpoint, no remote mutation. Client compares the acknowledged base, recomputes the original-time data hash against live state, checks local storage and active edits again and commits atomically. If the device changed, it defers or refuses rather than overwriting. Imported plan IDs are durable receipts; the next snapshot acknowledges application. A downloaded update is not an applied update. No auto-merge across devices. The full-state hash is intentionally conservative: even unrelated local changes may require regenerating a plan.

## Before enabling

Run unit, browser, content validation and the Miniflare runtime tests. Deploy Worker with the existing authorized deployment workflow (no new secret needed, do not rotate credentials). Test a harmless fixture using a designated device in production, verify no private data in public files, verify the next copy contains the receipt. Confirm phone online/foreground behaviour, disabled option, mismatched device and stale conflict. Keep local import fallback. Worker and device smoke are mandatory before describing chat-to-phone as operational. No background or instant delivery guarantee. Target revision/expiration/duplicate handling is tested independently; do not infer physical-device behaviour from CI.

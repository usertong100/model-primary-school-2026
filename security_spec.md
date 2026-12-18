# Firestore Security Specification — Model Primary School 2026

## 1. Data Invariants

1. **Workspace Master Gate**: Every user subcollection (`/evaluations`, `/documents`, `/documentPayloads`) requires a parent `/users/{userId}` workspace document whose `ownerId` equals `request.auth.uid`.
2. **Strict Owner Isolation & Verified Email**: All reads and writes require `request.auth != null`, `request.auth.token.email_verified == true`, and `request.auth.uid == userId`. No blanket `allow read: if isSignedIn()` or `allow list` on `/users` exists.
3. **Immutable Ownership & Timestamps**: `ownerId`, `createdAt`, `indicatorKey`, and `documentId` are immutable after creation. `createdAt == request.time` on create; `updatedAt == request.time` on create and update.
4. **Strict Keys & Bounded Sizes**: Every entity enforces `hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` action branches on update, and explicit `.size()` bounds on every string, array, and bytes field matching `firebase-blueprint.json`.
5. **Path ID Hardening**: All document IDs match `^[a-zA-Z0-9_\-]+$` (<= 128 chars) on single-document operations (`get`, `create`, `update`, `delete`). Indicator keys match `^s[1-5]_[0-9]+_[0-9]+$`.
6. **URL Safety**: Link `url` fields must be empty or match `^https?://.*$` (`javascript:` and `data:` are rejected).
7. **Atomic Document/Payload Pairing**: Creating an `IndicatorDocument` with `hasPayload == true` requires its matching `DocumentPayload` to exist in the same write batch (`existsAfter`). Deleting it requires the payload to be removed in the same write batch (`!existsAfter`).
8. **Payload Size & Listing**: `documentPayloads` disables `allow list` so payloads are only fetched individually by ID. UTF-8 HTML payloads cap at 250,000 chars; binary `Bytes` payloads cap at 700,000 bytes.
9. **Custom Folders**: `/users/{userId}/folders/{folderId}` requires the workspace Master Gate, owner-only access, validated `name` (1..120), `parentStandard` (-1..4), and `color` enum.
10. **Activity Timestamps**: Optional `lastOpenedAt` and `lastEditedAt` on `IndicatorDocument` are validated strictly against `request.time` whenever created or updated.

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Attack Class | Target Path | Payload / Action | Expected |
|---|---|---|---|---|
| 1 | Unauthenticated Read | `/users/alice/evaluations/s1_1_1` | `get()` without auth | `PERMISSION_DENIED` |
| 2 | Unverified Email | `/users/alice` | `create()` with `email_verified: false` | `PERMISSION_DENIED` |
| 3 | Cross-Tenant PII Read | `/users/bob` | `get()` signed in as `alice` | `PERMISSION_DENIED` |
| 4 | Users Collection Scrape | `/users` | `list()` signed in as `alice` | `PERMISSION_DENIED` |
| 5 | Identity Spoofing | `/users/alice/evaluations/s1_1_1` | `create()` with `ownerId: "bob"` | `PERMISSION_DENIED` |
| 6 | Shadow / Ghost Field | `/users/alice` | `create()` including `isAdmin: true` | `PERMISSION_DENIED` |
| 7 | Orphaned Subcollection Write | `/users/alice/evaluations/s1_1_1` | `create()` before `/users/alice` exists | `PERMISSION_DENIED` |
| 8 | Backdated Timestamp | `/users/alice/documents/doc1` | `create()` with client `createdAt` != `request.time` | `PERMISSION_DENIED` |
| 9 | Malicious URL Scheme | `/users/alice/documents/doc2` | `create()` `kind: "link"`, `url: "javascript:alert(1)"` | `PERMISSION_DENIED` |
| 10 | Oversized ID / Value Poisoning | `/users/alice/documents/${"a".repeat(200)}` | `create()` with 200-char doc ID (or 500-char title) | `PERMISSION_DENIED` |
| 11 | Orphaned Payload / Non-Atomic Create | `/users/alice/documents/doc3` | `create()` `kind: "html"`, `hasPayload: true` without batch `documentPayloads/doc3` | `PERMISSION_DENIED` |
| 12 | Immutable Field & Value Poisoning Update | `/users/alice/evaluations/s1_1_1` | `update()` changing `createdAt` or setting `score: 99` or listing `documentPayloads` | `PERMISSION_DENIED` |

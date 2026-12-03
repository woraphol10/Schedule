# Security Specification & Payload-First Verification

## 1. Data Invariants
1. **Authenticated & Verified Access Only**: Every read and write on `/teams/{teamId}`, `/teams/{teamId}/collaborators/{uid}`, and `/teams/{teamId}/weeks/{weekStart}` requires `request.auth != null && request.auth.token.email_verified == true`.
2. **Team Isolation (Master Gate)**: A user may only read or mutate `/teams/{teamId}/weeks/{weekStart}` if `/teams/{teamId}/collaborators/$(request.auth.uid)` exists.
3. **Owner Identity & Immutability**: On `/teams/{teamId}` creation, `ownerId` must equal `request.auth.uid` and `createdAt` must equal `request.time`. Both `ownerId`, `roomId`, and `createdAt` are immutable across updates.
4. **No Shadow Fields or Oversized Payloads**: Every `create` validates exact `hasAll` + `hasOnly` keys; every `update` validates `affectedKeys().hasOnly(...)` per action; strings, IDs, and the `members` array (1..12) enforce strict size bounds.
5. **No PII Exposure**: Team and collaborator documents store no email addresses, phone numbers, or personal contact fields, and `allow list` on `/teams` restricts results strictly to `resource.data.ownerId == request.auth.uid`.

## 2. Dirty Dozen Attack Payloads (Must All Yield PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: Read `/teams/team-abc` with `request.auth == null`.
2. **Unverified Email Spoof**: Write `/teams/team-abc` with `email_verified: false`.
3. **Owner Spoofing**: Create `/teams/team-abc` with `ownerId: "victim-uid"` when `request.auth.uid == "attacker-uid"`.
4. **Shadow Field Injection**: Create `/teams/team-abc` adding `"isAdmin": true` or `"ghostField": 123`.
5. **Client Timestamp Forgery**: Create or update `/teams/team-abc` with `updatedAt` set to a past/future timestamp instead of `request.time`.
6. **Oversized Team Name / ID Poisoning**: Create `/teams/invalid$id` or set `teamName` length > 60 chars.
7. **Unbounded Members Array**: Update `/teams/team-abc` with `members` array of 20 items (> 12 max).
8. **Cross-Team Week Read/Write**: Read or write `/teams/team-victim/weeks/2026-11-30` by a user who is NOT in `/teams/team-victim/collaborators/{uid}`.
9. **Collaborator Escalation**: Create `/teams/team-victim/collaborators/attacker` with `role: "owner"` by non-owner.
10. **Collaborator UID Spoofing**: Create `/teams/team-victim/collaborators/victim-uid` when `request.auth.uid == "attacker-uid"`.
11. **Week Key Manipulation**: Update `/teams/team-abc/weeks/2026-11-30` inserting invalid day key `"funday"` into `availability` or `approvals`.
12. **Blanket Team Scraping**: Execute `list` query on `/teams` without `where('ownerId', '==', auth.uid)`.

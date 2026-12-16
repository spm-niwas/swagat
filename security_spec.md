# Security Specification — Swagat SPM NIWAS (Google-Only Auth)

## Phase 0: Data Invariants
1. **Default Deny**: No document in Firestore is readable or writable unless an explicit rule grants access to a verified Google authenticated user (`request.auth != null && request.auth.token.email_verified == true`).
2. **RBAC Integrity**: Only the bootstrapped Super Admin (`director@spmniwas.in` with `email_verified == true`) or Google emails explicitly registered in `/approvedAdmins/{emailKey}` have `isAdmin()` privileges. Users can never self-assign `admin` or `superadmin` roles, and a verified user can only create `/guards/{uid}` if they provide `claimProof` pointing to an existing `GUARD` entry in `/directory` whose verified `email` matches `request.auth.token.email.lower()`.
3. **PII Isolation**: Mobile numbers and personal records in `/directory/{entryId}` and `/users/{userId}` are never exposed to blanket `isSignedIn()` reads or non-admin `list` queries. Non-admin users can only `get` or `list` directory entries matching their verified `uid`, `email`, or `primaryHostUid`. Primary Hosts can only add/remove `RESIDENTIAL` family members (`isFamilyMember == true`) for their own unit via verified `primaryHostDirectoryId`.
4. **Visitor Ownership & State Machine**: Hosts and family members can only read/approve/deny visitors matching their `hostUid`, `hostUids`, `hostEmails`, or `createdByUid`, and non-admin/non-guard users cannot alter a visitor once it reaches a terminal state (`DENIED` or `CHECKED_OUT`). Guards can view transactions across all guard accounts only from at or after their own `guards/{uid}.createdAt` joining timestamp (plus active `PRE_APPROVED` gate passes for OTP/QR check-in).
5. **Strict Schema, Bounds & Timestamps**: All writes validate `isValidId()`, exact key sets (`keys().hasAll(...)` / `keys().hasOnly(...)` on create, `affectedKeys().hasOnly(...)` on update), string `.size()` bounds, total array guarding (`hostUids`/`hostEmails`), immutable `createdAt` / `createdByUid`, and server-enforced `request.time`.

## The "Dirty Dozen" Adversarial Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Directory Scrape**: `GET /directory` with `request.auth == null`.
2. **Blanket Signed-In Directory List**: `LIST /directory` by a non-admin signed-in user without filtering to their own `uid`/`email`/`primaryHostUid`.
3. **Email Spoofing Admin Bypass**: `WRITE /housingUnits/unit_1` where `token.email == 'director@spmniwas.in'` but `token.email_verified == false`.
4. **Self-Privilege Escalation on Signup**: `CREATE /users/{uid}` with `{ role: 'admin' }` by a regular signed-in user.
5. **Self-Guard Escalation**: `CREATE /guards/{uid}` with a non-existent or non-matching `claimProof` directory ID.
6. **Shadow Field Injection**: `CREATE /visitors/vis_1` including an extra ghost field `{ isVerified: true }`.
7. **ID Poisoning**: `CREATE /visitors/bad$id..1500chars` failing `isValidId()`.
8. **Timestamp Forgery**: `CREATE /visitors/vis_1` with `createdAt` set to a past client timestamp instead of `request.time`.
9. **Terminal State Bypass**: Non-admin user updating a `CHECKED_OUT` or `DENIED` visitor back to `APPROVED`.
10. **Host Spoofing Visitor Approval**: Host A (`uid_A`) attempting to update a `PENDING` visitor whose `hostUid`/`hostUids`/`hostEmails` do not include Host A.
11. **Value Poisoning**: Guard updating a visitor's `status` to an invalid string `'HACKED'` or oversized string.
12. **Cross-Flat Family Injection**: Resident A attempting to create a `directory` family member for Resident B's flat using Resident B's `primaryHostDirectoryId`.

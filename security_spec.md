# AttendMark v3.0 Firestore Security Specification

## 1. Data Invariants

1. No collection permits `list` enumeration (`allow list: if false` on `workspaces`, `teacherIndex`, and `studentPasses`).
2. `workspaces/{workspaceId}` requires `workspaceCode == workspaceId`, valid 64-char SHA-256 `emailHash`, bounded arrays (`classes <= 50`, `students <= 500`, `exams <= 200`, `marks <= 2000`, `notices <= 200`), immutable `createdAt`, and server timestamp `request.time` for `createdAt`/`updatedAt`.
3. Mutations (`update`) to a PIN-protected `workspaces/{workspaceId}` or `teacherIndex/{emailHash}` require `incoming().pinAuthProof == existing().pinHash` or a verified Firebase Auth email owner (`request.auth.token.email_verified == true` matching `teacherEmail`). Deletion is blocked whenever `hasPin == true` unless authorized by the verified workspace email owner.
4. `teacherIndex/{emailHash}` never stores raw email or phone PII, requires `emailHash` to match the 64-char lowercase hex SHA-256 path ID, and requires the linked `/workspaces/$(workspaceCode)` document to exist (`existsAfter`).
5. `studentPasses/{uniqueCode}` enforces `uniqueCode == path`, `^AM-[A-Z0-9]+$` format, bounded lists (`<= 200`), server timestamp `updatedAt == request.time`, and Master Gate verification against the parent `/workspaces/$(workspaceCode)` document (`getAfter` PIN proof check).

## 2. Adversarial Payloads ("Dirty Dozen")

1. **Workspace Collection Scraping**: `list` query on `/workspaces` -> `PERMISSION_DENIED`.
2. **Student Collection Enumeration**: `list` query on `/studentPasses` -> `PERMISSION_DENIED`.
3. **Teacher Index Enumeration**: `list` query on `/teacherIndex` -> `PERMISSION_DENIED`.
4. **Workspace ID Poisoning**: `create` on `/workspaces/bad id!` with invalid characters or `> 32` chars -> `PERMISSION_DENIED`.
5. **Shadow Field Injection on Workspace Create**: Payload with all valid fields plus `isAdmin: true` -> `PERMISSION_DENIED`.
6. **Unauthenticated PIN-Protected Workspace Overwrite**: `update` on `/workspaces/AMW-7K92XP` omitting or spoofing `pinAuthProof` -> `PERMISSION_DENIED`.
7. **Immutable Field Tampering**: `update` on `/workspaces/AMW-7K92XP` attempting to change `emailHash` or `createdAt` -> `PERMISSION_DENIED`.
8. **Client Timestamp Spoofing**: `create` or `update` setting `updatedAt` to a past timestamp instead of `request.time` -> `PERMISSION_DENIED`.
9. **Unbounded Array / Denial-of-Wallet**: `create` or `update` on `/workspaces/AMW-7K92XP` with `students.size() > 500` -> `PERMISSION_DENIED`.
10. **Orphaned Teacher Index Creation**: `create` on `/teacherIndex/{hash}` pointing to a non-existent `workspaceCode` -> `PERMISSION_DENIED`.
11. **Forged Student Pass Write**: `create` or `update` on `/studentPasses/AM-48291A` with wrong `pinAuthProof` for parent workspace -> `PERMISSION_DENIED`.
12. **Student Pass Code Mismatch**: `create` on `/studentPasses/AM-48291A` where payload `uniqueCode` is `"AM-999999"` -> `PERMISSION_DENIED`.

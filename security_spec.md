# MoneyMate AI — Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Owner Isolation (PII & Financial Privacy)**: Every `/users/{userId}` document and all subcollections (`expenses`, `budgets`, `goals`, `chatMessages`) are readable and writable ONLY by the authenticated user whose `request.auth.uid == userId`.
2. **Master Gate Relational Sync**: No subcollection record (`expenses`, `budgets`, `goals`, `chatMessages`) can be created, updated, or deleted unless the parent `/users/{userId}` profile document exists (or is created atomically in the same batch via `existsAfter` during initial setup).
3. **Registered Provider Mandate**: All reads and writes require a non-anonymous Firebase Auth session (`request.auth.token.firebase.sign_in_provider in ['password', 'google.com']`), and profile documents must match `data.email == request.auth.token.email`.
4. **Immutable Ownership & Timestamps**: `uid` / `ownerId`, `email`, and `createdAt` can never change after creation; `createdAt == request.time` on create and `updatedAt == request.time` on update.
5. **Volumetric & Schema Integrity**: Every document enforces exact `hasAll` and `hasOnly` key checks on create, action-scoped `affectedKeys().hasOnly(...)` on update, strict numeric bounds (`amount > 0 && amount <= 10000000`), and string `.size()` limits synchronized verbatim with `firebase-blueprint.json`.
6. **Path ID Hardening**: All single-document operations (`get`, `create`, `update`, `delete`) validate path IDs with `isValidId()` (`^[a-zA-Z0-9_\-]+$`, `<= 128` chars).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-Tenant PII Read**: User B attempts `get` on `/users/userA`. Must fail (`PERMISSION_DENIED`).
2. **Shadow Field Injection on Profile Create**: User A creates `/users/userA` with extra field `isAdmin: true`. Must fail (`hasOnly` rejects).
3. **Anonymous or Spoofed-Email Write**: An anonymous user (`sign_in_provider: 'anonymous'`) attempts to write, or User A attempts to set `email` to another user's email. Must fail.
4. **Identity Spoofing on Expense**: User A creates `/users/userA/expenses/exp1` with `ownerId: "userB"`. Must fail.
5. **Orphaned Subcollection Write**: User A creates `/users/userA/expenses/exp1` when `/users/userA` does not exist. Must fail (`exists`/`existsAfter` Master Gate).
6. **Negative or Zero Expense Amount**: User A creates expense with `amount: -500`. Must fail.
7. **Resource Poisoning via Oversized Description**: User A creates expense with `description` of 500 characters (`> 120` maxLength). Must fail.
8. **ID Poisoning**: User A attempts to create `/users/userA/expenses/bad$$id!@#` or a 200-char ID. Must fail (`isValidId`).
9. **Timestamp Backdating**: User A creates expense with `createdAt: Timestamp(2020-01-01)` instead of `request.time`. Must fail.
10. **Immutable Field Tampering**: User A updates an expense and tries to modify `createdAt` or `ownerId`. Must fail (`affectedKeys().hasOnly` + immutability guard).
11. **Value Poisoning on Budget Update**: User A updates budget `limit` to a string `"unlimited"` or `-100`. Must fail (`isValidBudget` runs before action branch).
12. **Cross-Tenant List Scraping**: User B attempts `list` on `/users/userA/expenses`. Must fail (`userId == request.auth.uid && resource.data.ownerId == request.auth.uid`).

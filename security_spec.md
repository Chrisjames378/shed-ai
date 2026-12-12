# ShedStock AI Security Specification

## 1. Data Invariants
1. A `StocktakeItem` under `/users/{userId}/stocktakeItems/{itemId}` can only be read, created, updated, or deleted by the authenticated, email-verified user whose `request.auth.uid == userId`.
2. `ownerId` in every `StocktakeItem` and `ShedConfig` document must strictly equal `request.auth.uid` on creation and remain immutable on update.
3. All document IDs (`userId`, `itemId`, `settingId`) must pass `isValidId()` (`^[a-zA-Z0-9_-]+$`, `<= 128` chars) to prevent path poisoning.
4. Numeric fields (`quantity`, `priceNzd`, `priceRangeLowNzd`, `priceRangeHighNzd`, `soldPriceNzd`, `scanCount`) must be bounded numbers within safe finite ranges (`quantity` 1..10000, prices 0..1000000).
5. String fields must enforce `.size()` upper bounds matching `firebase-blueprint.json`, and enum fields (`category`, `condition`, `scanMode`, `status`) must strictly match the allowlist.
6. Timestamps (`createdAt`, `updatedAt`) must strictly equal `request.time` on creation, `createdAt` is immutable, and `updatedAt` must equal `request.time` on update.
7. Shadow fields / unwhitelisted keys are rejected via `hasAll` + `hasOnly` on create and `affectedKeys().hasOnly(...)` on update.

## 2. Dirty Dozen Adversarial Payloads
1. Unauthenticated read/write attempt (`request.auth == null`).
2. Unverified email write attempt (`email_verified == false`).
3. Cross-user read or write (`/users/other_uid/stocktakeItems/item_1`).
4. Identity spoofing (`ownerId` does not match `request.auth.uid`).
5. Shadow field injection (`{ ..., isAdmin: true }`).
6. Oversized document ID (`itemId` > 128 chars or containing invalid symbols).
7. Oversized string DoS (`name` > 200 chars or `marketNotes` > 600 chars).
8. Negative quantity or negative NZD valuation (`quantity: 0` or `priceNzd: -50`).
9. Invalid category or status enum value (`status: "stolen"`).
10. Client-forged `createdAt` or `updatedAt` timestamp (`createdAt != request.time`).
11. Mutating immutable `ownerId` or `createdAt` on update.
12. Unlisted field mutation on status update action (`affectedKeys` includes `ownerId`).

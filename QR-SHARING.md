# Offline sharing (#48), MF1 protocol stage

This stage implements pure protocol validation and QR frame transport, not an
import or a share operation in IndexedDB. No camera, writer, migrations, or
stock mutations are added by this stage. See issue #48 for complete UX scope.

## Wire DTO

Envelope version 1 has a fresh UUID v4 transferId, canonical ISO timestamp,
kind and strict typed payload. Catalog references are local aliases i1…i999
and p1…p999 within a single envelope. All referenced records are included;
unreferenced records, duplicate aliases and GTINs are rejected. A receiving
transaction must map aliases to compatible local IDs or create new local
entities (never use aliases or source PKs as DB keys). Provenance is retained
for attribution, not a network fetch instruction; producer must exclude
private/local source IDs, URLs and anything not relevant to the shared object.

- recipe: complete editable recipe, input and normalized quantity, immutable
  pinned package basis, conversion/nutrition sources, optional instructions,
  category and cooked yield. Normalization is checked against transmitted
  factors and pinned basis, not the receiver's potentially different catalog.
- cooked_batch: separately transmitted lots with positive whole portions,
  dates and frozen recipe composition and historical per-serving nutrient
  status/estimate/known subtotal. Never recalculate these values from the
  receiving catalog.
- product_stock: one concrete product and ingredient; whole packaged units
  (or loose pcs), exact integer thousandths in the base unit as calculated
  from the package and shared conversion factors, separate lot dates.
  No price, total sender inventory, photos, account/profile or history.

All unknown nutrient values remain null or unknown totals; no inference of
zero. No foreign DB row or executable content. Treat all free text as text.
No arbitrary metadata keys. The validator returns a defensive clone.

## Transport

`MF1:G:base64url` (gzip) or `MF1:J:base64url` (UTF-8 JSON), canonical unpadded
base64url ASCII. Compression is locally selected if available and smaller.
A browser without CompressionStream can send plain J messages; a browser
without DecompressionStream explicitly rejects G. For a large transfer,
`MF1:P:<transferId>:<G|J>:<1-based index>:<total>:<sha256>:<chunk>`.
Max 1200 ASCII bytes per symbol, 32 parts, 128 KiB decoded UTF-8. These are
initial conservative engineering limits, not demonstrated physical-camera
reliability. Input accumulation and streamed gzip output are bounded.
SHA-256 is over the bytes before base64url, not JSON text after parsing.
The assembler accepts arbitrary order, no-op identical parts, rejects
conflicts/different manifests, verifies SHA and transferId before preview.
Missing parts never produce a complete object. Caller awaits each frame;
reset explicitly abandons a session. An identical complete QR may be
decoded again; DB-level idempotency is a separate mandatory transaction.

## Next transaction contract (coordination required)

Avoid divergent migrations while #46/#47 and receipts are being developed.
A persisted transfer registry must register outgoing immutable content
digest and exact selected local lot quantities before displaying the code.
Incoming transaction checks registry before any writes, blocks own IDs,
returns existing imported receipt for same ID/digest and rejects ID with
different digest. Directional idempotency, transactional source recheck,
local copies/stock lots and transfer operations must survive backup/restore.

Shared cooked lots require native shared-source representation rather than
a phantom cook; incoming and outgoing movements must be distinct from
purchase, consumption and disposal, never enter actual nutrition or spend.
Exact source lot/serving verification, atomic reservation effects and
backup migration will be implemented after schema coordination. Before
publishing verify writer API/assets, actual camera integration, two isolated
browser contexts and physical Android/iOS. No claim of globally one-time,
authenticated, delivered or revoked QR: independent clients have separate
local state, QR is plaintext and transfer is trust-based.

## Transaction core checkpoint

The isolated story branch now implements the reserved additive v6 table
`shareTransfers`, explicit preparation/commit and transactional incoming
import. Preparation persists the exact local selection and immutable wire
snapshot; repeated committed IDs return the same result, prepared IDs block
self-import. Incoming registry stores the original snapshot, recipient
mapping and result IDs, never the sender's DB IDs.

Product transfers use explicit `share_in` / `share_out` stock journal rows
(not purchase or eating). Their legacy amount-difference field is a movement
amount, not actual food consumption. Ready lots use the transfer registry as
their journal; a received cooked batch has `sharedFrom` and local snapshot
identity, no `mealPlanId`, no fake recipe or cook event. The normal existing
eating path consumes that batch later. Committed outgoing portions reduce
remaining portions without altering the original amount or frozen nutrition.
Outstanding exact-lot and ready-batch reservations are deducted before
prepare and rechecked atomically at commit; existing planned reservations
are never deleted or consumed by a transfer. A transfer is deliberately not reversible through stock history.

The v6 codec validates links, stock journal continuity, receipt snapshots,
shared batch provenance and portion balance including outgoing transfers.
Old v1–3 backups acquire an empty registry. This branch is based on the v3
main; integration with receipts v4, venues v5 and their legacy codecs must
happen before publication, with an exact migration/round-trip audit.
Conflicting existing GTIN/card attributes fail closed without writes; a
reviewer can select a compatible existing match. Full UX for unresolved
incompatible-card choices, writer/reader integration and physical device
testing remain outstanding.

## Sender UI and recipient preview

Uses the pinned local ZXing 3.1.9 writer WASM with EC level M; the responsive
canvas adds four white modules around each raw symbol at integer scale. A
software test encodes and decodes a 1200-ASCII-byte frame using the actual
writer/reader; this is not a physical-screen reliability claim. The sender
can choose several explicit lots, display parts manually, and commit only
after displaying a QR. Prepared IDs remain registered when closed. Changing
the quantity or generating a new code never revokes the old code.

The recipient preview uses read-only local matching, distinguishes own
transfer/replay/conflicting payload, presents frozen nutrition and expiry,
and has one explicit save. Incompatible local records are never overwritten.
A separate card may be created by explicit choice; if a GTIN already belongs
to a different card, the new local card has no barcode, with the original
GTIN preserved in the immutable transfer envelope and the consequence
explained in the preview. A later compatible separated card may be selected
explicitly. No network API or automatic writes from a scanner frame.

## Совместимость сведений об импорте рецепта

Полностью разрешённый импортированный рецепт по умолчанию передаётся с `ingredientIntents`. Для такой передачи получателю нужна обновлённая версия приложения. Если исходные количества не оценочные (без диапазонов, приблизительности и оценки), доступен явный переключатель «QR для старой версии»: формирует новый зарегистрированный ID, оставляет исходный рецепт и инструкции без изменений, передаёт количественные строки и их исходный текст, но не структурированные разделы/заметки/историю уточнений. Оценочные количества несовместимы с упрощением; получателю нужно обновиться. Обычный рецепт без сведений и непустые количественные строки старого формата передаются как прежде. Пустой набор intent не добавляет несовместимого поля. Частичные рецепты и неизвестное число порций не передаются. Ранее показанный QR не отзывается.

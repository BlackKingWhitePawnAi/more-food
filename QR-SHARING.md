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

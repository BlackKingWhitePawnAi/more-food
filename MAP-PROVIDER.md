# MAP-03 — OpenLayers and local-first venue map

OpenLayers 10.11.0 is the only mapping engine (official stable release https://openlayers.org/download/ and https://openlayers.org/en/latest/apidoc/, BSD-2-Clause). Exact npm package is pinned; distribution checks its license. No Leaflet, React-Leaflet, MapLibre or CDN code. Local renderer is lazy-loaded. Primary navigation stays at five tabs and the map has its own operation scope to preserve draft dialogs.

Default viewport is world, not a guessed user location. Select a city, tap the map or use geolocation; the area is not selected through raw latitude/longitude fields. Pan and zoom to choose the visible search area. Opening the map explicitly enables official OSM Shortbread vector tiles; the user may disable or retry them. Device location is requested only by explicit action; the validated last explicitly selected reference point (city, map click or successful geolocation), city label, last viewport/zoom and basemap visibility are retained as a versioned device-only preference, separate from the venue database/backup. Reopening restores this preference without requesting geolocation or searching POIs. Clearing the location after confirmation resets the world viewport and reference point, preserves saved venues and basemap visibility. Invalid or unavailable storage gracefully falls back to the default; tiles are paused during permission and resume only if previously enabled; leaving the map invalidates a pending location callback, and subsequent explicit selections supersede it. OSM receives the displayed area and IP. Normal HTTP cache only, no prefetch or offline tile downloads (https://operations.osmfoundation.org/policies/vector/). Saved local venues and menus still work offline.

City autocomplete is a same-origin, lazy verified index derived from GeoNames cities15000 (https://download.geonames.org/export/dump/cities15000.zip, CC BY 4.0 https://creativecommons.org/licenses/by/4.0/). Source archive SHA-256 6c43e3d549b3a91ade2b244a915c6c5d8bd86dff05a5479811ec40e480b7544e; generated JSON SHA-256 c380d7cc0caa2e9d0c8311c771881579d2dd764bb651d29fcc7d3657a9b2bedf. Generation selects canonical city names, ASCII and Cyrillic aliases, country, population, rounded coordinates. 34,318 rows, 2,780,167 bytes. No user coordinates are included; no external geocoding or autocomplete request. Attribution to GeoNames is shown in UI and notices. The asset is cached after verified use.

## POI search decision — issue 73 (historical bounded experimental slice)

The explicit-only/sole provider decision below is superseded by the later #175 section; its evidence and constraints are retained.

POI search is explicit and bounds validated to <=0.08 degree span, with 81 raw elements requested to detect truncation and at most 80 parsed results. No automatic search on pan or text entry. Searches by name/brand/alias are explicitly confirmed, fixed category selectors and escaped literal regex (including Cyrillic case and ё/е), then normalized local filtering. OSM names and the underlying Overpass engine may limit recall; neither bounded results nor a negative result establish that a business does not exist. Use the canonical OSM type/id across providers; optional address, brand, aliases, cuisine, opening-hours text, phone and HTTPS website only when present. Never derive an "open now" status, ratings, available stock or menu from these fields.

As of 28 Dec 2026, the primary decision is the sole best-effort **Private.coffee** endpoint (https://overpass.private.coffee/). Its published terms, dated 10 Apr 2026, allow commercial projects and require fair use, no PII and OSM attribution; form-encoded POST preferred. The browser supplies its own User-Agent, origin/referrer identifies this project, no credentials. Requests carry the explicitly chosen bbox and optional venue name search; not raw GPS identity, account data, food/health information or saved venues. Its privacy policy is linked in the interface. Never retry automatically or rotate providers after throttling. Server timeout 8s, client timeout 12s, response 2 MiB, at most one active request and 15-second interval, honor Retry-After (429/503/504). Persistent separate IndexedDB cache is device-only and excluded from catalogue backup: eight entries, 24h freshness, stale data eligible to display only up to seven days with timestamp/label; expired records are physically evicted during the next cache read/write when storage is accessible, not via background timers. Pressure eviction and no automatic refresh. Reset location clears POI cache (area/query keys may contain previously selected location); if storage denies deletion, report failure. In-memory fallback when storage is unavailable. Existing venue/menu persistence independent of external results.

Removed FOSSGIS consumer-app fallback: the current [OSM public Overpass instances list](https://wiki.openstreetmap.org/wiki/Overpass_API#Public_Overpass_API_instances) (updated 25 Dec 2026) limits FOSSGIS use to OSM-community contribution/QA. VK entry permits project usage but without SLA; the canonical endpoint at https://maps.vk.com/osm/tools/overpass/api/interpreter was blocked by this cloud's proxy for all three modest public city-center bboxes (403 proxy block, not provider response). Do not configure it until actual access, terms and CORS can be verified from the intended audience's browser. No endpoint cycling or proxy circumvention.

Actual spike, 28 Dec 2026 from cloud egress (not Russia): three bounded public city-center bboxes with 81 raw result cap and short timeout on Private.coffee. Moscow 200/4.83s, 81 rows at cap, wildcard CORS, tags included ВкусВилл, Вкусно — и точка and Шоколадница; Yekaterinburg and Nizhny Tagil 504, Retry-After 10s. Actual published-app origin browser POST returned CORS-readable 504/3.76s, Retry-After 10s. No positive coverage conclusion for the latter cities or completeness even in Moscow. Physical Android/iOS and actual Russian egress remain untested.

Address search remains a separate decision. Local GeoNames city index/explicit coordinates work without external geocoding. Photon demo (https://github.com/komoot/photon#demo-server) supports only very occasional project searches, no SLA; a single public Yekaterinburg square query returned 200/CORS and plausible locality plus metro results (2.43s); actual published-app browser Nizhny Tagil square query 200/CORS (2.60s) returned duplicate place types. This is **not** proof of a production geocoder or permission for automatic usage. No Photon demo enabled by default. No public Nominatim autocomplete (https://operations.osmfoundation.org/policies/nominatim/). Geoapify free tier permits commercial use with attribution, 3000 shared credits per day, API key/account, places 1 credit per 20 results and geocoding 1 credit/request (https://www.geoapify.com/pricing/, https://apidocs.geoapify.com/docs/places/); no key/signup/payment undertaken, no verified access from Russia, no enabled fallback. Keep optional future provider configuration separate from this keyless slice. Address search, verified VK support, complete real-device verification, and full issue 73 acceptance remain open.

Menu import/editor, restaurant planner selection and threshold analytics are next slices; do not claim complete issue 47 from this map shell.

## Vector basemap without country boundary lines — issue 95

The official OSMF Shortbread v1 endpoint is documented in its [build style repository](https://github.com/openstreetmap/vectortile-website/blob/main/build-styles.ts). The [Shortbread schema](https://shortbread-tiles.org/schema/1.1/) separates boundaries with admin_level 2 from regional 4; our local OpenLayers style does not draw any country boundary line, whether maritime or disputed, uniformly across all areas. It does not alter data or infer sovereignty; names, regional lines, roads, water, land, city labels and buildings retain local styling. No raster fallback or external MapLibre/style/font/sprite dependencies. MVT maximum source zoom 14, overzoom at higher view levels. Configured by same-origin map-vector-source.json (only verified official HTTPS host and versioned template accepted; not a cached app resource). Missing/disabled/invalid config or tile error shows existing retry and retains local map. Do not request tile config before explicitly opening enabled basemap.

[OSMF vector usage policy](https://operations.osmfoundation.org/policies/vector/): visible OSM attribution, browser User-Agent/Referer, normal HTTP expiry, no bulk, offline download or prefetch. No custom no-cache headers on tile requests; same-origin config fetch is separate. OSMF service is best-effort; production accessibility from actual Russian devices remains to be verified. No provider cycling or proxy workaround.

Provider check 29 Dec 2026: official Shortbread v1 TileJSON returned the documented MVT template and min/max zoom 0/14. One HEAD request to a public z2 tile (development User-Agent and app Referer) from cloud egress returned HTTP 200, MVT content type, wildcard CORS, GET/HEAD allowed, and HTTP cache-control max-age=300 with stale-while-revalidate. This is a connectivity/header check, not coverage or physical Russian device verification.

## Resilient nearby search / visible places — issue 175, 30 Dec 2026

The original map remains rendered by OpenLayers and OSMF Shortbread. The separate
POI search now has two independent bounded network providers plus a local view
of the already loaded vector basemap. This does **not** close issue 73's wider
address search or physical device verification.

- On an explicit map opening with a previously selected small, valid viewport,
  or the first city selection from the world view, automatically make at most
  one nearby search. Never request GPS automatically, query the world, request
  on each map drag/zoom/letter, or send a typed name until explicitly submitted.
  Fresh exact/nearby bbox cache is used before network; near cache requires at
  least 80% coverage of the requested rectangle, matching all-category empty
  query and provider, and is clipped to the actual bounds and labelled partial.
  Saved venue/menu data remains independent. Cache eight entries, 80 places
  each, 24h freshness, up to seven days for error/offline; tile-derived places
  never enter this cache. Cross-tab Web Locks serialize requests where supported
  and a shared timestamp cooldown (not coordinates/query) is retained per network
  provider. If a lock is held, use cache or visible places rather than duplicate
  the request; no browser API fallback can guarantee atomic tabs without Web Locks.
- Primary: existing Private.coffee POST. One independent **Dresel** attempt
  only after genuine network/timeout/502/503/504 outage without a usable primary
  cache; never on 429, explicitly exhausted quota (exposed RateLimit-Remaining
  or X-RateLimit-Remaining), active request, cooldown, invalid/empty response or
  abort. Stale matching cache remains available without another request.
  Respect each provider's Retry-After and 15s minimum interval separately.
  No repeated fallback or regional endpoint cycling. Dresel is a distinct
  operator and data extract; [official FAQ](https://ovp.dresel.systems/faq.html)
  permits commercial/consumer keyless fair use and recommends bounded queries
  and caching. [Privacy policy](https://ovp.dresel.systems/impressum.html)
  discloses IP and query logs (including coordinates/search) retained 14 days.
  UI discloses both providers, retention and data categories before/with search;
  no personal names, addresses, food records, user identity or private log
  payloads sent. These services have no SLA. Do not add providers to bypass
  throttling, do not use FOSSGIS. Geoapify/NextGIS require account/API key; none
  enabled or provisioned.
- Dresel uses distinct Geofabrik extracts. Only two positively probed regions
  enabled: Asia `/api-as/interpreter` and Europe `/api/interpreter`. The official
  FAQ explicitly identifies Yekaterinburg/Kazan/Vladivostok as Asia, Moscow/SPb
  Europe. Routing uses small static public Geofabrik region extent metadata
  ([Asia](https://download.geofabrik.de/asia/asia.geojson),
  [Europe](https://download.geofabrik.de/europe/europe.geojson)); all bbox corners
  and center must fit one region polygon, overlap fixed Asia-first. No
  geographic guessing beyond declared extents, no retry across regions on empty
  result (which may mean uncovered data). Other regions have primary and tile
  sources only until actual verification.
- Visible places: official [Shortbread 1.1 POIs](https://shortbread-tiles.org/schema/1.1/)
  are named Point geometries at source zoom14 only; amenity/shop/name and
  optional cuisine/language name, not guaranteed canonical OSM object IDs,
  complete address, contact details or metadata. OpenLayers
  [VectorTileLayer.getFeaturesInExtent](https://openlayers.org/en/latest/apidoc/module-ol_layer_VectorTile-VectorTileLayer.html#getFeaturesInExtent)
  reads last-rendered cached tiles, clipped and possibly duplicated; use only
  the currently displayed footprint and actual exposed pixel bounds. No
  new tile requests, retries, prefetch, bulk copies, persistent tile archive or
  tile-search logs. Limit 240 in-memory visible named points and up to 80
  displayed after local name/category filter, label limited approximate data,
  never claim completeness or zero results beyond the loaded portion. Exact
  normalized name/category/rounded point dedupe only, no fuzzy branch merging.
  Explicit save uses existing local Venue model (`source:other`, OSM copyright
  URL, local UUID); no invented external identifier, fetched date or address.
  Existing OSM entities from Overpass keep canonical node/way/relation ID,
  unchanged menus/history. OSM attribution remains visible even for saved
  tile-source places; no extra network needed to view saved ones.
- Real bounded compatibility probes from cloud egress (not Russia), public
  central Yekaterinburg synthetic bbox 0.006°×0.012°, 81 result cap:
  Private.coffee actual current form-encoded POST returned HTTP504/3.55s,
  wildcard CORS, Retry-After10, HTML. Tiny cafe-node POST returned 200/2.27s,
  2 rows; same tiny GET after 15s returned 504/4.02s Retry10. No GET switch.
  Dresel Asia tiny POST200/4.69s CORS/2 rows, Europe Moscow small nwr POST200/
  5.77s CORS/5 rows (earlier smaller node query returned legitimate empty).
  VK canonical POST403/no CORS through cloud, not verified/disabled; no
  workaround or claim about Russia. One public rendered-location z14 tile
  (compatibility request repeated once after decoder import typo, no bulk)
  200 MVT, wildcard CORS, max-age300; actual OL decoding 562 POIs, 112 matching
  food/shop tags, 103 named, no feature IDs, all Point. Response/tile files
  discarded after spike. These observations prove limited compatibility only,
  not production reliability, real Russian Android/iOS network, completeness
  or permission to collect tiles beyond displayed ones.

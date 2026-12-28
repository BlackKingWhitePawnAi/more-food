# Issue #63 — working normalization audit (not production data)

Inputs: the pinned UniTools starter catalogue (501 recipes / 5404 lines; CC BY-SA 4.0, no photos) and the official USDA SR Legacy archive (CC0; the source hash matches USDA-SEED.md). The official USDA household weight documentation explains that portions are representative edible gram weights, not an exact weight of a user's ingredient: https://www.ars.usda.gov/ARSUserFiles/80400525/Data/SR/SR28/sr28_doc.pdf (Weight File). The official archive URL is listed in USDA-SEED.md.

    python3 scripts/starter-normalization/audit.py /path/to/FoodData_Central_sr_legacy_food_csv_2018-04.zip /tmp/starter-normalization-candidates.json

The audit verifies both source hashes, covers each original line exactly once, converts only exact metric units and expressly reviewed source-specific portion records. It never treats a missing weight as zero. Representative household and piece weights are estimates even if the USDA database publishes a specific number. "To taste" is instruction-only. The report is explicitly an audit, not a runtime import, and not a claim that all recipes are already ready. The full official archive and transient report are not committed.

Current preliminary coverage: 2669 exact metric lines, 1164 food-specific candidate estimates (64 mapping keys; source portion IDs verified), 414 instruction-only, 1157 unresolved. Explicitly incompatible notes (size, juice/zest, egg preparation, celery bunch) stay unresolved. Catalogue audit (exact reviewed Russian names/aliases only): 1654 candidateExact, 3242 unmatched, 338 unitUnresolved, 140 baseMismatch, 30 evidenceMismatch. These are candidates, not approved mappings: names/forms and source weight evidence still need independent review. Never silently substitute a broad/incorrect ingredient or overwrite a user-edited seed. The next stages are (1) expand mappings by exact source id/name/unit with additional per-ingredient portions, preserve note-dependent corrections and avoid silently selecting misleading variants; (2) review catalogue ID, form, expected base unit and nutrition basis, add seed entries if missing without editing existing user rows; (3) generate final versioned normalized recipe data and preserve USDA evidence/UniTools provenance; (4) expose direct cooking autocomplete for personal + ready recipes, atomic persistence on explicit plan Save only; (5) exercise all 501 entries and actual mobile/desktop plan, forecast and offline workflows. Review unresolved lines, don't replace them with invented weights. No placeholder products or fake nutrition. Keep the original source attribution and share-alike.

## Generated Foodly quantities (v1)

`python3 scripts/starter-normalization/generate.py /path/to/sr-legacy.zip`
or append `--check` for byte-identical regeneration. The checked-in
`public/data/starter-normalized-v1.json` accounts for 501 recipes and all
5404 source rows. 2669 exact metric rows; 1187 ingredient-specific approximate
mass conversions; 451 approximate spoon-to-ml conversions (NIST 5/15 ml,
https://www.nist.gov/pml/owm/metric-si/metric-kitchen/metric-kitchen-cooking-measurement-equivalencies);
619 actual physical counts; 478 instruction-only rows (414 to-taste + 64
pinches without reproducible mass). A measured piece, slice or sprig is a
count, not a guessed weight; a dry substance without a verified density can
be measured in ml and must not be misrepresented as grams. Pinches, especially
rennet/food colouring, remain explicit original instructions that require
the actual product amount/label. For cooking planning, these notes are not
counted as stock requirements and the UI must indicate this limitation.

The sidecar is not a second copy of recipe instructions: row indexes refer
to the integrity-pinned original, which retains original language, amounts,
scaling, preparation and attribution. Ingredient definition IDs are stable
source-specific fallback IDs; existing candidates are only hints and must
be rechecked against current user catalogue and unit on save. Do not silently
merge incompatible forms, alter user-edited ingredients, or fill unknown
nutrition from UniTools reference values. The fallback volume/count names
distinguish the measurement; only explicit save may materialize referenced
ingredient definitions. The runtime parser validates all rows and SHA/size
constants, and rejects unknown fields and metric mismatches.

Reference nutrition: curated `foods.tsv`, unique exact catalogue references
and portion evidence supply verified USDA FDC IDs. Representative variants
are estimated, never product labels; conflicting source identities remain
unknown. Only exact per100g nutrient values from the pinned archive are used.
235 ingredient definitions / 2721 quantitative rows have reference nutrients;
2205 quantitative rows do not. Missing unit factors may leave more computed
nutrition incomplete. Runtime uses the actual user ingredient if compatible.
The full archive and unverified candidate list are not shipped.

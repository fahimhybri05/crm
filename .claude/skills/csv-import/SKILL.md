---
name: csv-import
description: Work on the CSV import pipeline, column mapping, normalizers, notes parser or the Sep-Oct 2026 migration in this CRM. Use when changing import code or analysing the order exports in resources/.
---

# CSV import

Read "Import pipeline" and "Field validation" in `CLAUDE.md`, and the import section of `docs/CRM_PLAN.md`.

## Source files
* `resources/` holds real personal data. Report counts and patterns, not customer rows. Use synthetic fixtures.
* Use a real CSV parser, even for analysis. Cells contain line breaks, so `wc -l`, `cut` and `awk` give wrong results.
* Import one file per month; `*_all.csv` is a reordered duplicate.
* October has no Phone, Email, Order Number or Ref column, and names the payout status column `Property`.

## Changing the pipeline
1. Keep the stages separate: parse, map, normalize, validate and match, preview, commit.
2. Put normalizers and the notes parser in `packages/domain` as pure functions.
3. Keep the raw row unchanged in `import_rows`. Never guess a value: open an exception.
4. Keep header aliases, product aliases and the legacy payout map in configuration.
5. Preserve file-hash dedupe, chunk checkpoints, retry safety and rollback.
6. Test BOM, multi-line cells, `$` amounts, reordered columns, leading zeros, blank values and re-import.

## Migration sign-off
* Orders: 330 in September, 295 in October.
* PAID: 248 in September, 231 in October.
* Every exception is triaged.

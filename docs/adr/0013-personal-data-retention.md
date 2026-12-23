# ADR 0013: Personal data retention by anonymizing, confirmed by a Super Admin

Status: accepted, 2026-12-22.

## Context

The spec (`docs/NEW_PLAN.MD`, G14, PIPEDA) asks that personal data is not kept longer than the business needs it, with an audited purge. Until now nothing was ever removed: business rows are soft-deleted only, and history tables (notes, extraction runs, the status lookup log) are append-only in the database. CLAUDE.md lists the retention periods as an open business question. The owner chose on 2026-12-22 (M8c, 0.23.0):

- a purge **anonymizes** rather than deletes rows;
- the spec's periods are the defaults, kept in Business rules;
- nothing is purged on a schedule until a Super Admin reviews the list and confirms it, and the scheduled purge is off until switched on;
- a Super Admin can purge one person at once on a privacy request, with a reason, but never while that customer's money is unsettled;
- only the status lookup log (hashes only) is cleaned automatically.

## Decision

1. **Anonymize, never delete rows.** A purge blanks the personal columns and sets `purged_at`. Orders, order lines, accounts, amounts, commission lines, service and payout events, exceptions (their `details` are emptied) and the audit log stay, so every total, report and month close is unchanged. Required text columns become `''`, optional ones `NULL`. A customer keeps its type and province; a lead keeps its channel, status, campaign tags and consent wording, which describe the ad and not the person.
2. **What a purge removes.**
   - Customer: names, phone, email; its addresses (street, unit, city, postal code, raw text); the notes of its orders; every raw import row that created, updated or matched one of its orders, from any import (found by the new `import_rows.order_id`, filled on commit and, for older rows, by a worker backfill from each row's result); the details of its settled exceptions; the leads converted into its orders (with their notes); its uploaded files. Its orders' search text is rebuilt without the name.
   - Lead: name, phone, email, address, postal code, message, page and referrer, and its notes.
   - Agent application: name, phone, email, city, experience, message, page, and its notes.
   - Uploaded file: the stored bytes (deleted from storage after the transaction commits), its original name, and the fields, hints and extracted text read from it.
   - Import: the raw rows and their issues.
3. **When a record is due** (`packages/domain/src/retention.ts`, periods in `BusinessPolicy.retention`):
   - customers, 84 months after the last change of the customer and of every order, once every order is cancelled or disconnected and its commission is paid, void or clawed back, and no exception on any order is still open (an R2, paid after a cancel, is money still to settle). Deleted orders count by their last change and open exceptions only. An order's last change is never before it ended, so this never purges early;
   - leads never converted, 24 months after the last change;
   - applications not accepted, 12 months after the last change. An accepted applicant became an agent and is kept;
   - uploaded files, 24 months after upload, once the order they belong to (if any) is settled in the same sense: the agreement of an order still running or still owed commission is the evidence for it, and goes with its customer later. Also uploads never confirmed into an order once their review period (`AGREEMENT_RETENTION_DAYS`) is over;
   - imports, 84 months after the import;
   - commission statements, 24 months after upload (from 0.28.0, ADR 0015): the file is removed and the cells of every row blanked; amounts, matches and what applying did stay;
   - status lookup log rows, 30 days (at least 7).
4. **Two people's decisions, never the job's.** The worker's daily job only deletes old lookup log rows and retries file removals that failed. Everything else is listed on the Data retention page; `POST /retention/purge` takes one kind and the count the Super Admin typed, and purges nothing if the number due has changed. Records are purged in transactions of 100, each checked again inside its transaction, and each audited as `retention.purged` with the kind and policy version, never the data. A request (`POST /retention/requests`) needs a reason and the record's name typed back, is refused for a customer with an order running, commission unsettled or an exception open, and is audited as `retention.requested` with the reason.
5. **The database still guards history.** The append-only triggers of `lead_notes`, `agent_application_notes` and `extraction_runs` are replaced by a delete ban plus a row trigger that allows one update only: setting `purged_at`, emptying the purged columns (`''`, or an empty JSON object), and leaving every other column as it was (PostgreSQL compares the row as JSON minus the named columns; MySQL compares each column). A purge can therefore never rewrite a note. `status_lookups` still refuses every update, and refuses a delete of a row younger than 7 days. The lead phone CHECK allows a blank phone only on a purged lead.
6. **A purged record stays purged.** Editing a purged customer, lead or application, converting a purged lead, creating an order for a purged customer, adding an address or a note to its orders, or adding a note to a purged lead or application, answers `409 already_purged`; a purged file cannot be downloaded.
7. **New permission `retention.purge`**, given to the Super Admin role only.

## Consequences

- `pnpm db:backup` keeps a mirror of the uploaded files. A file the purge removed moves to `files-removed/<date>` in the backup folder and is deleted after `BACKUP_KEEP_DAYS`. If the storage folder holds fewer than half the files of the mirror (a wrong path or an unmounted disk), the backup keeps every file and reports it instead.
- Until the worker's backfill of `import_rows.order_id` has run (minutes after the upgrade), a purge finds only the import row that created each order and the rows its exceptions name.
- Purged data remains in database backups until they expire (30 days of nightly dumps and 14 days of point-in-time recovery, per `CLAUDE.md`). Restoring a backup brings it back; a restore must be followed by running the purges again.
- Free text typed by staff outside the purged records stays: exception resolutions, policy reasons, and order notes of customers not purged that mention someone. Audit entries never held personal values (`changes()` masks them), except the reasons typed for purges, which staff should keep factual.
- The uploaded order CSV files are not stored by the CRM (only their rows), so an import purge has no file to delete.
- Whether the periods meet the business's legal duties is for the business to confirm; the defaults follow the spec.

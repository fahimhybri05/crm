# ADR 0009: Agreement PDFs are stored on local disk and read by the database worker

Status: accepted, 2026-12-21.

## Context

The client's spec (`docs/NEW_PLAN.MD` §6) asks for signed agreement PDFs to be uploaded in batches, read automatically, checked by a person and turned into orders, with the PDF kept on the order. ADR 0003 keeps Phase 1 on the database alone: no S3, no queue service.

Two layouts arrive today:

- the provider's "Critical Information Summary", a Docusign PDF with a text layer. Portals often save it wrapped in a few blank lines and a web page after the last `%%EOF`;
- the OASYS order confirmation, printed from the portal as an image. It has no text layer, so it is read by OCR. It carries the order number, order type, date, the portal login and the monthly fees, but not the customer's name, address or account number: those come from the file name or the reviewer. These samples show `K#######` used as an order number. A K number is saved as one only when the business rule `businessNumberMeaning` is `order_number`; while it is `unconfirmed`, the reviewer is told so on the field.

The owner chose, on 2026-12-21, to keep files on local disk behind an interface, so object storage can come later without code changes.

## Decision

1. **Storage.** `FileStorage` (`api/src/files/storage.ts`) has one driver today, `LocalFileStorage`, in `FILE_STORAGE_DIR`: folders `0700`, files `0600`, written aside and renamed into place, keys `yyyy/mm/<uuid>.pdf` that are checked before use so a stored value can never point outside the folder. `stored_files` records the key, SHA-256, size, type and original name. Files are never changed or removed by the app.
2. **Upload.** A batch (`upload_batches`) carries the agent, source and sale date shared by its files. Each file is one request. Only the PDF inside the upload is kept; encrypted PDFs and PDFs with scripts, launch actions or embedded files are refused. That check reads the raw bytes, so a script hidden in a compressed object stream can pass it: it lowers the risk of the inline view, it does not remove it. The same bytes uploaded again are allowed and marked with `same_file_as`.
3. **Reading.** The database worker claims waiting `agreement_items` with a short lock and up to five attempts, runs poppler's `pdftotext -layout` as a child process (stdin only, 60 s limit), and parses the text in `packages/domain/src/agreements.ts`. The text is untrusted: lines are cut to 500 characters and runs of blank lines merged before any pattern runs, so a crafted file cannot stall the worker. An item that stopped the worker on all five attempts is marked failed. A reading is saved only if the item is still at the version the worker claimed, so a skip or retry made meanwhile stands. Every reading is kept in the append-only `extraction_runs` with the parser version. A file without a text layer (a scan) is read with OCRmyPDF and Tesseract (English), as another child process with a three-minute limit, on a copy that is never stored; the run records `method: ocr`. Without OCRmyPDF, scans go to review with a note. A worker pass reads agreements for at most a minute, so slow scans never hold up imports or commission.
4. **No guessing.** Each field carries a confidence and a source (`pdf` or `filename`). A product is suggested only from a remembered alias (`product_aliases`, keyed by the normalised service line); the reviewer's choice can be remembered, only for a service line read from that agreement and with no product yet. The alias and product are audited. An account or order number already on an order marks the item as a possible duplicate.
5. **Confirm is one transaction.** The order, the attached file and the confirmed item are saved together through `OrderWriter.create`, with the same validation, duplicate rule and idempotency key as `POST /orders`.
6. **Access.** An upload shows the customer's contact details unmasked. Uploads are visible to users who see every order and may unmask contact details (`customers.unmask`); everyone else, Data Entry included, sees only their own uploads. `GET /files/:id` needs `files.download` and an upload the user can see, or an order the user can see together with `customers.unmask`; and every download is audited. The response is served inline, framed only by the admin itself.
7. **Deleting orders** (needed to remove test orders) is a soft delete of an order that owes nothing: a draft or cancelled order whose commission is not due or void. It is listed under "Deleted orders" and can be restored. Restoring applies rule R7 as a save does, in case another order took the account meanwhile. The agreement of a deleted order can be read again and confirmed into a new order.

## Consequences

- The storage folder must be backed up with the database. `pnpm db:backup` mirrors it next to the dumps, and the deploy and rollback steps exclude it from `rsync --delete`.
- A file is stored before its rows are written, so a refused or failed upload can leave unreferenced bytes in the folder. They are harmless; a sweep of files with no `stored_files` row belongs with the purge job.
- One API server holds the files. A second server needs a shared folder or an S3 driver for `FileStorage`.
- The purge of unconfirmed uploads after `AGREEMENT_RETENTION_DAYS` (`purge_after`) is still to come. Retention of personal data is still an open question for the business. `extraction_runs` keeps the full text of each reading and is append-only, so the purge will need a migration that lets it blank that text.

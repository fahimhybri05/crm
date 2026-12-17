---
name: admin-page
description: Build or change a page, table, form or dashboard in the Next.js admin app of this CRM. Use for work in admin/.
---

# Admin page

1. Load the `frontend-design:frontend-design` skill if it is available. For charts, use Apache ECharts through the shared wrapper (see `.claude/rules/nextjs.md`) and also load `dataviz` if it is available.
2. Read the module in `docs/CRM_PLAN.md` and `.claude/rules/nextjs.md`.
3. Confirm the endpoint and contract exist. If not, add them first with the `api-endpoint` skill.
4. Fetch initial data in a Server Component; keep client components to the interactive parts.
5. Lists: use the shared table, with server pagination and filters in the URL. Never put personal data in the URL.
6. Forms: React Hook Form with the contract's zod schema. Map server errors to fields.
7. Status changes: show only allowed transitions, ask for the date and reason, and call the transitions endpoint.
8. Cover loading, empty, error, pending and permission-denied states. Destructive confirmations name the record.
9. Show service status and commission status separately. Format cents and UTC times only at display.
10. Check keyboard use, dark mode and narrow widths.

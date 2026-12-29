# Submitted deadlines and evaluation diagnostics — 29 December 2026

- [x] Confirmed DEVARO submitted its proposal and warmup on time. Warmup was recorded on 15 December before its recorded 25 December deadline; both submissions are marked `isLate=false`.
- [x] Stop overdue countdowns while submitted work is awaiting review/publication on the dashboard, roadmap, stages page and submission forms. Keep the saved deadline visible. Drafts and work returned for changes retain their countdown.
- [x] Exclude stages awaiting review from the dashboard's actionable upcoming-deadlines list.
- [x] Give staff a plain explanation and concrete next steps for deployment, repository, provider, unreadable-document, invalid-response and unknown failures. Preserve redacted technical evidence; do not generate another provider request merely to explain an operational failure.
- [x] Derive guidance for historical warmup evidence failures stored on submissions by old workers that marked the job completed. Require matching job time/version, exclude scored and unpublished assessments, and do not alter any records or publish outcomes.
- [x] Wait up to two minutes for deployment readiness, polling every five seconds. Recognize Render startup interstitials, retry temporary host/network errors, and record actual waiting activity. Keep public HTTPS, DNS/IP pinning, redirect/response-size and per-request time limits.
- [x] Verified the new checker against DEVARO's public Render URL: it observed the host's startup page, waited, and then read the actual application. No evaluation/provider call or submission update was made.
- [x] Targeted API rules and browser regressions cover fixed/rolling deadlines, pending results, drafts/returned work, extensions and human-readable failure details.
- [ ] Release web 0.2.21 / API 0.1.62 to staging and production and verify live behavior.

No schema migration or programme-data correction is required. Deadlines, late flags, scores, publication, eligibility and existing submissions are preserved. This is a repair to existing behaviour, with no additional out-of-scope charge.

Render's free-service documentation explains that idle services spin down after 15 minutes and take about one minute to wake, displaying a loading page: https://render.com/docs/free.

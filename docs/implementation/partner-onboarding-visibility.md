# Partner onboarding visibility

- [x] Show onboarding status and latest portal sign-in in the staff partner list and details.
- [x] Count successful sign-ins by the main contact or a linked company contact, including legacy accounts.
- [x] Keep approval, account activation and onboarding separate. Imports, invitations and approval do not count as onboarding.
- [x] Provide onboarding summary counts and an onboarding filter alongside country, cohort, search and approval status.
- [x] Apply the same onboarding filter to paginated CSV exports and bulk invitation recipients.
- [x] Verify SQL behavior using synthetic partners and contacts in a disposable PostgreSQL database.
- [x] Complete browser regressions and final production builds.
- [x] Deploy to staging and production simultaneously.

“Onboarded” means at least one current company contact has successfully signed in to the partner portal. Partners do not have a separate post-login onboarding questionnaire. The label is explained in the staff views. It does not mean that every contact has signed in or that the company's briefs have been approved.

The API derives this from existing `users.last_login_at` records, matching organization-role accounts through live `organization_users` memberships or the legacy main-contact email. It returns only the status and latest sign-in timestamp; it does not expose contact account details. Deleted accounts, removed non-primary contacts and non-organization roles do not contribute. Deactivation does not erase prior access history.

No schema migration or data backfill is required. Existing sign-ins become visible immediately when this API change is deployed. If the web is deployed before the API, missing access data is shown as “Not available,” rather than incorrectly labelling a company as not onboarded.

Validation: partner invitation and onboarding API suites passed 39 tests, including actual PostgreSQL filters, pagination, counts, contact relationships and invitation selection. All 41 targeted browser scenarios passed across the onboarding, country filtering, invitation, calendar and matching-page suites. The new six-scenario onboarding suite was rerun successfully after correcting a test navigation wait. API and web production builds passed, web type checking passed, and changed-file lint reported no errors (existing warnings remain). No production records were changed and no real emails were sent.

Release versions: API 0.1.24 and web 0.1.29 (including the matching-preview crash fix prepared in the same working branch).

Both December 1 deployments completed successfully: [staging](https://github.com/salmgazer/atf-acmp/actions/runs/46647572903) and [production](https://github.com/salmgazer/atf-acmp/actions/runs/46647572062). Production read-only browser checks confirmed the assignment page opens without exceptions and partner onboarding metadata, counts and filtering work. No assignments were changed and no emails were sent. Zoom/Resend configuration remained present and SMTP remained empty.

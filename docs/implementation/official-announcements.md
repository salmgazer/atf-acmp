# Official ATF announcements

The participant Announcements page is the official ATF feed. The existing chat channel called Announcements remains an open community conversation: no channel records, messages, membership, posting permissions or routing are changed.

- [x] Expose the existing staff publishing page in the normal staff layout and sidebar.
- [x] Add explicit draft, audience preview, publish confirmation and timezone-aware scheduling.
- [x] Support all participants, selected confirmed teams, selected assigned-brief sectors, mentors, approved partners, or everyone within one cohort.
- [x] Validate targets against the selected cohort and derive recipient access from the authenticated account.
- [x] Replace the invalid JSONB overlap query; exclude pending, removed, opted-out and deactivated recipients.
- [x] Display retryable errors instead of treating server failures as empty feeds; paginate and refresh feeds.
- [x] Track one read receipt per recipient and announcement, checked against current access.
- [x] Publish schedules automatically and create notification delivery records in the same PostgreSQL transaction.
- [x] Deliver in-app and push notifications independently according to recipient settings; defer push during quiet hours and retry transient failures.
- [x] Use stable notification UUIDs and OneSignal idempotency keys to resume without duplicate notices.
- [x] Prevent duplicate publishing and audience changes after publication; editing content or pinning does not notify again.
- [x] Provide working recipient feeds and notification detail links for participants, mentors and partners.
- [x] Add migration, upgrade, access-control, database, delivery and browser regressions.

## Migration and operations

`1796126400000-OfficialAnnouncements` adds the `participant` audience enum, unique read receipts, a durable notification-delivery table, a scheduled-publication index and nullable authors. Existing announcements and chat history remain intact. Previous open counters are reset because they cannot be interpreted as unique readers; the new counter measures receipts recorded after this release. Existing published records do not enqueue historical notifications.

Run migrations before deploying the new API. The migration is additive and remains in place if application code is rolled back: reader and delivery history must be preserved. It needs no new credentials or Redis queue. The API checks schedules and queued deliveries on startup and every 30 seconds. A PostgreSQL advisory lock serializes workers across replicas. Failed external delivery is retried every five minutes, with bounded attempts; read-only notices remain on the feed even if a recipient has no push subscription. Recipient access is checked again before delivery. Scheduling uses current cohort accessibility, and final publishing resolves the audience at publication time.

Super Admins and Program Managers can publish and manage. Evaluators and Viewers can read the staff list; recipient accounts cannot use staff publishing endpoints. `all` retains its existing meaning of everyone in the cohort; new announcements default to `participant`.

Staff flow: select cohort → New announcement → enter message and audience → Review announcement → Publish announcement / Confirm schedule. Save draft never publishes. Sector targeting means confirmed teams with an assigned brief in that sector. Participant groups are not used as team boundaries or announcement audiences.

Push retry behavior follows [OneSignal's idempotent request contract](https://documentation.onesignal.com/reference/idempotent-notification-requests). Notification links use the configured `FRONTEND_URL`, retaining each environment's domain. No announcement email broadcast is added.

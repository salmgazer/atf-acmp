# Team stage re-evaluation requests

Confirmed leads and co-leads can request another assessment of submitted work, with a trimmed 10–2,000 character reason. Requests are permitted for failed assessments and published results, including after deadlines. A live evaluation must finish first. Team locking and a partial unique index prevent duplicate open requests. Requests capture the submission version and brief assignment; staff cannot silently re-run obsolete work.

Active programme managers and super admins receive in-app notifications. Those notifications also form a durable email outbox: a scheduled worker retries delivery after failures or restarts, with per-recipient row locking and a stable provider idempotency key. Email and request data are created in one database transaction. Inactive/non-manager accounts do not receive new request emails.

The evaluations banner links to `/staff/evaluations/requests`. Staff can filter pending, in-review, queued, completed or declined requests, paginate results and open a team's stage history. Team and requester names link to their detail records. Staff may re-enqueue only that team's stage without activating its queue, or prepare/open its existing human scoring form. Declines require an explanation. Human scoring creates a rubric/context record when the earlier evaluation failed before producing scores. Saving human scores completes the review; publication remains a separate staff action.

Re-evaluation jobs retain the request ID and current submission version. Failed job retries preserve that authorization and earlier attempt history. Workers may re-evaluate approved work only through this explicit request path. Existing published decisions and snapshots remain visible until staff publish the replacement result. Re-enqueueing does not bypass stage eligibility or trigger prerequisite evaluations.

Participant history omits internal job/evaluation IDs and reviewer identities, and uses neutral review wording. Read-only participant-view sessions cannot submit requests. No real participant data or emails were used in local validation.

Migration `1797944400000-ReevaluationRequests.ts` adds indexed request history and the request reference on evaluation jobs; no existing submission or assessment is deleted. Schema-alignment regressions verify the migration against entity metadata.

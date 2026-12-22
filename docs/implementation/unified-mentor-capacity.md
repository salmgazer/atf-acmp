# One mentor team-capacity limit

Release: API 0.1.55 / web 0.2.14.

The mentor profile's `maxTeams` value is the single capacity limit. Participant browsing, claiming, swapping, staff assignment, capacity filters, suggestions, statistics and database guards use it. An active claim or active staff assignment consumes one team place; a team connected by both consumes one place. Cancelled bookings do not consume a new team place. Completed/released claims and inactive/deleted assignments release their place.

The three-session limit belongs to a team's mentor claim, not to a mentor's lifetime bookings. Session quotas, overlap prevention and published-proposal access checks remain in force. Participant labels now say “Team capacity reached” so the message cannot be mistaken for all appointment times being booked.

## Migration

`1797948000000-UnifiedMentorCapacity.ts` aligns the legacy `max_claims` column with each mentor's chosen `max_teams`. A trigger keeps it mirrored for API instances still running during a rolling deployment. New code never uses it as a separate limit.

The migration adds one shared SQL count of distinct team connections, updates the claim-capacity trigger, and adds a staff-assignment capacity trigger. Both lock the mentor row to protect against concurrent requests. Existing connections are preserved if staff lower a limit; new teams must wait for capacity. Existing bookings and availability are untouched. Mentor activation and same-cohort checks remain required.

The migration is forward-only to preserve corrected capacity and booking history. Rollback API instances remain compatible through the mirrored column.

## Evidence

The read-only production investigation on 22 December found all 18 active mentors had the legacy three-claim cap, including mentors configured for six or ten teams. Two mentors configured for six had three active claims and respectively 16 and 3 available appointments over the next fourteen days.

Local PostgreSQL tests reproduce the mismatch before migration, verify the correction, allow the fourth claim and a swap beyond three claims, count mixed connections once, protect concurrent claim/assignment limits, preserve existing connections after lowering capacity, release finished connections, retain the per-claim session quota and overlap protection, and check schema alignment. Browser coverage distinguishes capacity messaging from appointment availability. No production test bookings or invitations are created.

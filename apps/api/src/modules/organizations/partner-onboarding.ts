export enum PartnerOnboardingStatus {
  ONBOARDED = "onboarded",
  NOT_ONBOARDED = "not_onboarded",
}

/** Successful portal access by a linked contact, including legacy main-contact accounts.
 * SQL expressions are supplied by our query builders, never by request input.
 */
export function partnerLastSignInSql(organizationId: string): string {
  return `(SELECT MAX(portal_account.last_login_at)
    FROM organizations portal_organization
    JOIN users portal_account ON portal_account.role = 'organization'
      AND portal_account.deleted_at IS NULL
      AND (LOWER(BTRIM(portal_account.email)) = LOWER(BTRIM(portal_organization.email))
        OR EXISTS (SELECT 1 FROM organization_users portal_membership
          WHERE portal_membership.organization_id::text = portal_organization.id::text
            AND portal_membership.user_id::text = portal_account.id::text
            AND portal_membership.deleted_at IS NULL))
    WHERE portal_organization.id = ${organizationId})`;
}

export function partnerOnboardingSql(organizationId: string, status: PartnerOnboardingStatus): string {
  return `${partnerLastSignInSql(organizationId)} IS ${status === PartnerOnboardingStatus.ONBOARDED ? "NOT " : ""}NULL`;
}

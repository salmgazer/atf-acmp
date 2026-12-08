import { SetMetadata } from "@nestjs/common";

export const SESSION_TOKEN_RESPONSE_FIELDS = "sessionTokenResponseFields";
export type SessionTokenField = "accessToken" | "refreshToken";

/** Allow only the specified top-level credentials on an authentication response. */
export const SessionTokenResponse = (...fields: SessionTokenField[]) => SetMetadata(SESSION_TOKEN_RESPONSE_FIELDS, fields);

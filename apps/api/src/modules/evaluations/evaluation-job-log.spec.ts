import { redactEvaluationLog } from "./evaluation-job-log";

describe("Staff evaluation failure logs", () => {
  it("preserves the failure and stack while removing credentials", () => {
    const log = 'Error: HTTP 429 at https://provider.test/model?key=provider-secret&attempt=3\n' +
      'Authorization: Bearer private-token\n{"apiKey":"private-key","password":"private-password"}\n' +
      'postgres://app:database-password@database.test/build\n at evaluate (/app/evaluator.js:42:3)';
    const result = redactEvaluationLog(log)!;
    expect(result).toContain("HTTP 429");
    expect(result).toContain("attempt=3");
    expect(result).toContain("/app/evaluator.js:42:3");
    for (const secret of ["provider-secret", "private-token", "private-key", "private-password", "database-password"]) expect(result).not.toContain(secret);
    expect(result).toContain("[REDACTED]");
  });
  it("does not invent failure text for historical jobs", () => {
    expect(redactEvaluationLog(undefined)).toBeUndefined();
    expect(redactEvaluationLog("")).toBe("");
  });
  it("redacts spaced assignments, signed URL credentials and URL authentication", () => {
    const log = 'apiKey = "key-value"\n{"refreshToken": "refresh-value"}\n' +
      'https://files.test/document?X-Amz-Security-Token=aws-value&filename=report.pdf\nhttps://user:basic-value@files.test/report';
    const result = redactEvaluationLog(log)!;
    for (const secret of ["key-value", "refresh-value", "aws-value", "basic-value"]) expect(result).not.toContain(secret);
    expect(result).toContain("filename=report.pdf");
  });
});

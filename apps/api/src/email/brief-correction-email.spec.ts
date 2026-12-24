import { EmailService } from "./email.service";
import { correctionMessage } from "../common/services/brief-correction-notices";
import * as nodemailer from "nodemailer";
jest.mock("nodemailer", () => ({ createTransport: jest.fn() }));

describe("Personalized brief correction communication", () => {
  const payload = { firstName: "Sam <b>Test</b>", email: "synthetic@example.test", teamName: "Test <team>", previousBriefTitle: "Original",
    briefTitle: "New <script>brief</script>", briefId: "new-brief", deadline: "2027-01-01T12:30:00.000Z", warmupPreserved: true };
  it("uses the approved no-reply sender and Samuel's reply address, escapes content and supplies a stable delivery identity", async () => {
    const sendMail = jest.fn(async (_mail: any) => ({}));
    jest.mocked(nodemailer.createTransport).mockReturnValue({ sendMail } as any);
    const config = { get: (key: string, fallback: any) => ({ SMTP_HOST: "mailpit", FRONTEND_URL: "https://example.test" } as any)[key] ?? fallback };
    await new EmailService(config as any).sendBriefCorrectionEmail(payload, "notice-1");
    const mail = sendMail.mock.calls[0][0];
    expect(mail.from).toContain("noreply@atfchallenge.org");
    expect(mail.replyTo).toBe("samuel@africantechnologyforum.org");
    expect(mail.html).toContain("&lt;script&gt;brief&lt;/script&gt;");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("/logos/email-logo.png");
    expect(mail.text).toContain("2027-01-01 12:30 UTC");
    expect(mail.text).toContain("do not need to repeat the warmup");
    expect(mail.headers["Resend-Idempotency-Key"]).toBe("brief-correction/notice-1");
  });
  it("does not invent a brief title or start a deadline for unmatched teams", () => {
    const text = correctionMessage({ ...payload, briefTitle: null, briefId: null, deadline: null }, "https://example.test").text;
    expect(text).toContain("not yet found a suitable replacement");
    expect(text).toContain("will start when your replacement brief is assigned");
    expect(text).not.toContain(payload.briefTitle);
  });
});

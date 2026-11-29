import { EmailService } from './email.service';

describe('Required mentor and login-code mail', () => {
  const service = () => new EmailService({ get: (_key: string, fallback?: unknown) => fallback } as any);
  const invite = { to: 'mentor@example.test', firstName: 'Test', lastName: 'Mentor', portalUrl: 'https://example.test' };
  const code = { to: invite.to, code: '123456', expiryMinutes: 15 };
  it('requires configured delivery for login codes and initial mentor invitations', async () => {
    await expect(service().sendMagicLinkCode(code)).rejects.toThrow('not configured');
    await expect(service().sendMentorWelcomeEmail(invite)).rejects.toThrow('not configured');
  });
  it('does not claim success after Resend rejects either type of message', async () => {
    const email = service();
    (email as any).resendClient = { emails: { send: jest.fn(async () => ({ data: null, error: { name: 'validation_error', message: 'Rejected' } })) } };
    await expect(email.sendMagicLinkCode(code)).rejects.toThrow();
    await expect(email.sendMentorWelcomeEmail(invite)).rejects.toThrow('Could not send');
  });
  it('includes plain-text instructions when the provider accepts a login code', async () => {
    const email = service(), send = jest.fn(async () => ({ data: { id: 'accepted-id' }, error: null }));
    (email as any).resendClient = { emails: { send } };
    await expect(email.sendMagicLinkCode(code)).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: [invite.to], text: expect.stringContaining('expires in 15 minutes') }));
  });
});

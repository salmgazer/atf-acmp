import { MagicLinkService } from './magic-link.service';
import { Role } from '@/database/entities/user.entity';
import { PortalType } from './dto/auth.dto';

describe('Magic-code delivery reporting', () => {
  let service: MagicLinkService, codes: any, users: any, mentors: any, email: any, auth: any;
  beforeEach(() => {
    codes = { findOne: jest.fn(async () => null), update: jest.fn(async () => ({})), create: jest.fn(values => values), save: jest.fn(async values => ({ ...values, id: 'issued-code' })), delete: jest.fn(async () => ({})) };
    users = { findOne: jest.fn(async () => ({ id: 'mentor-user', email: 'mentor@example.test', role: Role.MENTOR, isActive: true })) };
    mentors = { findOne: jest.fn(async () => ({ status: 'imported', cohort: { status: 'active' } })) };
    email = { sendMagicLinkCode: jest.fn(async () => undefined) }; auth = { canAccessPortal: jest.fn(() => true) };
    service = new MagicLinkService(codes, users, {} as any, mentors, auth, {} as any, email);
  });
  it('normalizes the address, stores only a digest and succeeds only after the provider accepts', async () => {
    await service.sendMagicCode(' Mentor@Example.test ', PortalType.MENTOR);
    expect(users.findOne).toHaveBeenCalledWith({ where: { email: 'mentor@example.test' } });
    expect(email.sendMagicLinkCode).toHaveBeenCalledWith(expect.objectContaining({ to: 'mentor@example.test', code: expect.stringMatching(/^\d{6}$/) }));
    expect(codes.save).toHaveBeenCalledWith(expect.objectContaining({ code: expect.stringMatching(/^[a-f0-9]{64}$/) }));
    expect(codes.delete).not.toHaveBeenCalled();
  });
  it('rejects an undelivered code, removes its challenge and allows a fresh request', async () => {
    email.sendMagicLinkCode.mockRejectedValueOnce(new Error('Provider rejected the email'));
    await expect(service.sendMagicCode('mentor@example.test', PortalType.MENTOR)).rejects.toMatchObject({ status: 503, message: expect.stringContaining('temporarily unavailable') });
    expect(codes.delete).toHaveBeenCalledWith('issued-code');
    await expect(service.sendMagicCode('mentor@example.test', PortalType.MENTOR)).resolves.toBeUndefined();
    expect(email.sendMagicLinkCode).toHaveBeenCalledTimes(2);
  });
  it('does not claim delivery when failed-challenge cleanup also fails', async () => {
    email.sendMagicLinkCode.mockRejectedValue(new Error('Provider unavailable'));
    codes.delete.mockRejectedValue(new Error('Database unavailable'));
    await expect(service.sendMagicCode('mentor@example.test', PortalType.MENTOR)).rejects.toMatchObject({ status: 503 });
  });
  it('preserves the neutral response for unknown or unauthorized portal accounts and sends nothing', async () => {
    users.findOne.mockResolvedValueOnce(null);
    await expect(service.sendMagicCode('mentor@example.test', PortalType.MENTOR)).resolves.toBeUndefined();
    auth.canAccessPortal.mockReturnValue(false);
    await expect(service.sendMagicCode('mentor@example.test', PortalType.MENTOR)).resolves.toBeUndefined();
    expect(email.sendMagicLinkCode).not.toHaveBeenCalled(); expect(codes.save).not.toHaveBeenCalled();
  });
  it('keeps inactive accounts and archived cohorts blocked without generating a code', async () => {
    users.findOne.mockResolvedValueOnce({ id: 'inactive', role: Role.MENTOR, isActive: false });
    await service.sendMagicCode('mentor@example.test', PortalType.MENTOR);
    mentors.findOne.mockResolvedValueOnce({ status: 'active', cohort: { status: 'archived' } });
    await service.sendMagicCode('mentor@example.test', PortalType.MENTOR);
    expect(email.sendMagicLinkCode).not.toHaveBeenCalled(); expect(codes.save).not.toHaveBeenCalled();
  });
});

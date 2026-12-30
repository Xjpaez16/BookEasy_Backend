/* eslint-disable @typescript-eslint/explicit-function-return-type --
   inline nodemailer transport stubs in tests; their shape is obvious. */
import { describe, it, expect, mock } from 'bun:test';
import type { ReminderMessage } from '../../src/modules/notifications/application/ports';
import type { AppConfig } from '../../src/config/env';

const sampleMessage: ReminderMessage = {
  to: 'cliente@example.com',
  businessName: 'Peluquería Centro',
  startAtIso: '2026-01-05T15:00:00.000Z',
  serviceName: 'Corte',
};

/**
 * Builds a minimal AppConfig for the selector. Only the fields `createEmailSender`
 * reads matter; the rest are filled with harmless defaults.
 */
function configWith(overrides: Partial<AppConfig>): AppConfig {
  return {
    NODE_ENV: 'test',
    PORT: 3000,
    DATABASE_URL: 'postgres://u:p@localhost:5432/db',
    REDIS_URL: 'redis://localhost:6379',
    ACCESS_TOKEN_SECRET: 'x'.repeat(32),
    REFRESH_TOKEN_SECRET: 'y'.repeat(32),
    ACCESS_TOKEN_TTL: '15m',
    REFRESH_TOKEN_TTL_DAYS: 30,
    CORS_ALLOWED_ORIGINS: ['http://localhost:5173'],
    COOKIE_DOMAIN: undefined,
    COOKIE_SECURE: false,
    WHATSAPP_API_URL: undefined,
    WHATSAPP_API_TOKEN: undefined,
    WHATSAPP_PHONE_ID: undefined,
    EMAIL_FROM: undefined,
    SMTP_URL: undefined,
    ...overrides,
  } as AppConfig;
}

describe('createEmailSender (selector)', () => {
  it('returns the SMTP sender when SMTP_URL and EMAIL_FROM are both set', async () => {
    const sendMail = mock(async (): Promise<{ messageId: string }> => ({ messageId: 'ok' }));
    mock.module('nodemailer', () => ({
      default: { createTransport: () => ({ sendMail }) },
    }));
    const { createEmailSender, SmtpReminderEmailSender } = await import(
      '../../src/modules/notifications/adapters/channels/senders'
    );
    const sender = createEmailSender(
      configWith({ SMTP_URL: 'smtps://u:p@smtp.test:465', EMAIL_FROM: 'no-reply@test.com' }),
    );
    expect(sender).toBeInstanceOf(SmtpReminderEmailSender);
  });

  it('falls back to the console sender when SMTP is not configured', async () => {
    const { createEmailSender, ConsoleReminderEmailSender } = await import(
      '../../src/modules/notifications/adapters/channels/senders'
    );
    const sender = createEmailSender(configWith({ SMTP_URL: undefined, EMAIL_FROM: undefined }));
    expect(sender).toBeInstanceOf(ConsoleReminderEmailSender);
  });

  it('falls back to console when only one of SMTP_URL / EMAIL_FROM is set', async () => {
    const { createEmailSender, ConsoleReminderEmailSender } = await import(
      '../../src/modules/notifications/adapters/channels/senders'
    );
    const onlyUrl = createEmailSender(configWith({ SMTP_URL: 'smtps://u:p@smtp.test:465' }));
    const onlyFrom = createEmailSender(configWith({ EMAIL_FROM: 'no-reply@test.com' }));
    expect(onlyUrl).toBeInstanceOf(ConsoleReminderEmailSender);
    expect(onlyFrom).toBeInstanceOf(ConsoleReminderEmailSender);
  });
});

describe('SmtpReminderEmailSender', () => {
  it('sends through the SMTP transport with from/to/subject/text', async () => {
    const sendMail = mock(async (): Promise<{ messageId: string }> => ({ messageId: 'ok' }));
    mock.module('nodemailer', () => ({
      default: { createTransport: () => ({ sendMail }) },
    }));
    const { SmtpReminderEmailSender } = await import(
      '../../src/modules/notifications/adapters/channels/senders'
    );
    const sender = new SmtpReminderEmailSender('smtps://u:p@smtp.test:465', 'no-reply@test.com');
    await sender.sendReminder(sampleMessage);

    expect(sendMail).toHaveBeenCalledTimes(1);
    const calls = sendMail.mock.calls as unknown as Array<
      [{ from: string; to: string; subject: string; text: string }]
    >;
    const arg = calls[0]?.[0];
    if (!arg) throw new Error('sendMail was not called with arguments');
    expect(arg.from).toBe('no-reply@test.com');
    expect(arg.to).toBe('cliente@example.com');
    expect(arg.subject).toContain('Peluquería Centro');
    expect(arg.text).toContain('Corte');
  });

  it('wraps a transport failure without leaking the provider error', async () => {
    const sendMail = mock(async (): Promise<never> => {
      throw new Error('535 auth failed for user secret@host with password hunter2');
    });
    mock.module('nodemailer', () => ({
      default: { createTransport: () => ({ sendMail }) },
    }));
    const { SmtpReminderEmailSender } = await import(
      '../../src/modules/notifications/adapters/channels/senders'
    );
    const sender = new SmtpReminderEmailSender('smtps://u:p@smtp.test:465', 'no-reply@test.com');
    await expect(sender.sendReminder(sampleMessage)).rejects.toThrow('Email send failed');
  });
});

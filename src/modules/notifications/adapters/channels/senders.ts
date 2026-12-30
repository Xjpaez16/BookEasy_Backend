import nodemailer, { type Transporter } from 'nodemailer';
import type { AppConfig } from '../../../../config/env';
import type {
  WhatsAppSender,
  ReminderEmailSender,
  ReminderMessage,
} from '../../application/ports';

function formatBody(m: ReminderMessage): string {
  return `Recordatorio: tienes una cita de "${m.serviceName}" en ${m.businessName} el ${m.startAtIso}.`;
}

function formatSubject(m: ReminderMessage): string {
  return `Recordatorio de tu cita en ${m.businessName}`;
}

/**
 * WhatsApp Business Cloud API sender. Posts a text message to the Graph API.
 * Throws on non-2xx so the dispatcher can fall back to email. Never logs the
 * API token.
 */
export class WhatsAppCloudSender implements WhatsAppSender {
  constructor(private readonly config: AppConfig) {}

  async sendReminder(message: ReminderMessage): Promise<void> {
    const { WHATSAPP_API_URL, WHATSAPP_API_TOKEN, WHATSAPP_PHONE_ID } = this.config;
    if (!WHATSAPP_API_URL || !WHATSAPP_API_TOKEN || !WHATSAPP_PHONE_ID) {
      throw new Error('WhatsApp is not configured');
    }
    const url = `${WHATSAPP_API_URL.replace(/\/$/, '')}/${WHATSAPP_PHONE_ID}/messages`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${WHATSAPP_API_TOKEN}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: message.to,
        type: 'text',
        text: { body: formatBody(message) },
      }),
    });
    if (!res.ok) {
      // Do not include the response body verbatim — it may echo request data.
      throw new Error(`WhatsApp send failed with status ${res.status}`);
    }
  }
}

/**
 * Dev/fallback email sender. Logs the reminder instead of delivering it. Used
 * when no SMTP transport is configured so the MVP boots without mail creds.
 * Never logs secrets.
 */
export class ConsoleReminderEmailSender implements ReminderEmailSender {
  constructor(private readonly isProduction: boolean) {}

  async sendReminder(message: ReminderMessage): Promise<void> {
    if (this.isProduction) {
      console.warn(`[email] reminder queued for ${message.to} (console sender in prod!)`);
      return;
    }
    console.warn(`[email:dev] reminder to=${message.to} body="${formatBody(message)}"`);
  }
}

/**
 * Real SMTP email sender over `SMTP_URL` (e.g. `smtps://user:pass@host:465`).
 * The transport is created lazily and reused across sends. Throws on a send
 * failure so the dispatcher records FAILED. Never logs the URL or credentials.
 */
export class SmtpReminderEmailSender implements ReminderEmailSender {
  private transporter: Transporter | null = null;

  constructor(
    private readonly smtpUrl: string,
    private readonly from: string,
  ) {}

  private getTransport(): Transporter {
    if (!this.transporter) {
      this.transporter = nodemailer.createTransport(this.smtpUrl);
    }
    return this.transporter;
  }

  async sendReminder(message: ReminderMessage): Promise<void> {
    try {
      await this.getTransport().sendMail({
        from: this.from,
        to: message.to,
        subject: formatSubject(message),
        text: formatBody(message),
      });
    } catch {
      // Never surface the provider error verbatim — it can echo the address or
      // transport credentials. The dispatcher only needs that it failed.
      throw new Error('Email send failed');
    }
  }
}

/**
 * Picks the email sender for the current config: the real SMTP sender when
 * `SMTP_URL` and `EMAIL_FROM` are both set, otherwise the console fallback so
 * the MVP still boots and logs reminders in dev.
 */
export function createEmailSender(config: AppConfig): ReminderEmailSender {
  if (config.SMTP_URL && config.EMAIL_FROM) {
    return new SmtpReminderEmailSender(config.SMTP_URL, config.EMAIL_FROM);
  }
  return new ConsoleReminderEmailSender(config.NODE_ENV === 'production');
}

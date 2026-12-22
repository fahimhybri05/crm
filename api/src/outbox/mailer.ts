import { createTransport, type Transporter } from 'nodemailer';
import type { Config } from '../config.js';

export interface Email {
  to: readonly string[];
  subject: string;
  text: string;
}

/** Sends email. Null when no mail server is set: email is then skipped, not queued forever. */
export interface Mailer {
  send(email: Email): Promise<void>;
}

const TIMEOUT_MS = 20_000;

class SmtpMailer implements Mailer {
  constructor(
    private readonly transport: Transporter,
    private readonly from: string,
  ) {}

  async send(email: Email): Promise<void> {
    await this.transport.sendMail({
      from: this.from,
      to: [...email.to],
      subject: email.subject,
      text: email.text,
    });
  }
}

export function createMailer(config: Config): Mailer | null {
  const { smtp } = config;
  if (!smtp) return null;
  const transport = createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    // Without TLS from the start, STARTTLS is still required: credentials never travel in clear.
    requireTLS: !smtp.secure,
    auth: smtp.user ? { user: smtp.user, pass: smtp.password ?? '' } : undefined,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  });
  return new SmtpMailer(transport, smtp.from);
}

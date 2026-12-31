import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';

/**
 * Transactional mail via SMTP — Mailpit (:1025) in dev, a real provider in
 * production. send() never throws to the caller: a mail failure is logged and
 * the token flow still completes (the verification link is also retrievable
 * via the resend endpoint), so a dead mailer can't lock users out.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private transporter?: Transporter;

  constructor(private readonly config: ConfigService) {}

  private getTransporter(): Transporter {
    if (!this.transporter) {
      const smtp = this.config.get('smtp');
      this.transporter = createTransport({
        host: smtp?.host ?? 'localhost',
        port: smtp?.port ?? 1025,
        secure: false,
        auth: smtp?.user ? { user: smtp.user, pass: smtp.password } : undefined,
      });
    }
    return this.transporter;
  }

  async send(to: string, subject: string, text: string, html?: string): Promise<void> {
    try {
      await this.getTransporter().sendMail({
        from: this.config.get('smtp.from'),
        to,
        subject,
        text,
        html,
      });
    } catch (error) {
      this.logger.warn(
        `mail send failed to ${to}: ${error instanceof Error ? error.message : error}`,
      );
    }
  }
}

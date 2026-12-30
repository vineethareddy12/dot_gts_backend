import nodemailer, { Transporter } from 'nodemailer';
import { env } from '../../config/env';

export interface EmailResult {
  success: boolean;
  messageId?: string;
  previewUrl?: string;
  error?: string;
  mode: 'LIVE_SMTP' | 'LIVE_BREVO' | 'DEV_CONSOLE';
}

const safeHtml=(value:unknown)=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]??c));
export async function sendEmployeeBrevo(options:{to:string;subject:string;html:string;key:string;senderEmail:string;senderName:string},request:typeof fetch=fetch):Promise<EmailResult>{
 try{
  const res=await request('https://api.brevo.com/v3/smtp/email',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'api-key':options.key,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({sender:{name:options.senderName,email:options.senderEmail},to:[{email:options.to}],subject:options.subject,htmlContent:options.html})});
  if(!res.ok)return {success:false,error:'Brevo rejected the message (HTTP '+res.status+').',mode:'LIVE_BREVO'};
  const payload=await res.json();if(typeof payload.messageId!=='string'||!payload.messageId)return {success:false,error:'Provider receipt was not confirmed; check delivery before retrying.',mode:'LIVE_BREVO'};
  return {success:true,messageId:payload.messageId.slice(0,200),mode:'LIVE_BREVO'};
 }catch{return {success:false,error:'Provider delivery is uncertain; check provider logs before retrying.',mode:'LIVE_BREVO'};}
}
class MailService {
  private transporter: Transporter | null = null;
  private isConfigured = false;

  constructor() {
    this.initTransporter();
  }

  private initTransporter() {
    if (env.SMTP_USER && env.SMTP_PASS) {
      try {
        this.transporter = nodemailer.createTransport({
          host: env.SMTP_HOST || 'smtp.gmail.com',
          port: env.SMTP_PORT || 587,
          secure: env.SMTP_SECURE, // true for 465, false for 587
          auth: {
            user: env.SMTP_USER,
            pass: env.SMTP_PASS,
          },
        });
        this.isConfigured = true;
        console.log(`📧 [MailService] Live SMTP configured with host: ${env.SMTP_HOST}:${env.SMTP_PORT} (${env.SMTP_USER})`);
      } catch (err: any) {
        console.warn('⚠️ [MailService] SMTP configuration failed. Falling back to Dev Console mode:', err.message);
        this.transporter = null;
        this.isConfigured = false;
      }
    } else {
      this.isConfigured = false;
      console.log('ℹ️ [MailService] No SMTP_USER / SMTP_PASS found in .env. Running in DEV CONSOLE Mode (emails logged to console).');
    }
  }

  /**
   * Verify whether the configured SMTP connection is live
   */
  async verifyConnection(): Promise<{ ok: boolean; message: string }> {
    if (!this.transporter || !this.isConfigured) {
      return {
        ok: false,
        message: 'SMTP credentials not configured in backend/.env. Running in Dev Console Mode.',
      };
    }
    try {
      await this.transporter.verify();
      return { ok: true, message: 'SMTP connection verified successfully.' };
    } catch (err: any) {
      return { ok: false, message: `SMTP verification failed: ${err.message}` };
    }
  }

  /**
   * Send Official Welcome & Digital ID Card Email
   */
  async sendDigitalIdCardEmail(employee: {
    fullName: string;
    email: string;
    employeeCode: string;
    department: string;
    designation: string;
    location?: string;
    bloodGroup?: string;
  }, verificationToken: string): Promise<EmailResult> {
    const cardUrl = `${env.FRONTEND_URL}/verify/card/${verificationToken}`;
    const subject = `Official GTS Digital ID Card Issued — ${employee.employeeCode.replace(/[\r\n]/g, "")}`;

    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${subject}</title>
      </head>
      <body style="margin: 0; padding: 0; background-color: #F8FAFC; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #F8FAFC; padding: 30px 15px;">
          <tr>
            <td align="center">
              <table width="100%" max-width="580" style="max-width: 580px; background-color: #FFFFFF; border-radius: 16px; border: 1px solid #E2E8F0; overflow: hidden; box-shadow: 0 4px 16px rgba(0,0,0,0.06);">
                
                <!-- Navy Header Banner -->
                <tr>
                  <td style="background: linear-gradient(135deg, #03152F 0%, #06244E 100%); padding: 32px 30px; text-align: center;">
                    <div style="color: #00C0F3; font-size: 26px; font-weight: 900; letter-spacing: -0.5px; font-style: italic;">
                      GTS
                    </div>
                    <div style="color: #00C0F3; font-size: 9px; font-weight: 700; letter-spacing: 2px; text-transform: uppercase; margin-top: 2px;">
                      Software Services &amp; Technology
                    </div>
                    <h1 style="color: #FFFFFF; font-size: 20px; font-weight: 800; margin: 16px 0 0 0; letter-spacing: 0.5px;">
                      Official Employee Credential
                    </h1>
                  </td>
                </tr>

                <!-- Content Area -->
                <tr>
                  <td style="padding: 36px 32px;">
                    <p style="font-size: 15px; color: #1E293B; line-height: 1.6; margin: 0 0 16px 0;">
                      Dear <strong>${safeHtml(employee.fullName)}</strong>,
                    </p>
                    <p style="font-size: 14px; color: #475569; line-height: 1.6; margin: 0 0 24px 0;">
                      Your company digital identification card has been officially verified and approved by Human Resources. Your workforce credentials are active in the central registry.
                    </p>

                    <!-- Credential Details Box -->
                    <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #F1F5F9; border-radius: 12px; border: 1px solid #E2E8F0; margin-bottom: 28px;">
                      <tr>
                        <td style="padding: 20px;">
                          <table width="100%" cellpadding="6" cellspacing="0" style="font-size: 13px; color: #334155;">
                            <tr>
                              <td style="color: #64748B; width: 140px; font-weight: 600;">Employee ID:</td>
                              <td style="font-weight: 800; color: #0F172A; font-family: monospace; font-size: 14px;">${safeHtml(employee.employeeCode)}</td>
                            </tr>
                            <tr>
                              <td style="color: #64748B; font-weight: 600;">Department:</td>
                              <td style="font-weight: 700; color: #0F172A;">${safeHtml(employee.department)}</td>
                            </tr>
                            <tr>
                              <td style="color: #64748B; font-weight: 600;">Designation:</td>
                              <td style="font-weight: 700; color: #0F172A;">${safeHtml(employee.designation)}</td>
                            </tr>
                            <tr>
                              <td style="color: #64748B; font-weight: 600;">Location:</td>
                              <td style="color: #0F172A;">${safeHtml(employee.location || 'Bengaluru Corporate Office')}</td>
                            </tr>

                          </table>
                        </td>
                      </tr>
                    </table>

                    <!-- Action Button -->
                    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom: 24px;">
                      <tr>
                        <td align="center">
                          <a href="${cardUrl}" target="_blank" style="display: inline-block; background-color: #0052CC; color: #FFFFFF; font-size: 14px; font-weight: 700; text-decoration: none; padding: 14px 32px; border-radius: 10px; box-shadow: 0 4px 12px rgba(0, 82, 204, 0.25);">
                            View &amp; Verify Digital ID Pass &rarr;
                          </a>
                        </td>
                      </tr>
                    </table>

                    <p style="font-size: 12px; color: #64748B; line-height: 1.5; margin: 0 0 10px 0; text-align: center;">
                      You can present this digital pass on your smartphone or scan the QR code for instant identity verification at security checkpoints.
                    </p>
                  </td>
                </tr>

                <!-- Footer -->
                <tr>
                  <td style="background-color: #F8FAFC; border-top: 1px solid #E2E8F0; padding: 24px 32px; text-align: center;">
                    <p style="font-size: 11px; color: #64748B; line-height: 1.5; margin: 0 0 6px 0;">
                      <strong>GTS Info Technologies</strong><br>
                      2nd Floor, 7, 1st Main Road, Mahalakshmipuram Layout, Mahalakshmi Layout, Bengaluru, Karnataka 560086, India
                    </p>
                    <p style="font-size: 11px; color: #94A3B8; margin: 0;">
                      For queries, contact Human Resources at <a href="mailto:hr@gtsinfo.in" style="color: #0052CC; text-decoration: none;">hr@gtsinfo.in</a>
                    </p>
                  </td>
                </tr>

              </table>
            </td>
          </tr>
        </table>
      </body>
      </html>
    `;

    return this.deliverEmail({
      to: employee.email,
      subject,
      html,
    });
  }

  /**
   * Internal Delivery Handler (Dispatches live SMTP or Dev Console Log)
   */
  private async deliverEmail(options: { to: string; subject: string; html: string }): Promise<EmailResult> {
    const from = `"${env.SMTP_FROM_NAME}" <${env.SMTP_FROM_EMAIL}>`;
    // Fictional QA addresses and automated tests must never trigger network mail.
    if(env.NODE_ENV==='test'||/@(?:[^@]+\.)?(?:test|invalid|example|localhost)$/i.test(options.to))return {success:false,mode:'DEV_CONSOLE',error:'Test email suppressed.'};
    if(process.env.EMPLOYEE_CARD_EMAIL_PROVIDER==='brevo'){
      const key=(process.env.EMPLOYEE_CARD_BREVO_API_KEY||process.env.APPLICANT_RESET_BREVO_API_KEY||'').trim();
      const raw=(process.env.EMPLOYEE_CARD_EMAIL_FROM||process.env.APPLICANT_RESET_EMAIL_FROM||'').trim();
      const match=/^([^<>]*)<([^<>]+)>$/.exec(raw),senderEmail=(match?.[2]??raw).trim();
      if(!key||!/^\S+@\S+\.\S+$/.test(senderEmail))return {success:false,mode:'LIVE_BREVO',error:'Brevo employee card email is not configured.'};
      return sendEmployeeBrevo({...options,key,senderEmail,senderName:match?.[1].trim()||'GTS Technologies HR'});
    }


    if (this.isConfigured && this.transporter) {
      try {
        const info = await this.transporter.sendMail({
          from,
          to: options.to,
          subject: options.subject,
          html: options.html,
        });

        console.log(`✅ [MailService: LIVE_SMTP] Email delivered to ${options.to} (MessageId: ${info.messageId})`);
        return {
          success: true,
          messageId: info.messageId,
          mode: 'LIVE_SMTP',
        };
      } catch (err: any) {
        console.error(`❌ [MailService: LIVE_SMTP Failed] Could not deliver to ${options.to}:`, err.message);
        return {
          success: false,
          error: err.message,
          mode: 'LIVE_SMTP',
        };
      }
    } else {
      // DEV CONSOLE MODE
      console.log('─────────────────────────────────────────────────────────────────────────────');
      console.log(`📨 [MailService: DEV_CONSOLE MOCK EMAIL]`);
      console.log(`   From:    ${from}`);
      console.log(`   To:      ${options.to}`);
      console.log(`   Subject: ${options.subject}`);
      console.log(`   Timestamp: ${new Date().toISOString()}`);
      console.log(`   Status:  SIMULATED DELIVERY (Configure SMTP_USER & SMTP_PASS in .env for inbox delivery)`);
      console.log('─────────────────────────────────────────────────────────────────────────────');

      return {
        success: false,
        error: 'Email delivery is not configured; no message was sent.',
        messageId: `mock_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
        mode: 'DEV_CONSOLE',
      };
    }
  }
}

export const mailService = new MailService();

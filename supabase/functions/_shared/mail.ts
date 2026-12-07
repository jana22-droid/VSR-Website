// Emails from the server functions (build context D14): the sign-in code and the security notices. Every email has a
// plain-text part, contains no password and no link except to the lab's own site, and goes only to the login holder.
//
// Two ways to send, chosen by MAIL_DRIVER:
//   resend  (the default, online): Resend's email API with RESEND_API_KEY, from MAIL_FROM;
//   mailpit (local tests only): the local mail catcher that comes with the local Supabase, never online.

export interface Mail { to: string; subject: string; text: string }
export type SendMail = (mail: Mail) => Promise<void>;

export interface MailSettings {
  MAIL_DRIVER?: string;
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
  MAILPIT_URL?: string;
  LAB_NAME?: string;
  LAB_PI_NAME?: string;
}

const LOCAL_MAILPIT = /^http:\/\/(inbucket|mailpit|127\.0\.0\.1|localhost)(:\d{2,5})?$/;

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

/** The HTML part: the same text, paragraph by paragraph, escaped. */
export function htmlOf(text: string): string {
  const paras = text.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('');
  return `<!doctype html><html><body style="font:16px/1.5 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:#111;max-width:560px;margin:0 auto;padding:16px">${paras}</body></html>`;
}

/** Picks the driver from the settings; throws (so nothing is sent at all) when the settings are incomplete. */
export function mailer(env: MailSettings, fetchFn: typeof fetch = fetch): SendMail {
  const driver = env.MAIL_DRIVER || 'resend';
  if (driver === 'mailpit') {
    const base = env.MAILPIT_URL || '';
    if (!LOCAL_MAILPIT.test(base)) throw new Error('MAILPIT_URL must be the local mail catcher');
    return async (mail) => {
      const res = await fetchFn(`${base}/api/v1/send`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          From: { Email: 'no-reply@vsr.test', Name: env.LAB_NAME || 'VSR Lab' },
          To: [{ Email: mail.to }],
          Subject: mail.subject,
          Text: mail.text,
          HTML: htmlOf(mail.text),
        }),
      });
      if (!res.ok) throw new Error(`mail catcher answered ${res.status}`);
    };
  }
  if (driver !== 'resend') throw new Error('unknown MAIL_DRIVER');
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) throw new Error('RESEND_API_KEY and MAIL_FROM are needed to send email');
  return async (mail) => {
    const res = await fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: env.MAIL_FROM, to: [mail.to], subject: mail.subject, text: mail.text, html: htmlOf(mail.text) }),
    });
    if (!res.ok) throw new Error(`Resend answered ${res.status}`);
  };
}

// ---- the texts ---------------------------------------------------------------------------------------------------

export interface Where { browser?: string; place?: string }

function fromWhere(w: Where): string {
  const browser = w.browser || 'a browser';
  return w.place ? `${browser}, near ${w.place}` : browser;
}

export function codeMail(env: MailSettings, to: string, code: string, w: Where): Mail {
  const lab = env.LAB_NAME || 'VSR Lab';
  const pi = env.LAB_PI_NAME || 'Dr. Siva';
  return {
    to,
    subject: `Your ${lab} sign-in code`,
    text: [
      `Your sign-in code is ${code.slice(0, 3)} ${code.slice(3)}`,
      'It works for 10 minutes. Type it in the sign-in window on the lab website.',
      `It was asked for from ${fromWhere(w)}.`,
      `If this wasn't you, change your password and tell ${pi}.`,
      `${lab} website`,
    ].join('\n\n'),
  };
}

export function noticeMail(env: MailSettings, to: string, kind: 'locked' | 'many' | 'everywhere' | 'password', w: Where = {}): Mail {
  const lab = env.LAB_NAME || 'VSR Lab';
  const pi = env.LAB_PI_NAME || 'Dr. Siva';
  const texts = {
    locked: {
      subject: `${lab}: signing in is paused for 15 minutes`,
      lines: [
        'Someone typed a wrong password for your login 5 times in a row, so signing in is paused for 15 minutes.',
        'If this was you, wait a little and try again, or use "Forgot password?".',
        `If it wasn't you, your password still protects your account, but please tell ${pi}.`,
      ],
    },
    many: {
      subject: `${lab}: many failed sign-ins today`,
      lines: [
        'There have been more than 10 failed sign-ins to your login today.',
        `If it wasn't you, your password still protects your account. To be safe, change it and tell ${pi}.`,
      ],
    },
    everywhere: {
      subject: `${lab}: you were signed out everywhere`,
      lines: [
        `"Sign out everywhere" was used for your login from ${fromWhere(w)}. Every browser was signed out and none is trusted any more, so the next sign-in on each asks for an email code.`,
        `If this wasn't you, change your password and tell ${pi}.`,
      ],
    },
    password: {
      subject: `${lab}: your password was changed`,
      lines: [
        `The password of your login was changed from ${fromWhere(w)}. Every other browser was signed out, and the next sign-in on each asks for an email code.`,
        `If this wasn't you, use "Forgot password?" on the lab website at once and tell ${pi}.`,
      ],
    },
  }[kind];
  return { to, subject: texts.subject, text: [...texts.lines, `${lab} website`].join('\n\n') };
}

/** A change made on the website did not reach GitHub (C11: "a publish that failed"). */
export function publishFailedMail(env: MailSettings, to: string, summary: string): Mail {
  const lab = env.LAB_NAME || 'VSR Lab';
  const pi = env.LAB_PI_NAME || 'Dr. Siva';
  return {
    to,
    subject: `${lab}: a change on the website was not published`,
    text: [
      `This change could not be published: ${summary}.`,
      'Nothing on the website changed. Open the website, make the change again and press "Publish changes". Your Profile page shows it under "Recent changes".',
      `If it fails again, please tell ${pi} or the website's owner.`,
      `${lab} website`,
    ].join('\n\n'),
  };
}

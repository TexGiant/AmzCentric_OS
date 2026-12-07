import "server-only";

/*
 * Transactional email through Resend (https://resend.com), called over HTTPS so no SDK is
 * needed. Env: RESEND_API_KEY and EMAIL_FROM (e.g. "AmzCentric OS <tasks@notify.amzcentric.com>",
 * on a domain verified in Resend). Without them, emailConfigured() is false and callers skip
 * sending (notifications still show in the app).
 */

export function emailConfigured(): boolean {
  return !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

export type Email = {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** e.g. a calendar invite: { filename: "meeting.ics", content: <base64>, contentType: "text/calendar" }. */
  attachments?: Array<{ filename: string; content: string; contentType?: string }>;
};

/** Sends one email; throws a readable error on failure. */
export async function sendEmail(e: Email): Promise<void> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM,
      to: [e.to],
      subject: e.subject,
      html: e.html,
      text: e.text,
      ...(e.attachments?.length ? { attachments: e.attachments.map((a) => ({ filename: a.filename, content: a.content, content_type: a.contentType })) } : {}),
    }),
    cache: "no-store",
  });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    throw new Error(`Email provider refused the message (${res.status}): ${body}`);
  }
}

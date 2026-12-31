/**
 * The text of each kind of site email (#1081).
 *
 * Pure: no database, network or environment reads. Resend compares a retry's body
 * with the first one, so the output depends only on the input.
 */

/** `invitation` (#1177): asked for by an admin, to somebody without an account, so there is no choice to check. */
export type EmailGroup = "important" | "welcome" | "newsletter" | "invitation";

export interface EmailContext {
  displayName: string | null;
  webUrl: string;
  unsubscribeUrl: string | null;
  subjectPrefix: string;
}

export interface EmailContent {
  subject: string;
  html: string;
  text: string;
}

export interface EmailKind {
  group: EmailGroup;
  build(context: EmailContext): EmailContent;
}

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** The web address as links are built from it, whether or not the setting ends in a slash. */
export function withoutTrailingSlash(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") end -= 1;
  return url.slice(0, end);
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character]);
}

function greeting(displayName: string | null): string {
  const name = (displayName ?? "").replace(/[\s\u0085]+/g, " ").trim();
  return name ? `Hi ${name},` : "Hi,";
}

interface Link {
  label: string;
  url: string;
}

/** One paragraph, rendered to both HTML and plain text so the two cannot differ. */
interface Paragraph {
  lead?: string;
  body: string;
  link?: Link;
  footer?: boolean;
}

function paragraphHtml({ lead, body, link, footer }: Paragraph): string {
  const style = footer
    ? "margin:32px 0 0;font-size:13px;font-style:italic"
    : "margin:0 0 16px";
  const parts = [
    lead && `<strong>${escapeHtml(lead)}</strong>`,
    escapeHtml(body),
    link && `<a href="${escapeHtml(link.url)}">${escapeHtml(link.label)}</a>`,
  ];
  return `<p style="${style}">${parts.filter(Boolean).join(" ")}</p>`;
}

function paragraphText({ lead, body, link }: Paragraph): string {
  const sentence = lead ? `${lead} ${body}` : body;
  return link ? `${sentence}\n${link.label}: ${link.url}` : sentence;
}

// No colors are set, so light and dark mail apps each apply their own.
function renderHtml(paragraphs: Paragraph[]): string {
  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    "</head>",
    '<body style="margin:0;padding:24px 16px">',
    `<div style="max-width:560px;margin:0 auto;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5">`,
    ...paragraphs.map(paragraphHtml),
    "</div>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

function buildWelcome(context: EmailContext): EmailContent {
  const webUrl = withoutTrailingSlash(context.webUrl);
  const paragraphs: Paragraph[] = [
    { body: greeting(context.displayName) },
    {
      body: "Thanks for trying SwatchWatch. It is most useful once it knows what you own, so start with a few bottles you have close by.",
    },
    {
      lead: "Scan a bottle:",
      body: "photograph the front, then the sticker on the bottom.",
      link: { label: "Open Rapid Add", url: `${webUrl}/rapid-add/` },
    },
    {
      lead: "Have a spreadsheet?",
      body: "Import it in one go.",
      link: { label: "Import your collection", url: `${webUrl}/polishes/import/` },
    },
    {
      body: "After that, scan a bottle in the shop before you buy it, and SwatchWatch tells you if you already own it or have something close.",
    },
    {
      body: "This is an early beta. If something is wrong or confusing, reply to this email. It comes to me.",
    },
    { body: "Matt" },
    {
      body: "You get this because tips and news are on for your account.",
      link: context.unsubscribeUrl
        ? { label: "Unsubscribe", url: context.unsubscribeUrl }
        : undefined,
      footer: true,
    },
  ];

  return {
    subject: `${context.subjectPrefix}Welcome to SwatchWatch`,
    html: renderHtml(paragraphs),
    text: `${paragraphs.map(paragraphText).join("\n\n")}\n`,
  };
}

function buildInvitation(context: EmailContext): EmailContent {
  const webUrl = withoutTrailingSlash(context.webUrl);
  const paragraphs: Paragraph[] = [
    { body: "Hi," },
    {
      body: "You're invited to try SwatchWatch, a free web app that keeps track of the nail polish you own and tells you when a bottle you are about to buy is one you already have, or close to it.",
    },
    {
      lead: "Set up your account:",
      body: "use the email address this was sent to, and choose a password.",
      link: { label: "Accept your invitation", url: `${webUrl}/join/` },
    },
    {
      body: "It is an early beta, so some things will be wrong or confusing. If you get stuck, reply to this email. It comes to me.",
    },
    { body: "Matt" },
    {
      body: "You get this because Matt added your address to the SwatchWatch beta. If you don't want to join, ignore this email.",
      footer: true,
    },
  ];

  return {
    subject: `${context.subjectPrefix}You're invited to SwatchWatch`,
    html: renderHtml(paragraphs),
    text: `${paragraphs.map(paragraphText).join("\n\n")}\n`,
  };
}

export const EMAIL_KINDS: Record<"welcome" | "invitation", EmailKind> = {
  welcome: { group: "welcome", build: buildWelcome },
  invitation: { group: "invitation", build: buildInvitation },
};

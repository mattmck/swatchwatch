import type { ReactNode } from "react";
import {
  LEGAL_BETA_NOTE,
  LEGAL_LAST_UPDATED,
  configuredContactEmail,
  contactSentence,
  formatLegalDate,
} from "@/lib/legal";

/**
 * Layout for the public legal pages (`/privacy`, `/terms`): title, "Last updated" date, the
 * invited-beta note and a single readable column. Server component, no client JavaScript, so it
 * renders fully in the static export.
 */
export function LegalPage({
  title,
  summary,
  children,
}: {
  title: string;
  summary: string;
  children: ReactNode;
}) {
  const updated = formatLegalDate(LEGAL_LAST_UPDATED) ?? LEGAL_LAST_UPDATED;

  return (
    <article className="mx-auto w-full max-w-3xl px-5 py-10 sm:px-6 sm:py-16">
      <header className="border-b border-border/70 pb-6">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
          <span className="text-gradient-brand">{title}</span>
        </h1>
        <p className="mt-3 text-sm text-muted-foreground">
          Last updated: <time dateTime={LEGAL_LAST_UPDATED}>{updated}</time>
        </p>
        <p className="mt-4 rounded-lg border border-brand-purple/20 bg-brand-pink-light/15 px-4 py-3 text-sm text-foreground">
          {LEGAL_BETA_NOTE}
        </p>
        <p className="mt-4 text-base leading-7 text-foreground">{summary}</p>
      </header>
      <div className="mt-2">{children}</div>
    </article>
  );
}

/** One titled section. `id` gives it a stable anchor (`/privacy/#deleting`). */
export function LegalSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="mt-10 scroll-mt-20">
      <h2 id={id} className="text-xl font-semibold tracking-tight sm:text-2xl">
        {title}
      </h2>
      <div className="mt-3 space-y-4 text-base leading-7 text-foreground/90 [&_a]:font-medium [&_a]:text-brand-purple-deep [&_a]:underline [&_a]:underline-offset-2 dark:[&_a]:text-brand-lilac [&_h3]:mt-6 [&_h3]:text-base [&_h3]:font-semibold [&_h3]:text-foreground [&_li]:pl-1 [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5">
        {children}
      </div>
    </section>
  );
}

/**
 * "To <purpose>, email <address>." with the address as a `mailto:` link. Without
 * `NEXT_PUBLIC_CONTACT_EMAIL` it reads "To <purpose>, reply to your beta invitation or ask the
 * person who invited you." (see `contactSentence` in `lib/legal.ts`).
 */
export function ContactSentence({ purpose }: { purpose: string }) {
  const sentence = contactSentence(purpose, configuredContactEmail());
  return (
    <>
      {sentence.before}
      {sentence.email ? (
        <a href={`mailto:${sentence.email}`} className="break-all">
          {sentence.email}
        </a>
      ) : null}
      {sentence.after}
    </>
  );
}

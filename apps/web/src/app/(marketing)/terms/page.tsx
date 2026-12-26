import type { Metadata } from "next";
import Link from "next/link";
import { ContactSentence, LegalPage, LegalSection } from "@/components/legal-page";

/**
 * Public terms of use for the invited beta (#539). Static text, no sign-in.
 *
 * DRAFT FOR THE OWNER TO APPROVE. Deliberately not written yet, because they are legal choices and
 * not facts: a governing-law clause and a limit on liability. They are listed for the owner in the
 * pull request that added this page. When the text changes, bump `LEGAL_LAST_UPDATED` in
 * `lib/legal.ts`.
 */
export const metadata: Metadata = {
  title: "Terms of Use",
  description: "The terms for using SwatchWatch during the invited beta.",
  alternates: { canonical: "/terms/" },
};

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Use"
      summary="These are the terms for using SwatchWatch during the invited beta. By using SwatchWatch you agree to them. In these terms, “we” means the operator of SwatchWatch."
    >
      <LegalSection id="beta" title="This is a beta">
        <ul>
          <li>SwatchWatch is free during the beta, and you use it by invitation.</li>
          <li>It is unfinished. Features may change, break or be removed.</li>
          <li>The service may be paused or stopped at any time.</li>
          <li>
            Data may be lost during the beta. Keep your own copy of anything that matters to you:
            the Export menu on the <Link href="/polishes">Collection page</Link> downloads your
            collection and wishlist as a CSV or JSON file.
          </li>
        </ul>
      </LegalSection>

      <LegalSection id="account" title="Your account">
        <ul>
          <li>You must be at least 13 years old to use SwatchWatch.</li>
          <li>Your account is for you. Keep your sign-in details to yourself.</li>
          <li>You are responsible for what is done with your account.</li>
        </ul>
      </LegalSection>

      <LegalSection id="acceptable-use" title="Acceptable use">
        <p>Please use SwatchWatch for what it is for: keeping track of your nail polish. Do not:</p>
        <ul>
          <li>use it to break the law;</li>
          <li>
            upload photos or text that you have no right to use, that are illegal, or that have
            nothing to do with your collection;
          </li>
          <li>try to see, change or delete another person&rsquo;s data;</li>
          <li>try to get around sign-in, limits or other security measures;</li>
          <li>copy the catalog in bulk, or use scripts or bots that put heavy load on the service;</li>
          <li>interfere with the service or with other people&rsquo;s use of it.</li>
        </ul>
        <p>We may suspend or close an account that breaks these rules.</p>
      </LegalSection>

      <LegalSection id="your-content" title="Your content">
        <p>
          What you add to SwatchWatch stays yours: your collection, notes, mani log, looks and
          photos.
        </p>
        <p>
          You give us permission to store, copy, process and display your content only as far as
          that is needed to run SwatchWatch for you. That includes showing it back to you, backing
          it up, reading your Rapid Add photos with the services named in the{" "}
          <Link href="/privacy">Privacy Policy</Link>, and showing the items in a share link to
          people you give that link to. This permission ends when you delete the content or your
          account, apart from backups, which expire as the Privacy Policy describes.
        </p>
        <p>
          One exception: a brand name you type when adding a polish becomes part of the shared
          catalog, and stays there if you leave.
        </p>
      </LegalSection>

      <LegalSection id="catalog" title="Catalog data">
        <p>
          The catalog is built from the websites and product feeds of brands and stores, and from
          open product databases. Brand names, shade names, product pictures and prices come from
          those sources and belong to their owners. Showing them here does not mean that a brand or
          store sponsors or endorses SwatchWatch.
        </p>
        <p>
          Catalog data can be wrong or out of date. Colors shown on a screen are estimates and will
          not exactly match a real bottle. Prices and &ldquo;buy&rdquo; links are a convenience:
          check the store&rsquo;s own site before you buy.
        </p>
      </LegalSection>

      <LegalSection id="no-warranty" title="No warranty">
        <p>
          SwatchWatch is provided as it is, with no warranty of any kind. We do not promise that it
          will always be available, that it will be free of errors, or that your data will never be
          lost.
        </p>
      </LegalSection>

      <LegalSection id="leaving" title="Leaving">
        <p>
          You can stop using SwatchWatch at any time, and you can delete your account yourself on
          the <Link href="/account">Account page</Link>. The Privacy Policy says exactly what is
          deleted and what is kept.
        </p>
      </LegalSection>

      <LegalSection id="changes" title="Changes to these terms">
        <p>
          These terms will change as SwatchWatch changes. When they do, we will change the date at
          the top of this page. If you keep using SwatchWatch after a change, the new terms apply to
          you.
        </p>
      </LegalSection>

      <LegalSection id="contact" title="Contact">
        <p>
          <ContactSentence purpose="ask a question about these terms" />
        </p>
        <p>
          See also the <Link href="/privacy">Privacy Policy</Link>.
        </p>
      </LegalSection>
    </LegalPage>
  );
}

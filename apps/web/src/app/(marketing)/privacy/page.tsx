import type { Metadata } from "next";
import Link from "next/link";
import { ContactSentence, LegalPage, LegalSection } from "@/components/legal-page";

/**
 * Public privacy policy for the invited beta (#539). Static text, no sign-in.
 *
 * DRAFT FOR THE OWNER TO APPROVE. Every factual sentence below was checked against the code and
 * `infrastructure/` (the source of each fact is listed in the pull request that added this page).
 * When behaviour changes (what is stored, where, for how long, which services see it), change this
 * text in the same pull request and bump `LEGAL_LAST_UPDATED` in `lib/legal.ts`.
 *
 * The periods and places below are quoted from deployment settings, so the text is only true while
 * prod keeps these values (list also in `docs/agents/environment-variables.md`):
 * - Rapid Add photos "usually within about a day": `CAPTURE_FRAME_RETENTION_SECONDS` (86400 today)
 *   is the age at which an unfinished scan's photo becomes eligible for the hourly sweep, not a
 *   deadline. The text names the 7-day maximum of the setting and promises no upper bound, because
 *   the sweep's schedule, its per-run limit or a failed delete can push removal past the setting;
 * - backups "35 days / 3 months / 1 year": `pg_backup_retention_days`, `pg_vault_backup_retention`,
 *   `vault_backup_monthly_retention`; deleted photos "up to 60 days": `blob_version_retention_days`
 *   (30) and then `blob_soft_delete_retention_days` (30);
 * - usage data "up to 90 days": the Application Insights retention in Azure (the Log Analytics
 *   workspace itself is set to 30 days in Terraform);
 * - "Central US": `location`; processing outside the United States: the `GlobalStandard` Azure
 *   OpenAI deployment;
 * - "Resend ... 30 days": how long our Resend plan keeps sent emails;
 * - share links and Rapid Add bottle photos exist only while `SHAREABLE_WISHLIST_ENABLED`,
 *   `SHAREABLE_LOOKS_ENABLED` and `BOTTLE_CAPTURE_ENABLED` are on.
 */
export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "What SwatchWatch collects during the invited beta, where it is kept, and how to export or delete it.",
  alternates: { canonical: "/privacy/" },
};

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      summary="This page says what SwatchWatch collects, where it is kept, who else handles it, and how you can export or delete it. In this policy, “we” means the operator of SwatchWatch."
    >
      <LegalSection id="short-version" title="The short version">
        <ul>
          <li>We keep what you put in: your sign-in email, your collection and wishlist, and the photos you add.</li>
          <li>Everything is stored on Microsoft Azure in the United States.</li>
          <li>Our emails are sent by Resend, which sees your email address, your name and the email.</li>
          <li>Photos you take in Rapid Add are read by Microsoft AI services so we can identify the bottle.</li>
          <li>There are no ads, and we do not sell your data.</li>
          <li>You can export your collection and delete your account yourself.</li>
        </ul>
      </LegalSection>

      <LegalSection id="what-we-collect" title="What we collect">
        <h3>Your sign-in</h3>
        <p>
          Sign-in is handled by Microsoft Entra External ID. You sign in with an email address and
          password. We never see or store your password.
        </p>
        <p>From your sign-in we store:</p>
        <ul>
          <li>the account identifier Microsoft gives us for you;</li>
          <li>your email address, when your sign-in confirms it is verified;</li>
          <li>a handle, which starts out as your email address;</li>
          <li>
            your name: taken from your sign-in when it has one, otherwise the one you type, and you
            can change it on the <Link href="/account">Account page</Link>;
          </li>
          <li>your role (user or admin), when your account was created, and when each sign-in was last used.</li>
        </ul>

        <h3>Emails we send you</h3>
        <p>There are two kinds of email:</p>
        <ul>
          <li>
            <strong>Important emails</strong> about your account, security, or changes to the
            service. These are always on.
          </li>
          <li>
            <strong>Tips and news</strong>: a welcome email, then occasional updates. These are
            optional. You can turn them off at any time on the{" "}
            <Link href="/account">Account page</Link> or from any of those emails.
          </li>
        </ul>
        <p>
          When you are invited to the beta, we store the email address you were invited with and send
          an invitation to it.
        </p>
        <p>
          We store your choice about tips and news, when and where you made it, and a record of the
          emails queued for you and whether they were sent.
        </p>

        <h3>Your collection</h3>
        <p>
          We store what you enter: the polishes in your collection and wishlist (including ones you
          have archived or marked for destash), quantities, notes, tags, ratings, sizes, purchase
          prices and dates, expiration dates, your mani log, the looks you save, barcodes you scan,
          and shades you add that are not in the catalog. We also store the names of the places
          where you keep your polishes, and which polish is where. If you choose a skin tone
          preference on the Looks page, it is kept in your browser and inside any look you save with
          it.
        </p>
        <p>
          A spreadsheet you upload on the Import page is kept for about 24 hours while you review
          it, and is then deleted. The polishes you choose to import become part of your collection.
        </p>

        <h3>Your photos</h3>
        <ul>
          <li>
            <strong>Nail and mani photos</strong> you attach to a polish or a mani are stored until
            you remove them or delete your account.
          </li>
          <li>
            <strong>Rapid Add photos</strong> of a bottle are kept only while the scan is being
            worked out. They are deleted when the scan finishes. If a scan is left unfinished,
            they are removed automatically, usually within about a day. How long we wait is a
            setting, which can be as long as seven days, and removal can take a little longer than
            the setting because the clean-up runs on a schedule. The text read from the photo
            stays with your scan history.
          </li>
          <li>
            <strong>Photo Match</strong> photos are used to find matching colors and are not stored.
          </li>
        </ul>

        <h3>Usage and error data</h3>
        <p>
          The website and the API send usage and error data to Azure Application Insights, a
          Microsoft monitoring service in our Azure account. It records the pages you open, errors,
          how long requests take, a small number of feature events (for example that a mani was
          logged or an import finished), and your browser and device type. Application Insights
          also works out an approximate location (country and city) from your IP address; with the
          settings we use it does not keep the IP address itself.
        </p>
        <p>
          When you are signed in, this data is tagged with your internal account number, and the
          API&rsquo;s logs also record the account identifier Microsoft gives us for you. It never
          includes your email address. The website removes image links and share-link codes from
          what it sends.
          Application Insights sets two cookies in your browser
          (<code>ai_user</code> and <code>ai_session</code>) to tell visits apart. This data is kept
          for up to 90 days and then deleted automatically.
        </p>

        <h3>In your browser</h3>
        <p>
          To keep you signed in and to let the app open when you are offline, your browser stores
          your sign-in session, a saved copy of the first page of your collection and of polishes
          you have opened, your Rapid Add shelf, and a few preferences. This stays on your device;
          clearing the site&rsquo;s data in your browser removes it.
        </p>
      </LegalSection>

      <LegalSection id="who-handles-it" title="Who handles your data">
        <p>
          <strong>Microsoft Azure</strong> hosts SwatchWatch: the website, the API, the database,
          photo storage and monitoring all run in our Azure account in Microsoft&rsquo;s Central US
          region. Your sign-in account is held by Microsoft Entra External ID, also in the United
          States.
        </p>
        <p>
          <strong>Microsoft AI services read your Rapid Add photos.</strong> When you photograph a
          bottle in Rapid Add, the photo is sent to two services in our Azure account: Azure AI
          Document Intelligence reads the text on the label, and Azure OpenAI reads the label and
          the color of the polish. Azure OpenAI is set up so that Microsoft may process a request in
          a data center outside the United States. Nail photos, mani photos and Photo Match photos
          are not sent to these services.
        </p>
        <p>
          <strong>Resend</strong> sends our emails. It receives your email address, your name and
          the text of each email, in the United States, and keeps them for 30 days, also if you
          delete your account in that time.
        </p>
        <p>
          We use no other analytics service and no advertising network. Fonts are served from our
          own site.
        </p>
        <p>
          <strong>Links to brands and stores.</strong> A &ldquo;buy&rdquo; link opens the brand&rsquo;s
          or store&rsquo;s own website. We add no affiliate or tracking codes to these links, we do
          not record which ones you follow, and the link does not tell the store which page you came
          from. Once you are on their site, their privacy policy applies.
        </p>
        <p>
          The operator of SwatchWatch has administrator access to the database and storage in order
          to run and fix the service.
        </p>
      </LegalSection>

      <LegalSection id="private-photos" title="Your photos are private">
        <p>
          Your photos are stored in a private container. The app shows them only to you, through
          links that work only with your own sign-in. They are never part of the shared catalog or
          of a share link.
        </p>
        <p>
          Every nail and mani photo is re-encoded on our server before it is stored, which removes
          the hidden details a phone adds to a picture (EXIF data such as GPS location, camera
          model and timestamps).
        </p>
      </LegalSection>

      <LegalSection id="share-links" title="Share links">
        <p>
          You can create a public link to your wishlist or to a saved look. Nothing is shared until
          you do. Anyone who has the link can see:
        </p>
        <ul>
          <li>the display name you chose for the link;</li>
          <li>for a wishlist: the brand, shade, finishes, color and catalog picture of each polish;</li>
          <li>
            for a look: the look&rsquo;s style and colors, and the brand, shade, finishes and catalog
            picture of the catalog polishes in it.
          </li>
        </ul>
        <p>
          A share link never shows your email address, notes, prices, quantities, your own photos,
          or shades you added privately. You can turn a link off at any time, and it stops working
          straight away.
        </p>
      </LegalSection>

      <LegalSection id="deleting" title="Keeping and deleting your data">
        <p>We keep your data until you delete it or delete your account.</p>

        <h3>Deleting your account</h3>
        <p>
          You can delete your account yourself on the <Link href="/account">Account page</Link>.
          This deletes your collection, wishlist, mani log, saved looks, share links, scanned
          barcodes, scan history, imports, your photos, your email choices and your account record. It cannot be undone.
        </p>
        <p>Some things are not deleted:</p>
        <ul>
          <li>
            <strong>Your sign-in.</strong> Deleting your account does not delete your sign-in,
            which is held by Microsoft Entra External ID. Nothing is created again unless you choose
            to start a new account.{" "}
            <ContactSentence purpose="have the sign-in itself removed" />
          </li>
          <li>
            <strong>Your invitation.</strong> The email address you were invited with stays on our
            invite list, so that you can start a new account.{" "}
            <ContactSentence purpose="be taken off the list" />
          </li>
          <li>
            <strong>Shared catalog entries.</strong> A brand name you typed becomes part of the
            shared catalog and stays. A shade you added privately also stays if another person has
            it in their collection or it was approved for the shared catalog, and then with no link
            to you.
          </li>
          <li>
            <strong>Administration records.</strong> If an administrator changed, suspended,
            merged or deleted your account, the record of that action is kept, and it can include
            your handle or email address.
          </li>
          <li>
            <strong>Usage and error data</strong> carries your account number and Microsoft account
            identifier, not your email address, and is deleted after up to 90 days, as above.
          </li>
        </ul>

        <h3>Backups</h3>
        <p>
          Deleted data stays in backups until they expire. We use backups only to restore the
          service after a failure.
        </p>
        <ul>
          <li>The database can be restored to any point in the last 35 days.</li>
          <li>
            A weekly database backup is kept for 3 months, and the first backup of each month is
            kept for 1 year.
          </li>
          <li>
            A deleted photo, including a Rapid Add photo, can still be recovered from storage for up
            to 60 days: it is kept as an earlier version for up to 30 days and can then be restored
            for 30 more. After that it is gone for good.
          </li>
        </ul>
        <p>
          If a photo cannot be deleted at the moment you delete your account, a daily clean-up
          removes it.
        </p>
      </LegalSection>

      <LegalSection id="what-we-do-not-do" title="What we do not do">
        <ul>
          <li>We do not show ads.</li>
          <li>We do not sell or rent your data.</li>
          <li>
            We do not send tips and news to anyone who has turned them off. They are on unless you
            turn them off, at first sign-in, on the Account page or from any of those emails.
          </li>
        </ul>
      </LegalSection>

      <LegalSection id="beta" title="The beta, and exporting your data">
        <p>
          SwatchWatch is free during the invited beta. It may change or stop, and data may be lost
          while it is in beta, so keep your own copy of anything that matters to you.
        </p>
        <p>
          You can download your collection and wishlist as a CSV or JSON file from the Export menu
          on the <Link href="/polishes">Collection page</Link>. The export does not include your
          photos, mani log or saved looks.
        </p>
      </LegalSection>

      <LegalSection id="children" title="Children">
        <p>
          SwatchWatch is not directed at children, and you must be at least 13 years old to use it.
          If you believe a child under 13 has given us personal information, tell us and we will
          delete it.
        </p>
      </LegalSection>

      <LegalSection id="changes" title="Changes to this policy">
        <p>
          When this policy changes, we will change the date at the top of this page. If SwatchWatch
          starts collecting something new or sharing data with someone new, this page will say so
          before that happens.
        </p>
      </LegalSection>

      <LegalSection id="contact" title="Contact">
        <p>
          <ContactSentence purpose="ask a question about this policy or about your data" />
        </p>
        <p>
          See also the <Link href="/terms">Terms of Use</Link>.
        </p>
      </LegalSection>
    </LegalPage>
  );
}

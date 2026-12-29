# Email sent by SwatchWatch, starting with a welcome email: design

Status: approved by the owner on 2026-12-28. Built (#1081) and off everywhere; the privacy page change is
held until email is switched on in production. Points marked **(my call)** were not discussed with the
owner and can be changed.

## Why

SwatchWatch sends no email. Microsoft Entra sends the sign-in codes, and `hello@swatchwatch.app` is a
forwarding address the owner answers by hand. The owner wants the site to be able to send email, with a
welcome email as the first use and a newsletter possible later. `swatchwatch.app` is already verified
for sending in Resend (free plan: 100 emails a day, 3,000 a month).

## Goals

1. A small, reusable way for the API to send an email, off by default.
2. Each person is told about important emails and chooses about optional ones when they first sign in.
3. A welcome email to new people who left the optional box ticked.
4. Anyone can stop optional emails from the Account page or from the email itself.

## Non-goals

- Writing or sending a newsletter. Only the choice about it is stored now.
- Any important email. The rules for them are set here; none is built.
- Replacing the owner's hand-sent beta invite (`docs/beta-invite.md`): it has to arrive before an
  account exists.
- An admin screen for email, open or click tracking, or a phone app screen.

## What would make this a failure

- Sign-in or saving the first screen gets slower, or breaks, because of email.
- Someone gets the same email twice, or an optional email after saying no.
- A deleted account that comes back from an open tab gets a welcome.

## What the owner decided

- Two groups: **important** emails (always on) and **optional** emails (welcome and newsletter).
- **One checkbox** for the optional group, **ticked by default**.
- The welcome and newsletter choices are **stored separately**, so the box can be split later.
- **Existing accounts start as yes** (the owner and Angela). They do not get a late welcome.
- Sending happens in the background, each send is recorded, and it is off by default.

## What people see

### First sign-in

The "What should we call you?" screen (`apps/web/src/components/account-gate.tsx`) gains an email part:

```
What should we call you?
[ Angela                    ]

Emails go to angela@example.com

Important emails
About your account, security, or changes to the service. Always on.

[x] Send me tips and news
    A welcome email, then occasional updates. Unsubscribe any time.

[ Continue ]
```

- It is shown when the account has an email and has made no email choice. An account that already has a
  name, or whose sign-in carries one, sees the same screen with the name filled in: today such a
  person skips the screen, and would never be asked.
- Nothing is recorded until the person presses Continue. The tick on screen is not a choice by itself.
- An account with no stored email is not asked about email. It is asked once an email is stored.
- With the feature off, the screen is as it is today.
- Someone who already uses the app is not interrupted: the screen comes before the app the next time it
  is opened, never over a page in use **(my call)**.
- An unreachable API, or one too old to know about email choices, never blocks the app.

### Account page

An "Emails" card on `/account`: the address, the line about important emails, and one switch, "Tips and
news". It sets both stored choices. Turning it on later does not send a welcome.

### Unsubscribe

Every optional email ends with an unsubscribe link to a public page, `/unsubscribe/?token=…`, with one
button, "Stop tips and news". Opening the page changes nothing, because mail scanners open links. The
button turns both optional choices off, with no sign-in. The page then says it is done and that
important emails still come. An unknown token gets a plain "This link no longer works" and a pointer to
the Account page.

### The welcome email (draft for the owner to edit)

It sends people back to the app to add their first bottles.

> **From:** SwatchWatch <hello@swatchwatch.app>
> **Subject:** Welcome to SwatchWatch
>
> Hi Angela,
>
> Thanks for trying SwatchWatch. It is most useful once it knows what you own, so start with a few
> bottles you have close by.
>
> **Scan a bottle:** photograph the front, then the sticker on the bottom. [Open Rapid Add]
>
> **Have a spreadsheet?** Import it in one go. [Import your collection]
>
> After that, scan a bottle in the shop before you buy it, and SwatchWatch tells you if you already
> own it or have something close.
>
> This is an early beta. If something is wrong or confusing, reply to this email. It comes to me.
>
> Matt
>
> *You get this because tips and news are on for your account. [Unsubscribe]*

Sent as HTML and plain text, with no images **(my call)**: it renders everywhere. The name is escaped
in HTML.

## Approaches for sending

| | How | Trade-off |
|---|---|---|
| **A. A to-send list in the database and a timer (chosen)** | Saving the first choice also adds a row to a to-send table, in one transaction. A timer picks rows up every 5 minutes | Email arrives up to 5 minutes later. The choice and the send can never disagree, retries are simple, and the same table is the record of what was sent |
| B. Send during the request | The API calls Resend while saving the choice | Instant, but a slow or failing Resend slows the first screen, and a failed send is lost |
| C. Resend's own contacts and automations | Copy people into Resend and let it send | Least code, but choices live in two places and every address is copied there up front |

The owner agreed to background sending with a record of each send. A over a storage queue is **(my
call)**: a queue message can be lost between saving the choice and queueing it.

## How it works

### Data (one new migration)

- **`user_email_preference`**, one row per account that has chosen: `user_id` (key, cascades on account
  delete), `welcome_opt_in`, `newsletter_opt_in`, `source` (`first_sign_in`, `account_page`,
  `unsubscribe`, `owner_set`), `wording_version` (which text the person saw; null for `owner_set`),
  `unsubscribe_token` (random, unique), `decided_at`, `updated_at`. **No row means no choice yet, and
  no optional email.**
- **`email_message`**, the to-send list and the record: id, `user_id` (cascades), `kind`, `status`
  (`pending`, `sent`, `cancelled`, `failed`), attempts, first and next attempt times, Resend's id, a
  short error code, timestamps. Unique on `user_id` + `kind` for `welcome`. It never stores the address
  or the text.
- The migration gives accounts created before 2026-12-29 (UTC) a preference row, both choices yes,
  `owner_set`. The fixed date is **(my call)**: the owner's "yes" was given on 2026-12-28 for the owner
  and Angela, and the migration runs by itself on deploy. Later accounts get no row and are asked. It
  adds no `email_message` rows, so nobody existing gets a welcome.
  Someone who starts an account after the migration has run but before that date is new: they are asked
  and can get a welcome, like anyone after it. Before the production release, list
  the accounts created before that date; if anyone else is there, leave them out so they are asked.
- Both tables go in `USER_OWNED_DELETES` and in the admin account merge. On a merge the surviving
  account keeps its own choice; if it has none it takes the other's. It never gets a second welcome.

### API

- `GET /api/account` also returns `emailPreferences`: absent while email is off, null when no choice was
  made, otherwise the two choices. The web needs nothing else to know what to show.
- `PATCH /api/account` accepts a name, email choices, or both. It accepts the two choices separately;
  the web sends the same value for both. While email is off it still applies a no to a stored choice, and
  nothing else. The first choice with welcome on adds the `welcome` row in the
  same transaction, but only when it comes from the first sign-in screen and the account is at most 7
  days old **(my call)**. Someone who signed up while email was off is asked, but does not get "add your
  first bottles" weeks later.
- `POST /api/email/unsubscribe?token=…`: no sign-in, answers the page's button and the one-click button
  mail apps show. Safe to repeat. It gives the same answer for unknown and known tokens to a mail app;
  the page is told the difference. It never returns an address or a name. The page sends the token in
  a header, as the share links do (`lib/share-link-request.ts`). Mail apps can only post to the address
  in the email, so one-click puts the token in the API's request log. That is accepted **(my call)**:
  the token can only turn optional email off.

### Sending

- A timer, `email-sender`, registered with `registerTimer`, runs every 5 minutes, handles up to 20 rows
  a run, and does not run two copies on one row (`FOR UPDATE SKIP LOCKED`, or a claim).
- Just before each send it reads the account again. It cancels the row if the account is suspended, has
  no email, or has since turned that kind off. The statement that marks the send as started checks the
  choice once more. An unsubscribe in the moment between that and the call to Resend can still be
  followed by that one email; closing this would mean holding a lock during the call **(my call)**.
- It calls Resend's `POST /emails` with `fetch` **(my call: no new package for one call)**, a 10 s
  limit, and `Idempotency-Key: <environment>/<kind>/<email_message id>/<created_at in ms>`. The key is
  the same for every try of one row, and differs for another row that gets the same id after a database
  restore. Resend remembers a key for 24 hours, so an unclear result (timeout, server error) is retried with growing gaps for at most 20
  hours after the first attempt, then marked `failed`. An unclear send is never retried past that.
- A clear "over quota" answer (429) sent nothing: the row waits, and expires as `failed` after 3 days,
  because a late welcome is worse than none. A refused
  address or message is `failed` at once. A refused key or sender is our own fault: the rows wait, the run
  stops and fails, and they go out once it is fixed (or expire after the same 3 days).
- Optional emails carry `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`.
- A `failed` row ends the timer run as failed (`failTimerRun`), which feeds the "scheduled job failed"
  alert once `email-sender` is added to its list of timers in `infrastructure/main.tf`. Logs and telemetry carry the kind and result, never the address or the
  token (one-click's request log aside, see API). The web's telemetry strips the token from the page
  address, as it does for share links.
- Resend stops sending to addresses that bounced or complained by itself. Reading that back is left out
  for now **(my call)**.

### Adding another kind later

Each kind is one entry in code: its name, its group (`important`, `welcome` or `newsletter`), and a
function that builds the subject, HTML and text. The group decides whether a choice is needed. Only
messages a person must have about their account, security or the service may be `important`.

### Settings

| Setting | What |
|---|---|
| `EMAIL_ENABLED` | The switch: exactly `true` is on. Internal: the web goes by whether `emailPreferences` is there. Off: no question, no queueing, no sending |
| `RESEND_API_KEY` | Secret, in Key Vault through Terraform. One sending-only key per environment, separate from the owner's Gmail key. The owner creates it and stores it as a GitHub secret |
| `EMAIL_FROM` | `SwatchWatch <hello@swatchwatch.app>`; replies reach the owner through forwarding |
| `PUBLIC_WEB_URL` | Base address for links in emails |
| `EMAIL_ENVIRONMENT` | `dev` or `prod`: for the subject prefix and the send-once key |

Dev subjects start with `[dev]`. Turning the switch off stops sending; rows that waited longer than 3
days are not sent when it comes back on. On with no key: the timer fails loudly, people are unaffected.

## Privacy and rules

- The privacy page must name Resend (it receives the address, name and text of each email, in the
  United States), describe the two groups, and replace "We do not send marketing email" with what is
  true: tips and news, on unless you turn them off. Resend keeps
  sent emails for 30 days, also after an account is deleted, and the page must say so. It ships with the switch.
- A ticked-by-default box suits the US beta. It is not valid consent in the EU or UK. Before inviting
  anyone there, untick it for them and ask again: `source` and `wording_version` show who was asked how.
- Before the first newsletter: a postal address in the footer (US rules; a PO box works) and a check of
  the daily limit. This is a summary, not legal advice.

## Deleted accounts

A deleted account can reappear, empty, when another tab is still signed in. It has no preference row,
so it gets no email unless the person presses Continue on the first screen again. A separate task is
changing that behaviour and may touch the same screen; whichever lands second rebases on the other.

## Testing

- **Unit:** when the screen shows, the 7-day limit, preference parsing, each send result (sent, unclear, over quota,
  refused), cancelling, HTML escaping, the unsubscribe headers, and that opening the unsubscribe page
  changes nothing.
- **Against a real database:** first choice queues one welcome, including two requests at once; an
  account-page change queues none; unsubscribe; delete; merge; two timer runs at once.
- **By hand on dev:** a new account, to a Gmail and an iCloud address. Check it is not in spam, that the
  links open dev, and that unsubscribe works from the link and from Gmail's own button.
- Tests never call Resend.

## Order of work

1. Migration, preferences in the account API, first screen and Account card, behind the switch.
2. Sender, welcome email, unsubscribe.
3. Settings, Terraform, privacy page, docs.
4. Owner: create the dev key, turn on dev, check by hand. Then the same for production.

## Left to the builder

Exact column types and indexes, file layout, retry gaps, page styling within the existing components,
and small wording changes that keep the meaning.

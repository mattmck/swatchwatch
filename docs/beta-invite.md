# Beta invite

A draft for the owner to edit and send. Only the two parts below the line go to testers.

## Before sending

These are still open, and each one changes the text (`docs/mvp-launch-plan.md`, sections 6 and 8):

- [ ] **The release to production.** The text describes `dev`. Production needs the release, and then its catalog filled: until that is done most scans and searches there find nothing.
- [ ] **Invites (#1177) live in production.** Admin → Invites emails each address its link and lets only those addresses in; no password is sent. Follow the order in `docs/agents/auth-telemetry-backups.md` → Invited-only sign-up. That email has a short text of its own (`buildInvitation` in `packages/functions/src/lib/email/kinds.ts`), so send this note only if you want to say more.
- [ ] **The feedback address.** Replace `[FEEDBACK ADDRESS]` in both parts. Set `NEXT_PUBLIC_CONTACT_EMAIL` for the production build if "Send feedback" should appear in the account menu.
- [ ] **Your own dry run on production (L1).** Follow "What to try" on a real iPhone and Android phone, and correct anything that differs. The camera flow, the home screen steps and deleting a real account have not been checked on a phone.
- [ ] **What the first tester said stopped her (L3).** Fix it, or add it to "What does not work yet".
- [ ] **The sign-off.** Replace `[YOUR NAME]`.

---

## The invite note

Subject: Would you try my nail polish app?

Hi,

I have been building SwatchWatch, a free web app that keeps track of the nail polish you own and tells you when a bottle you are about to buy is one you already have, or close to it. I would like you to try it with your own collection.

It is here: https://www.swatchwatch.app

It is invite-only, so please use the email address I sent this to. You will get a second email with a link to set up your account.

This is an early beta and it will have defects. What helps me most is hearing where you got stuck, any bottle it got wrong, and whether you would open it again next week. Blunt is fine.

The page below takes about 15 minutes on your phone. Send anything you notice to [FEEDBACK ADDRESS].

Thank you,
[YOUR NAME]

## What to try

Have your phone and about five bottles near you, including one or two from smaller brands. If you keep a spreadsheet of your collection, have that ready too.

### 1. Sign in

1. Open the link in your invitation in Safari on an iPhone, or in Chrome on Android.
2. Tap **Create my account**. Use the email address you were invited with, enter the code you are emailed, and choose a password.
3. If you are asked "What should we call you?", type your name and tap **Continue**.

You should land on the Dashboard.

### 2. Add it to your home screen

- **iPhone, in Safari:** tap the Share button, then **Add to Home Screen**, then **Add**.
- **Android, in Chrome:** tap **Install app** if the Dashboard offers it. Otherwise open Chrome's menu (three dots) and choose **Add to Home screen** or **Install app**.

Open SwatchWatch from the new icon. You may need to sign in once more.

### 3. Bring your collection in

**If you have a spreadsheet**

1. Save it as a CSV file. Google Sheets, Excel and Numbers can all do this. It needs a column for the brand and one for the shade name.
2. On the Dashboard, tap **+ Add Polish**, then **Import a spreadsheet**, then **Choose file**.
3. Check that the columns were understood, then tap the **Match** button.
4. Look through **Needs review** and **Not in catalog**. You can add shades we do not have as private shades that only you can see. Rows you leave undecided are skipped.
5. Tap the **Import** button at the bottom.

The limit is 1,000 rows per file. No spreadsheet? Go straight to the bottles.

**Photograph a few bottles**

1. Tap the **Rapid Add** icon at the top of the screen. It is the solid colored button with a barcode on it.
2. Tap **Start camera** and allow the camera. If the camera gives you trouble, use **Upload photo**.
3. Follow the prompts, usually the front of the bottle and then the sticker on the bottom. Hold the bottle about 6 inches away. The photo is taken when you hold still, or when you tap the picture. If a side has nothing to show, tap **Can't see it**.
4. Read the answer:
   - **You don't own this yet:** it found the shade. Tap **Add to collection**.
   - **Which one is it?** It is not sure. Tap the right shade, or **None of these**.
   - **Add it as new:** the shade is not in our catalog. Correct the brand and name, then tap **Add**.
   - **Not found — add it:** it could not read enough. Tap **Add manually**, or **Scan next** to try again.
5. After you add a bottle, the camera is ready for the next one. To move on without adding, tap **Scan next**.

### 4. Check for a duplicate before you buy

1. In Rapid Add, photograph a bottle you have already added. It should say **You own this**. Tap **Scan next**, so that it is not counted twice.
2. Photograph a bottle you have not added that is close in color to one you have. If it finds a near match, it says **New to you — but close** and shows yours beside it. You can tap **Add anyway**, **Wishlist instead** or **Cancel**.

Next time you are in a shop, try this before you pay. Nothing is added until you say so.

### 5. Search by color

1. Tap the **Search** icon (the magnifying glass) at the top. The page is called Color Search.
2. Tap a color on the wheel. Use the slider beside it for lighter or darker. The list under it shows the closest polishes.
3. Scroll down to the list of polishes and tap **My Collection** to see only your own.
4. Go back up and open **Harmonies**. Under **Recommended Palettes**, tap a palette. The list then shows polishes that suit it. "Have" is how much of the palette you already own.

### What works

- Importing a spreadsheet, photographing bottles, and adding a polish by hand.
- Checking whether you own a bottle, or something close to it.
- Browsing and filtering your collection, and keeping a wishlist.
- Color search and harmonies.
- Downloading your collection, with **Export** on the Polishes page. On a phone it is behind the three dots at the top.

Your photos and your collection are private to your account, and you can delete the account at any time from the account menu (the round button at the top right); the details are at https://www.swatchwatch.app/privacy. Deleting the account removes your collection and photos but not your sign-in, so if you sign in again you can start a new, empty account.

### What does not work yet

- **Scanning often asks instead of guessing.** In our last test, with 83 bottles that are in the catalog, it recognized 59 straight away. Nearly all the others ended with a question, and none was matched to the wrong shade. Those were careful photos, so expect more questions with a phone in your hand. If it ever names the wrong shade, please tell me.
- **Some brands and shades are missing,** most often small brands and older limited editions. You can add those by hand.
- **Barcodes are not enough on their own** for most brands. Photograph the bottle instead.
- **The close-color check can miss things.** It needs a known color for both polishes, and not every shade has one.
- **There is no app in the App Store or Google Play.** The home screen icon is the app for now.

### Where to send feedback

Write to [FEEDBACK ADDRESS], or reply to the message that brought you here. If you see **Send feedback** in the account menu, that works too: it starts an email that already says which page you were on.

A sentence is enough. These help most:

- What you were trying to do, and what happened instead.
- For a scan that went wrong: the brand and shade on the bottle, and what the app said.
- A screenshot, and which phone you have.
- What you expected to find and did not.

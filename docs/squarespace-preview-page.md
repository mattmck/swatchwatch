# Squarespace Preview Page (swatchwatch.com)

This project includes a modern, motion-rich preview snippet tailored for a Squarespace Code Block.
The current version uses a minimal, black-first, Framer-inspired visual direction with SwatchWatch-specific content.

- Snippet file: `docs/squarespace-preview-snippet.html`
- Alt vibe file: `docs/squarespace-preview-snippet-alt.html`
- Living implementation/comparison doc: `docs/squarespace-preview-implementation-comparison.md`
- Source messaging: `docs/mvp-backlog.md` and `docs/implementation-guide.md`

## How to publish in Squarespace

1. Create a blank page in Squarespace.
2. Add a **Code Block** to the page.
3. Paste the full contents of `docs/squarespace-preview-snippet.html` into the block.
4. Save and preview.
5. Optional: wire the CTA form to your email platform by replacing the placeholder form behavior.

### Alternate style option

- Use `docs/squarespace-preview-snippet-alt.html` for the iridescent beauty-editorial variant.
- Keep `docs/squarespace-preview-snippet.html` for the monochrome premium variant.

## What this preview highlights

- User-first rapid onboarding flow
- Voice-first add experience ("talk to the app's AI")
- Live video / photo capture path to polish AI
- Color matching as a core utility
- Harmony picking for better combinations
- Fast confirm-and-save inventory pattern
- Screenshot-style preview snippets for color wheel, polish table, and harmony creator
- Milestone snapshot (M0-M4)

## Notes

- The design is responsive and optimized for both desktop and mobile.
- The visuals are pure CSS/SVG graphics (no screenshots).
- If your Squarespace template strips `<script>`, keep the page as-is without pointer-reactive motion; all core visuals still work.

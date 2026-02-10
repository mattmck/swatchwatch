# Squarespace Preview Page - Implementation + Comparison (Living Document)

Last updated: 2026-02-10
Owner: Product/Marketing + Engineering

## Purpose

Track how the SwatchWatch `swatchwatch.com` preview page was implemented, compare active design variants, and capture launch decisions over time.

## Deliverables (Current)

- Primary snippet (monochrome premium): `docs/squarespace-preview-snippet.html`
- Alternate snippet (iridescent beauty-editorial): `docs/squarespace-preview-snippet-alt.html`
- Publish guide: `docs/squarespace-preview-page.md`
- Comparison artifacts:
  - `docs/assets/squarespace-preview/monochrome-desktop.png`
  - `docs/assets/squarespace-preview/monochrome-mobile.png`
  - `docs/assets/squarespace-preview/iridescent-alt-desktop.png`
  - `docs/assets/squarespace-preview/iridescent-alt-mobile.png`

## Implementation Summary

### Content/positioning

- User-first messaging focused on rapid onboarding through:
  - talking to app AI
  - streaming live video/photos to polish AI
- Feature emphasis shifted toward:
  - color matching
  - harmony picking
  - quick inventory confirmation and save flow

### Visual system

- Implemented two complete art directions from the same content architecture:
  - Version A: monochrome premium, minimal SaaS-like
  - Version B: iridescent beauty-editorial, emotional/brand-led
- Added screenshot-style UI preview snippets inside the page:
  - color wheel matcher
  - polish inventory table
  - harmony creator

### Interaction/motion

- Pointer-reactive ambient orb effects (with reduced-motion fallback).
- Animated flow pipeline with moving signal indicator and explanatory step cards.
- Responsive behavior verified for desktop and mobile layouts.

## Variant Snapshots

### Version A - Monochrome Premium

Desktop:

![Monochrome desktop](assets/squarespace-preview/monochrome-desktop.png)

Mobile:

![Monochrome mobile](assets/squarespace-preview/monochrome-mobile.png)

### Version B - Iridescent Beauty-Editorial (Alt)

Desktop:

![Iridescent desktop](assets/squarespace-preview/iridescent-alt-desktop.png)

Mobile:

![Iridescent mobile](assets/squarespace-preview/iridescent-alt-mobile.png)

## Side-by-side Comparison

| Criterion | Version A: Monochrome Premium | Version B: Iridescent Alt |
|---|---|---|
| First impression | Clean, minimal, product-serious | High-emotion, beauty-forward, brand-distinct |
| Trust/clarity | Very strong | Strong, but more stylized |
| Brand memorability | Medium | High |
| Fit for color/harmony narrative | Good | Excellent |
| CTA readability | Excellent | Excellent |
| Risk level | Lower | Moderate |
| Launch recommendation | Safe default | Preferred for SwatchWatch brand personality |

## Current Recommendation

Launch with **Version B (Iridescent Alt)** as the primary public preview.

Keep **Version A (Monochrome Premium)** ready as immediate fallback if:

- campaign audience responds better to neutral SaaS tone,
- or conversion testing shows lower CTR on the stylized treatment.

## Publishing Steps

1. In Squarespace, create/open the preview page.
2. Add a Code Block.
3. Paste one full snippet file:
   - `docs/squarespace-preview-snippet-alt.html` (recommended)
   - or `docs/squarespace-preview-snippet.html` (fallback)
4. Save and preview on desktop and mobile.
5. Connect CTA form action to your email platform when ready.

## Living Decision Log

- 2026-02-10: Created initial Squarespace snippet and roadmap-driven content structure.
- 2026-02-10: Refocused messaging on user outcomes and voice/live-video onboarding.
- 2026-02-10: Added screenshot-style component previews.
- 2026-02-10: Applied Framer-inspired monochrome premium pass.
- 2026-02-10: Rebuilt onboarding flow as animated visual pipeline.
- 2026-02-10: Added iridescent beauty-editorial alternate variant.

## Next Review Checklist

- [ ] Finalize launch variant after stakeholder review.
- [ ] Wire CTA to production email capture flow.
- [ ] Add analytics event naming for CTA clicks and scroll depth.
- [ ] Capture post-publish screenshots from live Squarespace URL.
- [ ] Update this document with decision owner + publish date.

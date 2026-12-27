# The new look on the public, share and admin pages

2026-12-26. The landing page opens with a color chart of real catalog polishes instead of a gradient: `GET /api/catalog/stats` now also returns a sample of colors (`colors`, at most 150 `{ hex, finishes }`, no names). "See which colors go together" picks from the same polishes instead of made-up palettes. The shared wishlist and look show painted tips and end with the chart. Privacy and terms use the new type. The admin tabs mark the open one with the selection color. The link preview image shows the headline and the chart.

Rules: `docs/agents/design.md`; routes: `docs/agents/web-routes.md`; components: `apps/web/README.md`.

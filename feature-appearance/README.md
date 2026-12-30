# PWA slogans and appearance review

This review bundle adds admin-managed random PWA splash slogans and makes the PWA follow the currently published `website_appearance.theme` value.

## Files changed

- `index.html`: adds the slogan editor to Website Appearance and updates the St. Patrick's Day palette for stronger readable contrast. Christmas stays selectable as a review option so existing saved settings continue to render.
- `app/index.html` and `app/app.js`: show a random configured slogan and apply the published theme, with local cached settings for offline launches.
- `sw.js`: bumps the PWA shell cache version so updated assets can replace the installed cache.
- `feature-appearance/website_appearance_splash_slogans.sql`: adds the slogan array to the existing appearance row.

## Rollout order

1. Review the theme changes and slogan wording.
2. Apply the SQL migration first. It adds one column to `public.website_appearance`; it does not change row-level security policies.
3. Deploy the updated site and PWA files together.
4. Open Website Appearance as an admin, edit the one-slogan-per-line list, then apply.

The PWA reads `website_appearance` with the same public read path already used by the main page for the published theme. Both the main page and PWA fall back to reading `theme` alone if the new column is not present yet. If the project’s current public SELECT policy does not expose the row to the anonymous PWA client, the PWA keeps its local/default settings and logs a warning; do not broaden policies without checking the live policy first.

Date-based theme selection is intentionally not part of this review. The current manual theme selector remains for palette review. After the palettes are approved, date rules can replace that selector and feed the same shared theme setting to the PWA.

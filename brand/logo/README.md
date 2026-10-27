# Mise Logo Kit

## Current mark — the M monogram (ruled by Joshua, 2026-10-26)

The gold M monogram with a diamond at its heart is the main Mise logo
(kit + website). It supersedes the four-diamond mark, which is retired
below — its files stay in place; deletion is Joshua's call.

| File | Size | Use |
|------|------|-----|
| `favicon.ico` | 16/32/48 embedded | Browser tab favicon (M monogram) |
| `mise-m-mark.svg` | vector | Gold M — source of record |
| `mise-m-mark-mono-dark.svg` | vector | One-color dark M — source of record |
| `mise-m-16.png` … `mise-m-512.png` | 16–512 | M monogram, gold |
| `mise-m-mono-192.png` / `mise-m-mono-512.png` | 192/512 | M monogram, one-color dark (light backgrounds) |
| `mise-lockup-gold-on-dark.png` | 1240×360 | M lockup for dark backgrounds |
| `mise-lockup-dark-on-white.png` | 1240×360 | M lockup for light backgrounds (invoices, email, PDFs) |

Variants pair with the site's light/dark toggle: gold serves dark mode,
mono dark serves light mode — the same pairing rule as before.

## Retired — the four-diamond mark (2026-10-26)

Settled the morning of 2026-10-26 and superseded the same day by the
ruling above. Kept for history; do not ship as the current mark.

## Files (diamond kit, retired)

| File | Size | Use |
|------|------|-----|
| `favicon.ico` | 16/32/48 embedded | Browser tab favicon |
| `mise-mark-16.png` | 16×16 | Legacy favicon fallback |
| `mise-mark-32.png` | 32×32 | Retina favicon |
| `mise-mark-48.png` | 48×48 | Windows tile small |
| `mise-mark-180.png` | 180×180 | Apple touch icon (`apple-touch-icon.png`) |
| `mise-mark-192.png` | 192×192 | Android / PWA icon |
| `mise-mark-512.png` | 512×512 | PWA splash / maskable |
| `mise-mark-abyss-192.png` | 192×192 | Light-background variant |
| `mise-mark-abyss-512.png` | 512×512 | Light-background variant, large |
| `mise-diamond-mark.svg` | vector | Gold mark — source of record |
| `mise-diamond-mark-mono-dark.svg` | vector | One-color dark mark — source of record |
| `mise-lockup-gold-on-dark.png` | 1600×360 | Full lockup for dark backgrounds |
| `mise-lockup-dark-on-white.png` | 1600×360 | Full lockup for light backgrounds (invoices, email, PDFs) |

## Variants (diamond kit, retired)

- **Gold on dark** (default): the four-diamond mark in tonal golds. Serves dark mode.
- **Mono dark** (`mise-mark-abyss-*`, one-color #101010): for light backgrounds. Serves light mode.

## HTML

```html
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" href="/mise-mark-32.png" type="image/png">
<link rel="apple-touch-icon" href="/mise-mark-180.png">
```

## PWA Manifest

```json
{
  "icons": [
    { "src": "/mise-mark-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/mise-mark-512.png", "sizes": "512x512", "type": "image/png" }
  ]
}
```

## Source

M monogram: geometry approved by Joshua 2026-10-26 from a measured diff
overlay against his reference (overlap 0.533 on the source mask; the shipped
SVG re-measured 0.551 vs the same reference, 0.880 vs the source mask).
Shape: a serif M — inner diagonals stop at the crossings while the center
peak's legs bend steeper below them into short stubs; flared feet; a triangle
with a center dot and a wide V below the crossings. Single geometry source;
PNGs are rendered from it. The diamond geometry (traced the same day, one
large diamond tiled by four congruent diamonds) is the retired kit above.
The tunnel mark was retired by the diamond pass.

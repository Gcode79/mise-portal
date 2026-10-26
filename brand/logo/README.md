# Mise Logo Kit

## Files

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

## Variants

The official Mise logo is the gold four-diamond mark + MISEPORTAL spaced serif
wordmark (settled 2026-10-26). The two versions pair with the site's light/dark
toggle:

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

Traced 2026-10-26 from Joshua's approved design reference into
`mise-diamond-mark.svg` (one large diamond tiled by four congruent diamonds,
tonal golds; one-color variant `mise-diamond-mark-mono-dark.svg`). PNGs are
rendered from that geometry. This kit replaces the retired tunnel mark.

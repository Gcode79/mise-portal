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
| `mise-mark-1024.png` | 1024×1024 | High-res master (App Store, marketing) |
| `mise-mark-abyss-192.png` | 192×192 | Light-background variant |
| `mise-mark-abyss-512.png` | 512×512 | Light-background variant, large |

## Variants

- **Transparent** (default): For dark backgrounds. The tunnel mark with transparency.
- **Abyss**: For light backgrounds. Solid dark version.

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

Generated from `mise-tunnel-mark-transparent.png` (439×439) and `mise-tunnel-mark-abyss.png` (439×439) using Lanczos resampling.

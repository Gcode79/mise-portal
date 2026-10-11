-- 049: drawn signature image for contracts
-- Stores the PNG data URL from the signature pad canvas.
-- Nullable: typed-name signatures (pre-049) have no image.
-- Follows the grant contract: REVOKE ALL -> ENABLE RLS -> POLICYs -> minimal GRANTs.
-- Note: contracts table already has RLS; this only adds a column.

alter table public.contracts
  add column if not exists signature_image text;

comment on column public.contracts.signature_image is
  'PNG data URL from the drawn signature pad; null for typed-name signatures.';

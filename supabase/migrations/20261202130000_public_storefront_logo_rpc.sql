-- Expose only the public storefront logo path.
-- site_settings remains protected by its existing staff-only RLS policies.
-- The function returns one non-sensitive path into the already-public
-- brand-assets bucket; it does not expose settings rows or permit writes.

create or replace function public.get_public_storefront_logo()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select settings.media_path
  from public.site_settings as settings
  where settings.key = 'site_logo'
  limit 1;
$$;

revoke all on function public.get_public_storefront_logo() from public;
grant execute on function public.get_public_storefront_logo() to anon, authenticated;

comment on function public.get_public_storefront_logo() is
  'Returns only the configured public storefront logo path; does not expose site_settings rows.';

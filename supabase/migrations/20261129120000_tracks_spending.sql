-- "Keep track of what I paid": a per-person switch, on by default. The app hides and stops logging
-- price paid for a person who turns it off. The existing "rename yourself" policy already limits
-- updates to your own profile row; this only opens the one new column to them.
alter table public.profiles add column tracks_spending boolean not null default true;
grant update (tracks_spending) on public.profiles to authenticated;

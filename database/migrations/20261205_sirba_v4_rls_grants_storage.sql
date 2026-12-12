-- SIRBA V4: politiques RLS, privilèges explicites et Storage.
-- Brouillon local reconstruit à partir du catalogue V3. Non appliqué.
-- Pré-requis: schéma de tables + fonctions auxiliaires déjà créés.
-- Les UPDATE Storage ajoutent un WITH CHECK explicite (bucket et dossier inchangés).

begin;

-- Privilèges Data API explicites, alignés sur les droits réels V3 (y compris colonnes).
grant usage on schema public to anon, authenticated, service_role;

grant select on public.banners, public.episode_titles, public.episodes,
  public.legal_pages, public.plans, public.series, public.series_translations,
  public.settings to anon;
grant insert (episode_id, seconds, user_id) on public.watch_events to anon;

grant select on all tables in schema public to authenticated;

-- INSERT: colonnes exactement autorisées dans V3.
grant insert (id, image_path, caption, series_id, "position") on public.banners to authenticated;
grant insert (artist_name, country, social_link, user_id, whatsapp) on public.creator_applications to authenticated;
grant insert (episode_id, lang, title) on public.episode_titles to authenticated;
grant insert (duration_s, has_video, number, season, series_id, thumb_path) on public.episodes to authenticated;
grant insert (body, slug, title, updated_at, version) on public.legal_pages to authenticated;
grant insert (active, days, id, name, price_xof, promo_percent) on public.plans to authenticated;
grant insert (reason, series_id, user_id) on public.reports to authenticated;
grant insert (creator_id, creator_name, free_episodes, genre, lang, planned_episodes, seasons) on public.series to authenticated;
grant insert (lang, series_id, synopsis, title) on public.series_translations to authenticated;
grant insert (key, value) on public.settings to authenticated;
grant insert (slug, user_id, version) on public.terms_acceptances to authenticated;
grant insert (episode_id, seconds, user_id) on public.watch_events to authenticated;
grant insert (series_id, user_id) on public.watchlist to authenticated;

-- UPDATE: aucun droit supplémentaire sur les champs sensibles des profils.
grant update (id, image_path, caption, series_id, "position") on public.banners to authenticated;
grant update (episode_id, lang, title) on public.episode_titles to authenticated;
grant update (duration_s, has_video, number, season, thumb_path) on public.episodes to authenticated;
grant update (body, slug, title, updated_at, version) on public.legal_pages to authenticated;
grant update (active, days, id, name, price_xof, promo_percent) on public.plans to authenticated;
grant update (name, whatsapp, lang) on public.profiles to authenticated;
grant update (status) on public.reports to authenticated;
grant update (free_episodes, genre, lang, planned_episodes, poster_path, seasons, status) on public.series to authenticated;
grant update (lang, series_id, synopsis, title) on public.series_translations to authenticated;
grant update (key, value) on public.settings to authenticated;

-- DELETE: droits table-level observés dans V3.
grant delete on public.banners, public.episodes, public.episode_titles,
  public.legal_pages, public.plans, public.series, public.watchlist to authenticated;

grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;

-- Création des politiques applicatives. Migration à appliquer une seule fois.
create policy al_sel on public.audit_logs as permissive for select to authenticated using (is_admin());
create policy b_adm on public.banners as permissive for all to authenticated using (is_admin()) with check (is_admin());
create policy b_sel on public.banners as permissive for select to anon, authenticated using (true);
create policy ca_ins on public.creator_applications as permissive for insert to authenticated with check (user_id = auth.uid());
create policy ca_sel on public.creator_applications as permissive for select to authenticated using (user_id = auth.uid() or is_admin());
create policy ce_sel on public.creator_earnings as permissive for select to authenticated using (creator_id = auth.uid() or is_admin());
create policy cs_sel on public.creator_sessions as permissive for select to authenticated using (user_id = auth.uid() or is_admin());
create policy et_adm on public.episode_titles as permissive for all to authenticated using (is_admin()) with check (is_admin());
create policy et_sel_anon on public.episode_titles as permissive for select to anon using (
  exists (select 1 from public.episodes e join public.series s on s.id=e.series_id
          where e.id=episode_titles.episode_id and s.status='published'));
create policy et_sel_auth on public.episode_titles as permissive for select to authenticated using (
  exists (select 1 from public.episodes e join public.series s on s.id=e.series_id
          where e.id=episode_titles.episode_id and (s.status='published' or s.creator_id=auth.uid() or is_admin())));
create policy et_w on public.episode_titles as permissive for all to authenticated using (owns_episode(episode_id)) with check (owns_episode(episode_id));
create policy e_adm on public.episodes as permissive for all to authenticated using (is_admin()) with check (is_admin());
create policy e_sel_anon on public.episodes as permissive for select to anon using (
  exists (select 1 from public.series s where s.id=episodes.series_id and s.status='published'));
create policy e_sel_auth on public.episodes as permissive for select to authenticated using (
  exists (select 1 from public.series s where s.id=episodes.series_id
          and (s.status='published' or s.creator_id=auth.uid() or is_admin())));
create policy e_w on public.episodes as permissive for all to authenticated using (owns_series(series_id)) with check (owns_series(series_id));
create policy lp_adm on public.legal_pages as permissive for all to authenticated using (is_admin()) with check (is_admin());
create policy lp_sel on public.legal_pages as permissive for select to anon, authenticated using (true);
create policy lc_sel on public.link_clicks as permissive for select to authenticated using (is_admin());
create policy o_sel on public.orders as permissive for select to authenticated using (user_id=auth.uid() or is_admin());
create policy pay_sel on public.payments as permissive for select to authenticated using (is_admin());
create policy po_sel on public.payout_requests as permissive for select to authenticated using (creator_id=auth.uid() or is_admin());
create policy pl_adm on public.plans as permissive for all to authenticated using (is_admin()) with check (is_admin());
create policy pl_sel_anon on public.plans as permissive for select to anon using (active);
create policy pl_sel_auth on public.plans as permissive for select to authenticated using (active or is_admin());
create policy p_sel on public.profiles as permissive for select to authenticated using (id=auth.uid() or is_admin());
create policy p_upd on public.profiles as permissive for update to authenticated using (id=auth.uid()) with check (id=auth.uid());
create policy r_ins on public.reports as permissive for insert to authenticated with check (user_id=auth.uid());
create policy r_sel on public.reports as permissive for select to authenticated using (is_admin());
create policy r_upd on public.reports as permissive for update to authenticated using (is_admin()) with check (is_admin());
create policy rl_sel on public.revenue_ledger as permissive for select to authenticated using (is_admin());
create policy s_adm on public.series as permissive for update to authenticated using (is_admin()) with check (is_admin());
create policy s_adm_d on public.series as permissive for delete to authenticated using (is_admin());
create policy s_ins on public.series as permissive for insert to authenticated with check (creator_id=auth.uid() and is_creator());
create policy s_sel_anon on public.series as permissive for select to anon using (status='published');
create policy s_sel_auth on public.series as permissive for select to authenticated using (status='published' or creator_id=auth.uid() or is_admin());
create policy s_upd on public.series as permissive for update to authenticated using (creator_id=auth.uid()) with check (creator_id=auth.uid());
create policy st_adm on public.series_translations as permissive for all to authenticated using (is_admin()) with check (is_admin());
create policy st_sel_anon on public.series_translations as permissive for select to anon using (
  exists (select 1 from public.series s where s.id=series_translations.series_id and s.status='published'));
create policy st_sel_auth on public.series_translations as permissive for select to authenticated using (
  exists (select 1 from public.series s where s.id=series_translations.series_id
          and (s.status='published' or s.creator_id=auth.uid() or is_admin())));
create policy st_w on public.series_translations as permissive for all to authenticated using (owns_series(series_id)) with check (owns_series(series_id));
create policy set_adm on public.settings as permissive for all to authenticated using (is_admin()) with check (is_admin());
create policy set_sel on public.settings as permissive for select to anon, authenticated using (key='creator_share_percent');
create policy sub_sel on public.subscriptions as permissive for select to authenticated using (user_id=auth.uid() or is_admin());
create policy ta_ins on public.terms_acceptances as permissive for insert to authenticated with check (user_id=auth.uid());
create policy ta_sel on public.terms_acceptances as permissive for select to authenticated using (user_id=auth.uid() or is_admin());
create policy we_i on public.watch_events as permissive for insert to anon, authenticated with check (user_id is not distinct from auth.uid());
create policy we_s on public.watch_events as permissive for select to authenticated using (is_admin());
create policy wl_d on public.watchlist as permissive for delete to authenticated using (user_id=auth.uid());
create policy wl_i on public.watchlist as permissive for insert to authenticated with check (user_id=auth.uid());
create policy wl_s on public.watchlist as permissive for select to authenticated using (user_id=auth.uid());

-- Buckets: mêmes identifiants, visibilité et limites que V3.
insert into storage.buckets (id, name, public, file_size_limit)
values
  ('banners','banners',true,4194304),
  ('posters','posters',true,3145728),
  ('thumbs','thumbs',true,2097152),
  ('videos','videos',false,52428800)
on conflict (id) do update set
  name=excluded.name,
  public=excluded.public,
  file_size_limit=excluded.file_size_limit;

-- Storage policies: 14 règles. Les opérations UPDATE vérifient aussi la destination.
create policy bn_d on storage.objects as permissive for delete to authenticated using (bucket_id='banners' and is_admin());
create policy bn_w on storage.objects as permissive for insert to authenticated with check (bucket_id='banners' and is_admin());
create policy sp_d on storage.objects as permissive for delete to authenticated using (bucket_id='posters' and (owns_series((storage.foldername(name))[1]::uuid) or is_admin()));
create policy sp_u on storage.objects as permissive for update to authenticated using (bucket_id='posters' and (owns_series((storage.foldername(name))[1]::uuid) or is_admin())) with check (bucket_id='posters' and (owns_series((storage.foldername(name))[1]::uuid) or is_admin()));
create policy sp_w on storage.objects as permissive for insert to authenticated with check (bucket_id='posters' and (owns_series((storage.foldername(name))[1]::uuid) or is_admin()));
create policy th_adm on storage.objects as permissive for all to authenticated using (bucket_id in ('thumbs','videos') and is_admin()) with check (bucket_id in ('thumbs','videos') and is_admin());
create policy th_u on storage.objects as permissive for update to authenticated using (bucket_id='thumbs' and owns_episode((storage.foldername(name))[1]::uuid)) with check (bucket_id='thumbs' and owns_episode((storage.foldername(name))[1]::uuid));
create policy th_w on storage.objects as permissive for insert to authenticated with check (bucket_id='thumbs' and owns_episode((storage.foldername(name))[1]::uuid));
create policy v_adm_r on storage.objects as permissive for select to authenticated using (bucket_id='videos' and is_admin());
create policy v_d on storage.objects as permissive for delete to authenticated using (bucket_id='videos' and owns_episode((storage.foldername(name))[1]::uuid));
create policy v_r_owner on storage.objects as permissive for select to authenticated using (bucket_id='videos' and owns_episode((storage.foldername(name))[1]::uuid));
create policy v_r_watch on storage.objects as permissive for select to anon, authenticated using (bucket_id='videos' and can_watch((storage.foldername(name))[1]::uuid));
create policy v_u on storage.objects as permissive for update to authenticated using (bucket_id='videos' and owns_episode((storage.foldername(name))[1]::uuid)) with check (bucket_id='videos' and owns_episode((storage.foldername(name))[1]::uuid));
create policy v_w on storage.objects as permissive for insert to authenticated with check (bucket_id='videos' and owns_episode((storage.foldername(name))[1]::uuid));

commit;

-- Hourly courier tracking: GET /api/cron/courier-tracking reads the status of the open parcels (Express 24, Elite Post)
-- so orders show it without staff refreshing. Uses the same Vault secrets as workflow-worker-schedule.sql
-- (agjenti_app_url, agjenti_cron_secret); never put their values here. Vercel Hobby runs it only daily (vercel.json).
create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
 if not exists(select 1 from vault.decrypted_secrets where name='agjenti_app_url' and decrypted_secret ~ '^https://[^/[:space:]]+/?$') then
  raise exception 'Configure agjenti_app_url in Vault with the production HTTPS origin';
 end if;
 if not exists(select 1 from vault.decrypted_secrets where name='agjenti_cron_secret' and length(decrypted_secret)>0) then
  raise exception 'Configure agjenti_cron_secret in Vault';
 end if;
 perform cron.schedule('agjenti-courier-tracking','17 * * * *', $job$
  select net.http_get(
   url := rtrim((select decrypted_secret from vault.decrypted_secrets where name='agjenti_app_url'),'/') || '/api/cron/courier-tracking',
   headers := jsonb_build_object('Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='agjenti_cron_secret')),
   timeout_milliseconds := 180000
  );
 $job$);
end $$;

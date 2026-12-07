-- Hourly automatic attention reading (Phase 2B): GET /api/cron/attention-reasoning reads, for businesses where a platform
-- admin switched it on, up to 3 flagged items a run (5 a day) so the owner finds the reading ready. Nothing is sent.
-- Uses the same Vault secrets as workflow-worker-schedule.sql (agjenti_app_url, agjenti_cron_secret); never put their values
-- here. Production schedules nothing from vercel.json (Coolify's Scheduled Tasks do not read it): this pg_cron job is
-- the hourly trigger, so do not also add it to Coolify. If both ever run, they are safe together: each situation is
-- claimed once, and claim_attention_reading holds the day's limit per business under an advisory lock.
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
 perform cron.schedule('agjenti-attention-reasoning','40 * * * *', $job$
  select net.http_get(
   url := rtrim((select decrypted_secret from vault.decrypted_secrets where name='agjenti_app_url'),'/') || '/api/cron/attention-reasoning',
   headers := jsonb_build_object('Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='agjenti_cron_secret')),
   timeout_milliseconds := 60000
  );
 $job$);
end $$;

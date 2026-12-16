# Future task: local E2E Supabase stack on Docker Desktop 29

Status: **deferred** by the owner on 2026-12-16; not scheduled. Progressive streaming does not wait for it: the
full-application check of M1 runs as an admin-only production gate (`progressive-streaming-phase1-checkpoint.md` §4).
Evidence: `progressive-streaming-m1-implementation.md` §2.

## Problem

Since Docker Desktop **29.7.2**, `yarn e2e:up` / `node e2e/local.mjs up` cannot start a local Supabase stack, and the
existing stacks (`agjenti-e2e-local`, `…-messages-20261024`) cannot be reached from the host. As a result, no local
suite that needs the stack runs on this machine: the Playwright `e2e:test` configurations, `e2e:isolation` and
`e2e:transport`. The existing stacks are also 182–196 migrations behind.

## Verified causes (2026-12-16, minimal reproductions with `redis:latest`)

1. A container on an `--internal` network gets no published host port, even with `-p 127.0.0.1:P:C`. The binding is
   requested, `NetworkSettings.Ports` is empty, and there is no host listener. It is not a port conflict, readiness, a
   firewall or Supabase: the same container on a bridge is reachable. `supabase start` then fails on its own health
   check (`127.0.0.1:55322` refused).
2. On an ordinary bridge, Docker Desktop 29 **ignores** `com.docker.network.bridge.host_binding_ipv4=127.0.0.1` for
   ports published without an address. They go to `0.0.0.0` and `::`, and are reachable from the LAN.
3. Supabase CLI 2.121.0 always publishes service ports as `hostPort:containerPort` (its `UKr` formatter), and has no
   setting for an address.
4. `com.docker.network.bridge.enable_ip_masquerade=false` does not stop container egress on Docker Desktop.

Reproduce (only throwaway resources, labelled; remove afterwards):

```bash
docker network create --internal --opt com.docker.network.bridge.host_binding_ipv4=127.0.0.1 --label probe=1 probe-int
docker run -d --rm --name probe-int --label probe=1 --network probe-int -p 127.0.0.1:56390:6379 redis:latest
docker inspect -f '{{json .NetworkSettings.Ports}}' probe-int
```

The output is `{"6379/tcp":[]}`, which is cause 1. Run the same on a bridge with `-p 56393:6379` (no address), and the
output shows `0.0.0.0` and `::`, which is cause 2. Then remove the container and the network.

## Constraints any fix must keep

- Every published port binds only to 127.0.0.1. `verifyContainers()` already fails closed on any other address. Keep it:
  it stopped the 2026-12-16 attempt, after about 40 s of all-interface exposure of an empty database.
- The app's own outbound block (`e2e/network-guard.cjs`), `safeEnv()` (no `.env.local`, no cloud or provider keys) and
  `localKeys()` (accepts only `http://127.0.0.1:55321`) stay as they are.
- No production Supabase URL, service key or real model key is reachable. No host-level networking, firewall or Docker
  daemon change (the daemon default bind address affects every project on the machine).
- Never reset, change or remove the existing stacks. Each run creates and removes only its own labelled resources.
- If the containers gain egress, document it. Audited 2026-12-16: migrations create neither `pg_net` nor `pg_cron` and
  make no HTTP calls. The production schedules are in `supabase/operations/` and need production Vault secrets. Local
  mail goes to the local catcher, and no external auth provider is configured. A fix should also add a database check
  that no HTTP or schedule extension and no `agjenti*` Vault secret exists.

## Candidate fixes (not chosen)

- **A. A `docker` wrapper scoped to the e2e process.** `e2e/local.mjs` puts it first on `PATH` for its own `supabase`
  calls only, and it rewrites `-p H:C` to `-p 127.0.0.1:H:C`. Combined with an ordinary bridge, every port is loopback
  only; the containers gain egress. It has to be rechecked on every CLI upgrade.
- **B. A Supabase CLI version that publishes on an address**, if one exists. Not verified.
- **C. Docker Desktop's daemon bind address.** Excluded, because it is a host-level change.

Acceptance: `yarn e2e:up` on a fresh `E2E_INSTANCE` applies all migrations. `verifyContainers()` passes with loopback-only
ports. The existing Playwright and isolation suites run, and their baseline failures are listed separately from
regressions.

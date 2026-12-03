import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { readElitePostNotice, verifyElitePostSignature } from "./webhook";

// Elite Post's status notices: signed with the account's secret, fresh, and read only from their structured fields.
const secret = "s3cret", now = Date.parse("2026-12-04T10:00:00Z");
const sign = (value: string) => createHmac("sha256", secret).update(value).digest("hex");

describe("an Elite Post notice's signature", () => {
  const body = JSON.stringify({ tracking_code: "EP1" });
  const timestamp = String(Math.floor(now / 1000));
  it("accepts timestamp.body or the body alone, with or without sha256=", () => {
    expect(verifyElitePostSignature(secret, timestamp, sign(`${timestamp}.${body}`), body, now)).toBe(true);
    expect(verifyElitePostSignature(secret, timestamp, `sha256=${sign(body)}`, body, now)).toBe(true);
  });
  it("refuses another secret, a changed body, a stale time or missing headers", () => {
    expect(verifyElitePostSignature("other", timestamp, sign(body), body, now)).toBe(false);
    expect(verifyElitePostSignature(secret, timestamp, sign(body), `${body} `, now)).toBe(false);
    expect(verifyElitePostSignature(secret, String(Math.floor(now / 1000) - 600), sign(body), body, now)).toBe(false);
    expect(verifyElitePostSignature(secret, "", sign(body), body, now)).toBe(false);
  });
});

describe("an Elite Post notice", () => {
  it("reads the tracking code, the status id and the courier's own label", () => {
    expect(readElitePostNotice({ response: { tracking_code: " EP1 ", status: { id: 5, label: "Në shpërndarje", status_reason: "Klienti s'u gjet" }, updated_at: "2026-12-04T09:00:00Z", event_type: "package_status_update" } }, new Date(now)))
      .toEqual({ trackingCode: "EP1", entry: { statusId: 5, label: "Në shpërndarje", notes: "Klienti s'u gjet", occurredAt: "2026-12-04T09:00:00.000Z" } });
    expect(readElitePostNotice({ tracking_code: "EP2", status: "Dorëzuar", status_id: 7 }, new Date(now))?.entry).toMatchObject({ statusId: 7, label: "Dorëzuar", occurredAt: new Date(now).toISOString() });
  });
  it("ignores other events and notices without a parcel or a status; a future time becomes the arrival time", () => {
    expect(readElitePostNotice({ event_type: "invoice_created", tracking_code: "EP1", status_id: 1 })).toBeNull();
    expect(readElitePostNotice({ status_id: 1 })).toBeNull();
    expect(readElitePostNotice({ tracking_code: "EP1" })).toBeNull();
    expect(readElitePostNotice({ tracking_code: "EP1", status_id: 1, updated_at: "2027-01-01T00:00:00Z" }, new Date(now))?.entry.occurredAt).toBe(new Date(now).toISOString());
  });
});

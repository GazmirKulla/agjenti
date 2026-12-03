import { businessCapabilities } from "@/lib/registry/business-capabilities";

type Capabilities = typeof businessCapabilities;
type Permitted = { [K in keyof Capabilities]: Capabilities[K] extends { permission: unknown } ? K : never }[keyof Capabilities];
/** Executable actions extend the existing capability registry; policy lives in the database. Declared in the registry. */
export const actionCatalog = Object.fromEntries(Object.entries(businessCapabilities)
  .flatMap(([key, capability]) => "permission" in capability ? [[key, capability.permission]] : [])) as
  { [K in Permitted]: Capabilities[K] extends { permission: infer P } ? P : never };
export type ActionKey = keyof typeof actionCatalog;
export const isActionKey = (key: string): key is ActionKey =>
  Object.hasOwn(actionCatalog, key);
export type ActionBinding = {
  actionKey: "business.provision";
  actionVersion: 1;
  inputs: Record<string, string>;
};
const field = /^[a-zA-Z][a-zA-Z0-9_]{0,59}$/;
export function validActionBinding(value: unknown): value is ActionBinding {
  if (!value || typeof value !== "object") return false;
  const v = value as ActionBinding;
  if(Object.keys(v).some(k=>!["actionKey","actionVersion","inputs"].includes(k))) return false;
  return (
    v.actionKey === "business.provision" &&
    v.actionVersion === 1 &&
    !!v.inputs &&
    typeof v.inputs === "object" &&
    !Array.isArray(v.inputs) &&
    Object.entries(v.inputs).every(
      ([k, x]) =>
        ["name", "email", "description"].includes(k) &&
        typeof x === "string" &&
        field.test(x) &&
        !["constructor", "prototype", "__proto__"].includes(x),
    )
  );
}
export function parseProvisionInput(input: Record<string, unknown>) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const email =
    typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const description =
    typeof input.description === "string" ? input.description.trim() : "";
  if (name.length < 2 || name.length > 120)
    throw new Error("Emri duhet të ketë 2–120 karaktere.");
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new Error("Vendos emailin e klientit që do të marrë biznesin.");
  if (description.length > 2000)
    throw new Error("Përshkrimi duhet të ketë deri në 2000 karaktere.");
  return { name, email, description };
}

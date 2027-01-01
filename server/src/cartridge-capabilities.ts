// P4 pilot proof (capability roadmap): per-cartridge capability
// declarations, UNWIRED (the sidecar does not read this yet).
// A cartridge folder gains a sibling `capabilities.json` beside
// the store's own manifest.json — the store's manifest shape is
// untouched (folders remain truth, normalizeManifest unchanged);
// capabilities.json declares what the UI Manager's bridge may
// let this piece do: app-action allowlist, ledger guide ids it
// runs under, and its arrangement placement. Validation is
// against the live registries (Actions names, GUIDE_DEFAULTS
// ids); authorization is deny-by-default, and destructive-class
// actions can never be granted in v0 — neither by validation nor
// at authorize time if a hand-edited file slips past.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { Actions } from "./actions";
import { GUIDE_DEFAULTS } from "./actions/map";
import { ARRANGEMENT_SURFACES } from "./arrangement";
import {
  classifyAction,
  REVIEWED_CAPABILITY_CLASSES,
} from "../../scripts/capability-manifest";

export const CARTRIDGE_CAPABILITIES_FILE = "capabilities.json";

export const cartridgeCapabilitiesSchema = z.object({
  permissions: z.array(z.string().trim().min(1).max(64)).max(64).default([]),
  guides: z.array(z.string().trim().min(1).max(64)).max(32).default([]),
  placement: z
    .object({
      surface: z.enum(ARRANGEMENT_SURFACES),
      slot: z.string().trim().min(1).max(64).optional(),
    })
    .optional(),
});
export type CartridgeCapabilities = z.infer<
  typeof cartridgeCapabilitiesSchema
>;

export const EMPTY_CARTRIDGE_CAPABILITIES: CartridgeCapabilities = {
  permissions: [],
  guides: [],
};

function classOf(name: string) {
  return REVIEWED_CAPABILITY_CLASSES[name] ?? classifyAction(name);
}

export function validateCartridgeCapabilities(input: unknown): {
  ok: boolean;
  capabilities: CartridgeCapabilities;
  issues: string[];
} {
  const parsed = cartridgeCapabilitiesSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      capabilities: EMPTY_CARTRIDGE_CAPABILITIES,
      issues: parsed.error.issues.map(
        (i) => `${i.path.join(".")}: ${i.message}`,
      ),
    };
  }
  const caps = parsed.data;
  const issues: string[] = [];
  const seenPerms = new Set<string>();
  for (const name of caps.permissions) {
    if (seenPerms.has(name)) issues.push(`Duplicate permission "${name}".`);
    seenPerms.add(name);
    if (!(name in Actions)) {
      issues.push(`Unknown action "${name}" (not in the capability registry).`);
    } else if (classOf(name) === "destructive") {
      issues.push(
        `Destructive action "${name}" cannot be granted to a cartridge (v0).`,
      );
    }
  }
  const seenGuides = new Set<string>();
  for (const id of caps.guides) {
    if (seenGuides.has(id)) issues.push(`Duplicate guide "${id}".`);
    seenGuides.add(id);
    if (!(id in GUIDE_DEFAULTS)) {
      issues.push(`Unknown guide "${id}" (not in the instruction ledger).`);
    }
  }
  return { ok: issues.length === 0, capabilities: caps, issues };
}

export function authorizeCartridgeAction(
  caps: CartridgeCapabilities,
  actionName: string,
): { allowed: boolean; reason: string } {
  if (!(actionName in Actions)) {
    return { allowed: false, reason: `unknown action "${actionName}"` };
  }
  if (classOf(actionName) === "destructive") {
    return {
      allowed: false,
      reason: `destructive action "${actionName}" is never granted to cartridges (v0)`,
    };
  }
  if (!caps.permissions.includes(actionName)) {
    return {
      allowed: false,
      reason: `action "${actionName}" is not in this cartridge's allowlist`,
    };
  }
  return { allowed: true, reason: "allowlisted" };
}

/** Read a cartridge folder's capabilities.json. Missing file =
 *  the empty default (self-contained piece, no app actions);
 *  malformed = empty default plus a reported issue — never a
 *  throw at mount time, the piece still renders self-contained. */
export async function readCartridgeCapabilities(
  folderDir: string,
): Promise<{
  capabilities: CartridgeCapabilities;
  issues: string[];
}> {
  let raw: string;
  try {
    raw = await readFile(join(folderDir, CARTRIDGE_CAPABILITIES_FILE), "utf8");
  } catch {
    return { capabilities: EMPTY_CARTRIDGE_CAPABILITIES, issues: [] };
  }
  try {
    return validateCartridgeCapabilities(JSON.parse(raw));
  } catch {
    return {
      capabilities: EMPTY_CARTRIDGE_CAPABILITIES,
      issues: [`${CARTRIDGE_CAPABILITIES_FILE} is not valid JSON.`],
    };
  }
}

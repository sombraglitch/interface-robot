// Build-time generator: each action's request fields as form-input
// attributes, read from the same Zod request schemas the server
// enforces — so the page and the server can't disagree about a
// field's limits.
//
// Replaces the Space SDK's `actionFields` macro (which read
// `server/src/actions.ts` at bundle time). Run by `bun run
// build:client` before the client bundle; the output
// (`client/src/generated-field-props.ts`) is committed so `bun run
// typecheck` works without a build, and regenerated on every build
// so it never drifts from the schemas.
//
// Usage: `bun ./scripts/generate-field-props.ts`

import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Actions } from "../server/src/actions";

type FieldProps = {
  name: string;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  min?: number;
  max?: number;
  step?: number | "any";
  type?: "email" | "url" | "number";
};

type Described = FieldProps | { [field: string]: Described };

const WRAPPERS = new Set([
  "optional",
  "nullable",
  "default",
  "prefault",
  "readonly",
  "catch",
]);
const INTEGER_FORMATS = new Set([
  "safeint",
  "int32",
  "uint32",
  "int64",
  "uint64",
]);

type ZodNode = {
  _zod?: {
    def?: {
      type?: string;
      shape?: Record<string, ZodNode>;
      element?: ZodNode;
      innerType?: ZodNode;
    };
    bag?: Record<string, unknown>;
  };
};

function describeRequest(schema: unknown): Record<string, Described> {
  const node = schema as ZodNode;
  if (node?._zod?.def?.type !== "object") return {};
  return describe(node, "", new Set()) as Record<string, Described>;
}

// `active` holds the object schemas on the current path, so a
// self-referencing schema stops at its first repeat. A field inside
// an optional section (`.optional()`, `.nullable()`, `.default()`) or
// a list item is never `required`: the server accepts the section
// left empty.
function describe(
  start: ZodNode,
  name: string,
  active: Set<ZodNode>,
  parentOptional = false,
): Described {
  let node = start;
  let optional = parentOptional;
  while (
    node._zod?.def &&
    WRAPPERS.has(node._zod.def.type ?? "") &&
    node._zod.def.innerType !== undefined
  ) {
    if (
      node._zod.def.type !== "readonly" &&
      node._zod.def.type !== "catch"
    ) {
      optional = true;
    }
    node = node._zod.def.innerType;
  }
  const def = node._zod?.def;
  if (def?.type === "object" && def.shape !== undefined) {
    if (active.has(node)) return {};
    active.add(node);
    const fields: Record<string, Described> = {};
    for (const [field, child] of Object.entries(def.shape)) {
      fields[field] = describe(child, field, active, optional);
    }
    active.delete(node);
    return fields;
  }
  if (def?.type === "array" && def.element !== undefined) {
    return describe(def.element, name, active, true);
  }
  return scalar(node, name, optional);
}

function scalar(
  node: ZodNode,
  name: string,
  optional: boolean,
): FieldProps {
  const props: FieldProps = { name };
  const bag = node._zod?.bag ?? {};
  if (node._zod?.def?.type === "string") {
    if (typeof bag.minimum === "number" && bag.minimum > 0) {
      props.minLength = bag.minimum;
      if (!optional) props.required = true;
    }
    if (typeof bag.maximum === "number") props.maxLength = bag.maximum;
    if (bag.format === "email" || bag.format === "url") {
      props.type = bag.format;
      if (!optional) props.required = true;
    }
    return props;
  }
  if (node._zod?.def?.type === "number") {
    // An exclusive bound on an integer becomes the next allowed whole
    // number; on a decimal it stays the bound itself (HTML has no
    // exclusive bound), and the server still rejects the bound.
    const integer =
      typeof bag.format === "string" && INTEGER_FORMATS.has(bag.format);
    const step = integer ? 1 : 0;
    props.type = "number";
    props.step = integer ? 1 : "any";
    if (!optional) props.required = true;
    const min = tightest(
      Math.max,
      bag.minimum,
      bag.exclusiveMinimum,
      step,
    );
    const max = tightest(
      Math.min,
      bag.maximum,
      bag.exclusiveMaximum,
      -step,
    );
    if (min !== undefined) props.min = min;
    if (max !== undefined) props.max = max;
  }
  return props;
}

// `.int()` adds the safe-integer range as its own bound; it is not a
// limit a person could reach by typing, so it never becomes an
// attribute.
function tightest(
  pick: (a: number, b: number) => number,
  inclusive: unknown,
  exclusive: unknown,
  integerStep: number,
): number | undefined {
  const bounds = [
    inclusive,
    exclusive === undefined
      ? undefined
      : (exclusive as number) + integerStep,
  ].filter(
    (bound): bound is number =>
      typeof bound === "number" &&
      Number.isFinite(bound) &&
      Math.abs(bound) < Number.MAX_SAFE_INTEGER,
  );
  return bounds.length === 0 ? undefined : bounds.reduce(pick);
}

export async function generateFieldProps(): Promise<void> {
  const fields: Record<string, Record<string, Described>> = {};
  for (const [action, definition] of Object.entries(Actions)) {
    fields[action] = describeRequest(
      (definition as { request: unknown }).request,
    );
  }

  const outPath = fileURLToPath(
    new URL("../client/src/generated-field-props.ts", import.meta.url),
  );
  const header = `// GENERATED — do not edit by hand. Run \`bun run build:client\`
// (or \`bun ./scripts/generate-field-props.ts\`) to regenerate.
// Input attributes for each action's request fields, read from the
// same Zod schemas the server enforces.
`;
  await writeFile(
    outPath,
    `${header}\nexport const FIELDS = ${JSON.stringify(fields, null, 2)};\n`,
  );
  console.log(`Wrote ${outPath} (${Object.keys(fields).length} actions).`);
}

if (import.meta.main) {
  await generateFieldProps();
}

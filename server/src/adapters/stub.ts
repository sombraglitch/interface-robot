// Deterministic stub for `inference.complete`: fills any Zod response
// schema with schema-valid values, so the app's AI actions can be
// smoke-tested end-to-end without an LLM key. Every string it returns
// is marked "[stub]" — it is a shape test, never a live agent reply.
// Enabled only when `IR_STUB_AGENT=1` is set explicitly.

import { z } from "zod";
import {
  InferenceSchemaError,
  type InferenceClient,
} from "../sdk-shim";

const STUB_TEXT =
  "[stub] Standalone stub reply — set LLM_API_KEY for live agent behavior.";
const STUB_LABEL = "[stub] item";

type Def = {
  type?: string;
  shape?: Record<string, z.ZodType>;
  element?: z.ZodType;
  innerType?: z.ZodType;
  options?: z.ZodType[];
  values?: unknown;
  in?: z.ZodType;
  out?: z.ZodType;
  getter?: () => z.ZodType;
  value?: unknown;
  // deno-lint-ignore no-explicit-any
  [key: string]: any;
};

function defOf(schema: z.ZodType): Def {
  // deno-lint-ignore no-explicit-any
  return (schema as any)._zod?.def ?? {};
}

function bagOf(schema: z.ZodType): Record<string, unknown> {
  // deno-lint-ignore no-explicit-any
  return (schema as any)._zod?.bag ?? {};
}

/** Fill a Zod schema with a deterministic, schema-valid value. */
export function fillSchema(schema: z.ZodType, depth = 0): unknown {
  // Response schemas nest deeply (avatar machine states sit ~10
  // levels down); the limit only guards against truly recursive
  // schemas, so it is generous.
  if (depth > 16) return undefined;
  const def = defOf(schema);
  const bag = bagOf(schema);
  const num = (key: string): number | undefined =>
    typeof bag[key] === "number" ? (bag[key] as number) : undefined;

  switch (def.type) {
    case "object": {
      const out: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(def.shape ?? {})) {
        const value = fillSchema(child, depth + 1);
        if (value !== undefined) out[key] = value;
      }
      return out;
    }
    case "array": {
      const min = num("minimum") ?? 0;
      const count = Math.min(Math.max(min, 0), 3);
      const items: unknown[] = [];
      for (let i = 0; i < count; i++) {
        const value = fillSchema(def.element as z.ZodType, depth + 1);
        if (value !== undefined) items.push(value);
      }
      return items;
    }
    case "string": {
      const max = num("maximum");
      const min = num("minimum") ?? 0;
      const text = max !== undefined && max <= 60 ? STUB_LABEL : STUB_TEXT;
      let out = text.slice(0, max ?? text.length);
      while (out.length < min) out += ".";
      return out;
    }
    case "number":
    case "int": {
      // Bounds from every check at once: `.int()` contributes the
      // safe-integer range as bounds, which is not a limit a person
      // could reach — ignore any bound at or beyond it (same rule
      // as the field-props generator's `tightest`).
      const integer =
        typeof bag.format === "string" &&
        ["safeint", "int32", "uint32", "int64", "uint64"].includes(
          bag.format as string,
        );
      const step = integer ? 1 : 0.5;
      const inRange = (v: unknown): v is number =>
        typeof v === "number" &&
        Number.isFinite(v) &&
        Math.abs(v) < Number.MAX_SAFE_INTEGER;
      let low = -Infinity;
      if (inRange(bag.minimum)) low = Math.max(low, bag.minimum);
      if (inRange(bag.exclusiveMinimum))
        low = Math.max(low, (bag.exclusiveMinimum as number) + step);
      let high = Infinity;
      if (inRange(bag.maximum)) high = Math.min(high, bag.maximum);
      if (inRange(bag.exclusiveMaximum))
        high = Math.min(high, (bag.exclusiveMaximum as number) - step);
      let value = Number.isFinite(low) ? low : 0;
      if (value > high) value = high;
      if (!Number.isFinite(value)) value = 0;
      return value;
    }
    case "boolean":
      return false;
    case "enum": {
      // Zod v4 stores enum members as `def.entries` ({name: value}).
      const entries = def.entries;
      const list =
        entries && typeof entries === "object"
          ? Object.values(entries as Record<string, unknown>)
          : Array.isArray(def.values)
            ? def.values
            : def.values instanceof Set
              ? [...def.values]
              : [];
      return list[0] ?? "";
    }
    case "literal": {
      const values = def.values;
      if (Array.isArray(values)) return values[0] ?? null;
      return def.value ?? null;
    }
    case "union":
    case "discriminated_union": {
      const first = (def.options ?? [])[0];
      return first ? fillSchema(first, depth + 1) : null;
    }
    case "tuple": {
      const items = (def as { items?: z.ZodType[] }).items ?? [];
      return items.map((item) => fillSchema(item, depth + 1));
    }
    case "record":
      return {};
    case "optional":
    case "nullable":
    case "default":
    case "prefault":
    case "catch":
    case "readonly":
      return def.innerType
        ? fillSchema(def.innerType, depth + 1)
        : undefined;
    case "pipe": {
      // A transform's output type is often `unknown` (fillSchema -> null,
      // which then fails the pipe's input check, e.g. an array pipeline
      // for chain steps). Fill from the input side when it is concrete —
      // the stub must produce a value that parses *through* the pipe.
      const fromIn = def.in ? fillSchema(def.in, depth + 1) : undefined;
      if (fromIn !== undefined && fromIn !== null) return fromIn;
      return def.out ? fillSchema(def.out, depth + 1) : undefined;
    }
    case "lazy":
      return def.getter ? fillSchema(def.getter(), depth + 1) : undefined;
    case "date":
      return new Date();
    case "null":
      return null;
    case "unknown":
    case "any":
      return null;
    default:
      return null;
  }
}

export function createStubInferenceClient(): InferenceClient {
  return {
    async complete(prompt, options) {
      void prompt;
      const filled = fillSchema(options.schema);
      const parsed = options.schema.safeParse(filled);
      if (!parsed.success) {
        throw new InferenceSchemaError(parsed.error.issues);
      }
      return parsed.data;
    },
  };
}

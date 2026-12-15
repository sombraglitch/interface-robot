import { expect, test } from "bun:test";
import { capabilityPermissions } from "./capabilities";

test("configured deny rules remain after the robot's approval rules", () => {
  const permissions = capabilityPermissions([
    { action: "shell", resource: "git push *", effect: "deny" },
    { action: "shell", resource: "bun test *", effect: "allow" },
  ]);
  expect(permissions.at(-1)).toEqual({ action: "shell", resource: "git push *", effect: "deny" });
  expect(permissions).not.toContainEqual({ action: "shell", resource: "bun test *", effect: "allow" });
});

test("gates on (default): ask rules ask, unchanged", () => {
  const permissions = capabilityPermissions([]);
  expect(permissions).toContainEqual({ action: "edit", resource: "*", effect: "ask" });
  expect(permissions).toContainEqual({ action: "shell", resource: "*", effect: "ask" });
  expect(permissions).toContainEqual({ action: "playwright_*", resource: "*", effect: "ask" });
});

test("gates off: ask rules auto-allow, deny still denies, .env still asks", () => {
  const permissions = capabilityPermissions(
    [{ action: "shell", resource: "git push *", effect: "deny" }],
    false,
  );
  expect(permissions).toContainEqual({ action: "edit", resource: "*", effect: "allow" });
  expect(permissions).toContainEqual({ action: "shell", resource: "*", effect: "allow" });
  expect(permissions).toContainEqual({ action: "webfetch", resource: "*", effect: "allow" });
  expect(permissions).toContainEqual({ action: "playwright_*", resource: "*", effect: "allow" });
  // Secrets stay gated even with the gates off.
  expect(permissions).toContainEqual({ action: "read", resource: "*.env", effect: "ask" });
  expect(permissions).toContainEqual({ action: "read", resource: "*.env.*", effect: "ask" });
  expect(permissions).toContainEqual({ action: "read", resource: "*.env.example", effect: "allow" });
  // Deny-by-default and configured denies never relax.
  expect(permissions).toContainEqual({ action: "*", resource: "*", effect: "deny" });
  expect(permissions.at(-1)).toEqual({ action: "shell", resource: "git push *", effect: "deny" });
});

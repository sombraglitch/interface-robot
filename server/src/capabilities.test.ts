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

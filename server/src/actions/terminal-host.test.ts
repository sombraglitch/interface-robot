import { describe, expect, test } from "bun:test";
import {
  agentSpawnAllowed,
  resolveCommand,
  Scrollback,
  sessionEnv,
} from "./terminal-host";

describe("terminal host", () => {
  test("sessionEnv strips key-shaped variables", () => {
    const env = sessionEnv({
      PATH: "/usr/bin",
      LLM_API_KEY: "x",
      TTS_API_KEY: "x",
      SEARCH_API_KEY: "x",
      MY_TOKEN: "x",
      HOME: "/home/marco",
    });
    expect(env.PATH).toBe("/usr/bin");
    expect(env.HOME).toBe("/home/marco");
    expect(env.LLM_API_KEY).toBeUndefined();
    expect(env.TTS_API_KEY).toBeUndefined();
    expect(env.SEARCH_API_KEY).toBeUndefined();
    expect(env.MY_TOKEN).toBeUndefined();
    expect(env.TERM).toBe("xterm-256color");
  });

  test("resolveCommand maps powershell per platform", () => {
    expect(resolveCommand("powershell", "win32", {})).toEqual([
      "powershell.exe",
      "-NoLogo",
    ]);
    expect(resolveCommand("opencode", "win32", {})).toEqual([
      "powershell.exe",
      "-NoLogo",
      "-Command",
      "opencode",
    ]);
    expect(resolveCommand("powershell", "linux", { SHELL: "/bin/bash" })).toEqual([
      "/bin/bash",
      "-i",
    ]);
  });

  test("scrollback ring keeps only the tail", () => {
    const sb = new Scrollback(10);
    sb.append(new TextEncoder().encode("12345678"));
    sb.append(new TextEncoder().encode("abcdefgh"));
    const text = sb
      .bytes()
      .map((c) => new TextDecoder().decode(c))
      .join("");
    expect(sb.length).toBeLessThanOrEqual(10);
    expect(text.endsWith("abcdefgh")).toBe(true);
  });

  test("agent spawn gated only while gates on", () => {
    expect(agentSpawnAllowed("user", true)).toBe(true);
    expect(agentSpawnAllowed("agent", true)).toBe(false);
    expect(agentSpawnAllowed("agent", false)).toBe(true);
  });
});

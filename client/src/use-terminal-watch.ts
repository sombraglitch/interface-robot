// Background completion watcher for delegated terminal work.
//
// The division of labor: Interface Robot (this app) owns the
// interaction; the OpenCode tab is an external coding agent it
// delegates to by typing into its session. The exec loop already
// waits for quiet within a single ask (see executeTerminalAction
// server-side), but a delegated task can outlive that ask — this
// watcher is the other half: when a pass delegates (a write into
// a tab), the task is registered here, cheap screen polls
// (terminalRead — no inference) watch for the screen to change
// and then go quiet, and only then does the app report back
// through the avatar unprompted.
//
// Dedupe rule: the first poll after registration sets the
// baseline hash. A report fires only when the screen has
// CHANGED from baseline and then stayed stable for several
// polls — so work the robot already reported within its ask
// (the exec readback) never reports twice, and an already-
// finished tab stays silent. Tasks persist in localStorage so
// a reload resumes watching; they expire after 45 minutes.
//
// Modular by design: polling goes through the same
// terminalRead action any host/agent transport implements, so
// another coding agent behind the terminal seam inherits the
// watcher without changes here.

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";

export interface TerminalTask {
  id: string;
  sessionId: string;
  title: string;
  taskText: string;
  createdAt: number;
}

const STORAGE_KEY = "interface-robot.terminal-tasks.v1";
const MAX_TASKS = 8;
const TASK_TTL_MS = 45 * 60 * 1000;
const POLL_MS = 4000;
const QUIET_POLLS = 3;

function hashText(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) {
    h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  }
  return h.toString(36);
}

function loadTasks(): TerminalTask[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as TerminalTask[];
    const now = Date.now();
    return parsed.filter(
      (task) =>
        task &&
        typeof task.sessionId === "string" &&
        now - (task.createdAt ?? 0) < TASK_TTL_MS,
    );
  } catch {
    return [];
  }
}

function saveTasks(tasks: TerminalTask[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
  } catch {}
}

export function useTerminalWatch(deps: {
  enabled: boolean;
  onComplete: (task: TerminalTask, screenText: string) => void;
}) {
  const [tasks, setTasks] = useState<TerminalTask[]>(loadTasks);
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const onCompleteRef = useRef(deps.onComplete);
  onCompleteRef.current = deps.onComplete;
  const runtimeRef = useRef(
    new Map<string, { baseline: string | null; last: string | null; stable: number }>(),
  );
  const tickingRef = useRef(false);

  const registerTask = useCallback(
    (sessionId: string, title: string, taskText: string) => {
      const now = Date.now();
      setTasks((prev) => {
        const next: TerminalTask[] = [
          {
            id: `task-${now.toString(36)}`,
            sessionId,
            title: title || "terminal",
            taskText: taskText.slice(0, 300),
            createdAt: now,
          },
          ...prev.filter((task) => task.sessionId !== sessionId),
        ].slice(0, MAX_TASKS);
        saveTasks(next);
        return next;
      });
    },
    [],
  );

  const dropTask = useCallback((id: string) => {
    runtimeRef.current.delete(id);
    setTasks((prev) => {
      const next = prev.filter((task) => task.id !== id);
      saveTasks(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!deps.enabled) return;
    const tick = async () => {
      if (tickingRef.current) return;
      tickingRef.current = true;
      try {
        for (const task of [...tasksRef.current]) {
          if (Date.now() - task.createdAt > TASK_TTL_MS) {
            dropTask(task.id);
            continue;
          }
          let text: string;
          try {
            const res = await api.terminalRead({
              id: task.sessionId,
              maxChars: 4000,
            });
            text = res.text;
          } catch (e) {
            const message = e instanceof Error ? e.message : "";
            if (/unknown terminal session/i.test(message)) {
              dropTask(task.id);
            }
            // Approval-gate refusals and transient errors: keep
            // watching — the gates may flip off, or the tab may
            // come back on the next poll.
            continue;
          }
          const hash = hashText(text);
          const runtime =
            runtimeRef.current.get(task.id) ??
            ({ baseline: null, last: null, stable: 0 } as {
              baseline: string | null;
              last: string | null;
              stable: number;
            });
          runtimeRef.current.set(task.id, runtime);
          if (runtime.last === null) {
            // First poll sets the baseline: whatever the agent
            // had already done (and the robot already reported
            // in-ask) must not report again.
            runtime.baseline = hash;
            runtime.last = hash;
            runtime.stable = 1;
            continue;
          }
          if (hash === runtime.last) {
            runtime.stable += 1;
          } else {
            runtime.last = hash;
            runtime.stable = 0;
          }
          if (
            runtime.stable >= QUIET_POLLS &&
            runtime.baseline !== null &&
            hash !== runtime.baseline
          ) {
            dropTask(task.id);
            onCompleteRef.current(task, text);
          }
        }
      } finally {
        tickingRef.current = false;
      }
    };
    const timer = window.setInterval(() => void tick(), POLL_MS);
    void tick();
    return () => window.clearInterval(timer);
  }, [deps.enabled, dropTask]);

  return { tasks, registerTask, dropTask };
}

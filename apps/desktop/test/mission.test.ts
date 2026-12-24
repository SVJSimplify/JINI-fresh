import { describe, expect, it, vi } from "vitest";
import { clockOf, crewOf, isMission, isTeam } from "../src/hud/crew";
import type { Job, JobStep } from "../src/jobs";

// The window and the line to the core are not needed for this.
vi.mock("../src/api", () => ({ client: { onStatus: () => undefined, onEvent: () => undefined } }));
vi.mock("../src/chat", () => ({ targetOf: () => undefined }));

const step = (id: string, who: string, state: JobStep["state"], needs: string[] = [], o: Partial<JobStep> = {}): JobStep => ({ id, who, state, needs, text: `Do ${id}`, tools: [], ...o });
const job = (steps: JobStep[], o: Partial<Job> = {}) => ({ id: "j", no: 1, goal: "g", request: "r", state: "working", answer: "", createdAt: 0, updatedAt: 0, steps, ...o }) as Job;
const last = step("check", "Jini", "todo", [], { check: true });

describe("who works on a mission", () => {
  it("one card for each worker, with what it does right now", () => {
    const run = { tool: "read", title: "Reading src/login.ts", status: "running", startedAt: 1 };
    const crew = crewOf(job([step("a", "Claude Code", "doing", [], { tools: [run] }), step("b", "Codex", "todo", ["a"]), step("c", "Claude Code", "todo", ["b"]), last]));
    expect(crew.map((h) => [h.name, h.state, h.line, h.steps.length])).toEqual([["Claude Code", "works", "Reading src/login.ts", 2], ["Codex", "waits", "Waits for Claude Code", 1]]);
  });
  it("shows the result when somebody is done, and what comes next when there is more", () => {
    const crew = crewOf(job([step("a", "Scout", "done", [], { result: "**Three** pages\nfound" }), step("b", "Jini", "done"), step("c", "Jini", "todo", ["a"]), step("d", "Codex", "failed", [], { result: "No such folder" }), last]));
    expect(crew.map((h) => [h.name, h.state, h.line])).toEqual([["Scout", "done", "Three pages found"], ["Jini", "waits", "Comes next"], ["Codex", "failed", "No such folder"]]);
  });
  it("a step that was done another way is not a failure of anybody", () => {
    expect(crewOf(job([step("a", "Codex", "failed", [], { replaced: true }), step("b", "Codex", "done"), last]))[0]!.state).toBe("done");
  });
  it("only shows itself for real work of several", () => {
    const two = [step("a", "Jini", "doing"), step("b", "Jini", "todo"), last];
    expect([isMission(job(two)), isTeam(job(two))]).toEqual([true, false]);
    expect(isTeam(job([step("a", "Jini", "doing"), step("b", "Codex", "todo"), last]))).toBe(true);
    expect(isMission(job(two, { draft: true })) || isMission(job(two, { loose: true })) || isMission(job([step("a", "Codex", "doing"), last]))).toBe(false);
  });
  it("tells the time", () => expect([0, 61000, 3725000].map(clockOf)).toEqual(["0:00", "1:01", "1:02:05"]));
});

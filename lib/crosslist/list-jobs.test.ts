import { describe, expect, it } from "vitest"
import { enqueue, failed, jobLabel, listed, nextToStart, progressed, started, unqueue, type ListJob } from "./list-jobs"

describe("list jobs", () => {
  it("queues sites once and starts them one at a time", () => {
    let jobs = enqueue([], ["mercari", "poshmark"])
    expect(jobs.map((j) => j.phase)).toEqual(["queued", "queued"])
    expect(nextToStart(jobs)).toBe("mercari")
    jobs = started(jobs, "mercari", "j1", true)
    expect(nextToStart(jobs)).toBeNull()
    jobs = enqueue(jobs, ["mercari", "facebook"])
    expect(jobs.map((j) => j.marketplace)).toEqual(["mercari", "poshmark", "facebook"])
    jobs = progressed(jobs, "j1", { state: "countdown", seconds: 3 })
    expect(jobLabel(jobs[0], "Mercari")).toBe("Publishing in 3…")
    expect(nextToStart(jobs)).toBeNull()
    jobs = listed(jobs, "j1", true)
    expect(jobs[0].phase).toBe("live")
    expect(nextToStart(jobs)).toBe("poshmark")
  })
  it("moves on when a site needs the seller", () => {
    let jobs = started(enqueue([], ["facebook", "mercari"]), "facebook", "j1", true)
    jobs = progressed(jobs, "j1", { state: "needs_you", note: "Your turn: Category" })
    expect(jobLabel(jobs[0], "Facebook")).toBe("Needs you")
    expect(jobs[0].note).toBe("Your turn: Category")
    expect(nextToStart(jobs)).toBe("mercari")
  })
  it("doesn't trust a listing with no link", () => {
    const jobs = listed(started(enqueue([], ["poshmark"]), "poshmark", "j1", false), "j1", false)
    expect(jobs[0].phase).toBe("needs_you")
  })
  it("keeps a finished state when late progress arrives, and records failures", () => {
    let jobs = listed(started(enqueue([], ["mercari"]), "mercari", "j1", true), "j1", true)
    jobs = progressed(jobs, "j1", { state: "filling" })
    expect(jobs[0].phase).toBe("live")
    jobs = failed(started(enqueue([], ["poshmark"]), "poshmark", "j2", true), "j2", "Cancelled")
    expect(jobs[0]).toMatchObject({ phase: "failed", note: "Cancelled" })
  })
  it("lets a settled site be queued again, and a waiting one be taken off", () => {
    const done: ListJob[] = [{ marketplace: "mercari", phase: "failed", jobId: "j1" }]
    expect(enqueue(done, ["mercari"])).toEqual([{ marketplace: "mercari", phase: "queued" }])
    expect(unqueue(enqueue([], ["mercari", "poshmark"]), "mercari").map((j) => j.marketplace)).toEqual(["poshmark"])
  })
})

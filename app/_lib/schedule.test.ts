import { describe, expect, it } from "vitest"
import { formatDuration } from "./schedule"

describe("formatDuration", () => {
  it.each([
    [5, "5min"],
    [10, "10min"],
    [15, "15min"],
    [30, "30min"],
    [60, "1h"],
    [65, "1h05"],
    [80, "1h20"],
    [120, "2h"],
    [150, "2h30"],
  ])("%i min = %s", (minutes, text) => {
    expect(formatDuration(minutes)).toBe(text)
  })
})

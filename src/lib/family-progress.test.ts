import { expect, it } from "vitest";
import { progress, familyGoals, messages } from "./family-progress";
import type { DashboardProfile } from "./domain";

it("keeps an open week, counts a completed one, stops at gaps across years", () => {
  const days = new Map([["2025-12-14",160],["2025-12-22",150],["2025-12-29",100],["2026-01-03",50],["2026-01-05",10],["2026-01-09",150]] as const);
  const data = progress(days,"2026-01-06",150,400);
  expect(data.streak).toBe(2);
  expect(data.monthMinutes).toBe(60);
  expect(progress(days,"2026-01-09",150,400).streak).toBe(3);
  expect(progress(days,"2026-01-19",150,400).streak).toBe(0);
  const p = {name:"Test",progress:data,targetMinutes:150,targetActualMinutes:10,targetPeriod:"Woche"} as DashboardProfile;
  expect(familyGoals([p,p]).map(g=>g.value)).toEqual([120,800]);
  expect(messages([p])[0]).toContain("140 Min.");
});

import type { DashboardProfile } from "./domain";

export function progress(days: Map<string, number>, today: string, goal: number, monthSteps: number) {
  const weeks = new Map<number, number>();
  const calendar: Record<string, number> = {};
  const week = (date: string) => Math.floor((Date.parse(date) / 86400000 + 3) / 7);
  let monthMinutes = 0;
  for (const [date, minutes] of days) {
    if (date > today || minutes <= 0) continue;
    const key = week(date);
    weeks.set(key, (weeks.get(key) ?? 0) + minutes);
    if (date.startsWith(today.slice(0, 7))) monthMinutes += minutes;
    calendar[date] = Math.round(minutes * 10) / 10;
  }
  let cursor = week(today);
  if ((weeks.get(cursor) ?? 0) < goal) cursor--;
  let streak = 0;
  while (goal > 0 && (weeks.get(cursor--) ?? 0) >= goal) streak++;
  return { today, streak, calendar, monthSteps, monthMinutes, goal };
}

export const formatCount = (n: number) => Math.floor(n).toLocaleString("de-DE");

export function familyGoals(profiles: DashboardProfile[]) {
  const sum = (field: "monthSteps" | "monthMinutes") =>
    profiles.reduce((n, p) => n + (p.progress?.[field] ?? 0), 0);
  return [
    { label: "Trainingsminuten", value: sum("monthMinutes"), goal: 2000 },
    { label: "Schritte", value: sum("monthSteps"), goal: 1000000 }
  ];
}

export function messages(profiles: DashboardProfile[]) {
  return [
    ...profiles.flatMap(p => {
      if (!p.progress) return [];
      const remaining = Math.ceil(p.targetMinutes - (p.targetActualMinutes ?? 0));
      const goal = p.targetPeriod === "Tag" ? "Tagesziel" : "Wochenziel";
      return [
        remaining > 0 ? `${p.name} fehlen noch ${remaining} Min. zum ${goal}.` : `${p.name} hat das ${goal} erreicht!`,
        ...(p.progress.streak >= 2 ? [`${p.name} hat das Wochenziel ${p.progress.streak} Wochen in Folge erreicht!`] : [])
      ];
    }),
    ...familyGoals(profiles).map(g => `Familie diesen Monat · ${formatCount(g.value)} von ${formatCount(g.goal)} ${g.label}`)
  ];
}

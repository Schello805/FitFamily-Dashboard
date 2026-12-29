import { progress } from "./family-progress";
import { asNumber, asString, db } from "@/lib/db";
import type { DashboardProfile, Profile, TrainingType } from "@/lib/domain";
import { getAvatarProgress, getFitnessStageCount, getProfileAge, movementTargetForAge, SCORE_MULTIPLIER } from "@/lib/domain";
import { enforceSafetyPauses } from "@/lib/training";
import { normalizePlanJson } from "@/lib/plan-normalizer";
import { trainingProgress } from "@/lib/training-progress";
import { energyDate, energyGoal, energyGoalKey, energyGoalPercent, stepGoal, stepGoalKey, trainingGoal, trainingGoalKey } from "@/lib/health-energy";
import { weeklyRecap, type RecapSegment } from "@/lib/weekly-recap";

function calendarDaysBetween(start: string, end: string) {
  return Math.max(0, Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000));
}

function durationSeconds(start: string, end: string | null) {
  return Math.max(0, (new Date(end ?? Date.now()).getTime() - new Date(start).getTime()) / 1000);
}

export async function getDashboardData(): Promise<DashboardProfile[]> {
  await enforceSafetyPauses();
  const client = await db();
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const healthToday = energyDate(now);
  const recentDates = Array.from({ length: 30 }, (_, index) => {
    const date = new Date(`${healthToday}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() - (29 - index));
    return date.toISOString().slice(0, 10);
  });
  const recentStart = recentDates[0];
  const monthlyStartDate = new Date(now.getFullYear(), now.getMonth() - 11, 1);
  const monthlyStart = `${monthlyStartDate.getFullYear()}-${String(monthlyStartDate.getMonth() + 1).padStart(2, "0")}-01`;
  const weekStartDate = new Date(todayStart);
  const weekday = weekStartDate.getDay() || 7;
  weekStartDate.setDate(weekStartDate.getDate() - weekday + 1);
  const weekStart = weekStartDate.getTime();

  const [profilesResult, segmentsResult, activeResult, plansResult] = await Promise.all([
    client.execute("SELECT * FROM profiles ORDER BY CASE id WHEN 'mama' THEN 1 WHEN 'papa' THEN 2 WHEN 'fabian' THEN 3 WHEN 'frieda' THEN 4 ELSE 5 END, name ASC"),
    client.execute(`SELECT ts.profile_id, ts.id session_id, ts.status, sg.type, sg.started_at, sg.ended_at, p.target_reset_at, p.score_reset_at
      FROM training_segments sg JOIN training_sessions ts ON ts.id = sg.session_id
      JOIN profiles p ON p.id = ts.profile_id
      WHERE COALESCE(ts.source, '') <> 'apple_health' AND COALESCE(ts.recording_mode, 'app')='app'
      UNION ALL SELECT h.profile_id, 'health:' || h.profile_id || ':' || h.external_id, 'completed', h.training_type, h.started_at, h.ended_at,
        p.target_reset_at, p.score_reset_at FROM health_workouts h JOIN profiles p ON p.id=h.profile_id WHERE h.deleted_at IS NULL`),
    client.execute(`SELECT ts.profile_id, ts.id session_id, ts.started_at session_started_at, ts.recording_mode,
      sg.id segment_id, sg.type, sg.exercise_id, sg.started_at segment_started_at, ex.name exercise_name, ex.equipment equipment_name
      FROM training_sessions ts
      JOIN training_segments sg ON sg.session_id = ts.id AND sg.ended_at IS NULL
      LEFT JOIN exercises ex ON ex.id = sg.exercise_id
      WHERE ts.status = 'active' AND COALESCE(ts.source, '') <> 'apple_health'`),
    client.execute(`SELECT profile_id, title, target_date, plan_json FROM training_plans
      WHERE status = 'active' ORDER BY COALESCE(target_date, '9999-12-31') ASC`)
  ]);

  const healthRows = await client.execute("SELECT profile_id, external_id, duration_seconds, started_at, ended_at FROM health_workouts WHERE deleted_at IS NULL");
  const healthFactors = new Map(healthRows.rows.map(h => [`health:${h.profile_id}:${h.external_id}`, Number(h.duration_seconds) / durationSeconds(String(h.started_at), String(h.ended_at))]));
  const healthActiveSeconds = new Map(healthRows.rows.map(h => [`health:${h.profile_id}:${h.external_id}`, Number(h.duration_seconds)]));
  const factorFor = (id: unknown) => healthFactors.get(String(id)) ?? 1;
  const [energyRows, latestEnergyRows, lastHealthReceipts, movementRows] = await Promise.all([
    client.execute({ sql: "SELECT * FROM health_energy_daily WHERE date BETWEEN ? AND ? ORDER BY date DESC", args: [recentStart, healthToday] }),
    client.execute({ sql: "SELECT e.* FROM health_energy_daily e WHERE e.date = (SELECT MAX(date) FROM health_energy_daily WHERE profile_id=e.profile_id AND date<=?)", args: [healthToday] }),
    client.execute("SELECT profile_id, MAX(updated_at) received_at FROM health_energy_daily GROUP BY profile_id"),
    // Unlike kcal and steps, movement minutes take part in the score. Read the
    // complete history so corrections from a 30-day import are reflected
    // retroactively instead of being permanently added at import time.
    client.execute({ sql: "SELECT profile_id, date, training_minutes, step_count FROM health_energy_daily WHERE date <= ? AND (training_minutes > 0 OR date >= ?)", args: [healthToday, healthToday.slice(0, 7) + "-01"] })
  ]);
  const recentEnergyByProfile = new Map<string, Map<string, { activeEnergyKcal: number; stepCount: number | null; sourceName: string | null; updatedAt: string }>>();
  for (const row of energyRows.rows) {
    const date = String(row.date);
    const profileId = String(row.profile_id);
    const days = recentEnergyByProfile.get(profileId) ?? new Map();
    days.set(date, { activeEnergyKcal: Number(row.active_energy_kcal), stepCount: row.step_count == null ? null : Number(row.step_count), sourceName: row.source_name == null ? null : String(row.source_name), updatedAt: String(row.updated_at) });
    recentEnergyByProfile.set(profileId, days);
  }
  const goalRows = await client.execute("SELECT key,value FROM settings WHERE key LIKE 'health_energy_goal:%' OR key LIKE 'health_step_goal:%' OR key LIKE 'training_weekly_goal:%'");
  const energyGoals = new Map(goalRows.rows.map(row => [String(row.key), row.value]));
  const healthMovementMinutesByProfile = new Map<string, Map<string, number>>();
  const monthSteps = new Map<string, number>();
  for (const row of movementRows.rows) {
    const profileId = String(row.profile_id);
    if (String(row.date).startsWith(healthToday.slice(0, 7))) {
      monthSteps.set(profileId, (monthSteps.get(profileId) ?? 0) + Number(row.step_count ?? 0));
    }
    if (!row.training_minutes) continue;
    const days = healthMovementMinutesByProfile.get(profileId) ?? new Map<string, number>();
    days.set(String(row.date), Number(row.training_minutes));
    healthMovementMinutesByProfile.set(profileId, days);
  }

  const workoutMinutesByProfile = new Map<string, Map<string, number>>();
  for (const row of segmentsResult.rows) {
    if (!row.ended_at) continue;
    const profileId = String(row.profile_id);
    const start = new Date(String(row.started_at));
    const end = new Date(String(row.ended_at));
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) continue;
    const dates = workoutMinutesByProfile.get(profileId) ?? new Map<string, number>();
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    while (day < end) {
      const nextDay = new Date(day);
      nextDay.setDate(nextDay.getDate() + 1);
      const overlap = Math.max(0, Math.min(end.getTime(), nextDay.getTime()) - Math.max(start.getTime(), day.getTime()));
      if (overlap > 0) {
        const dateKey = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
        dates.set(dateKey, (dates.get(dateKey) ?? 0) + overlap / 60000 * factorFor(row.session_id));
      }
      day.setTime(nextDay.getTime());
    }
    workoutMinutesByProfile.set(profileId, dates);
  }

  return profilesResult.rows.map((row) => {
    const profileId = String(row.id);
    const energy = latestEnergyRows.rows.find(entry => String(entry.profile_id) === profileId);
    const profileSegments = segmentsResult.rows.filter((segment) => String(segment.profile_id) === profileId);
    let points = 0;
    let totalSeconds = 0;
    let todaySeconds = 0;
    let targetTodaySeconds = 0;
    let targetWeekSeconds = 0;
    let strengthMinutes = 0;
    let enduranceMinutes = 0;
    let completedSeconds = 0;
    const completedSessions = new Set<string>();

    for (const segment of profileSegments) {
      const start = String(segment.started_at);
      const end = asString(segment.ended_at);
      const factor = factorFor(segment.session_id);
      const seconds = healthActiveSeconds.get(String(segment.session_id)) ?? durationSeconds(start, end);
      const type = String(segment.type) as TrainingType;
      const startTime = new Date(start).getTime();
      const endTime = new Date(end ?? Date.now()).getTime();
      const scoreResetAt = segment.score_reset_at ? new Date(String(segment.score_reset_at)).getTime() : Number.NEGATIVE_INFINITY;
      const scoredSeconds = Math.max(0, (endTime - Math.max(startTime, scoreResetAt)) / 1000) * factor;
      totalSeconds += seconds;
      if (end && String(segment.status) !== "active") {
        completedSeconds += seconds;
        if (String(segment.status) === "completed" && seconds > 0) completedSessions.add(String(segment.session_id));
      }
      if (type === "strength") strengthMinutes += seconds / 60;
      else enduranceMinutes += seconds / 60;
      points += (scoredSeconds / 60) * (String(segment.session_id).startsWith("health:") ? 1.5 : SCORE_MULTIPLIER[type]);
      if (endTime >= todayStart) {
        const segSec = Math.max(0, (endTime - Math.max(startTime, todayStart)) / 1000) * factor;
        todaySeconds += segSec;
        targetTodaySeconds += segSec;
      }
      if (endTime >= weekStart) {
        targetWeekSeconds += Math.max(0, (endTime - Math.max(startTime, weekStart)) / 1000) * factor;
      }
    }

    const active = activeResult.rows.find((entry) => String(entry.profile_id) === profileId);
    const profile: Profile = {
      id: profileId,
      name: String(row.name),
      email: asString(row.email),
      color: String(row.color),
      avatar: String(row.avatar) as Profile["avatar"],
      customAvatar: Boolean(row.custom_avatar_data),
      startingFitness: asNumber(row.starting_fitness_stage) || asNumber(row.starting_fitness) || 1,
      birthDate: asString(row.birth_date),
      scoreBaseline: asNumber(row.score_baseline),
      scoreResetAt: asString(row.score_reset_at),
      targetResetAt: asString(row.target_reset_at),
      goal: String(row.goal)
    };
    const age = getProfileAge(profile.id, profile.birthDate, now);
    const defaultTarget = movementTargetForAge(age);
    const customWeeklyTarget = trainingGoal(energyGoals.get(trainingGoalKey(profileId)));
    const target = customWeeklyTarget === null ? defaultTarget : { minutes: customWeeklyTarget, period: "Woche" as const };
    const dailyTarget = target.period === "Woche" ? target.minutes / 7 : target.minutes;
    const workoutMinutes = workoutMinutesByProfile.get(profileId) ?? new Map<string, number>();
    const movementExtras = new Map<string, number>();
    const healthMovementMinutes = healthMovementMinutesByProfile.get(profileId) ?? new Map<string, number>();
    const scoreResetDate = profile.scoreResetAt ? energyDate(new Date(profile.scoreResetAt)) : null;
    const weekStartKey = energyDate(weekStartDate);

    // Health reports a daily total while imported workouts can describe part of
    // the same activity. Count only the part not already represented by a
    // workout. This makes a daily Health correction replace the old value and
    // prevents points from being awarded twice.
    for (const [date, minutes] of healthMovementMinutes) {
      const extraMinutes = Math.max(0, minutes - (workoutMinutes.get(date) ?? 0));
      if (extraMinutes <= 0) continue;
      movementExtras.set(date, extraMinutes);
      const seconds = extraMinutes * 60;
      totalSeconds += seconds;
      enduranceMinutes += extraMinutes;
      completedSeconds += seconds;
      completedSessions.add(`health-movement:${date}`);
      if (!scoreResetDate || date > scoreResetDate) points += extraMinutes * 1.5;
      if (date === healthToday) {
        todaySeconds += seconds;
        targetTodaySeconds += seconds;
      }
      if (date >= weekStartKey && date <= healthToday) targetWeekSeconds += seconds;
    }

    const dailyActivity = new Map(workoutMinutes);
    for (const [date, minutes] of movementExtras) dailyActivity.set(date, (dailyActivity.get(date) ?? 0) + minutes);
    const observedDates = [...dailyActivity.keys()].sort();
    const firstObservedDate = observedDates[0];
    const monthlyStartMonth = new Date(monthlyStartDate.getFullYear(), monthlyStartDate.getMonth(), 1);
    const recentStartDate = new Date(`${recentStart}T00:00:00`);
    const activityTrend: DashboardProfile["activityTrend"] = [];
    const bucket = (date: string, label: string, resolution: "Tag" | "Monat" | "Jahr", start: string, end: string, periodDays: number) => {
      const values = [...dailyActivity.entries()].filter(([day]) => day >= start && day < end).map(([, minutes]) => minutes);
      return {
        date,
        label,
        resolution,
        activityMinutes: values.length ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10 : null,
        targetMinutes: dailyTarget,
        measuredDays: values.length,
        periodDays
      };
    };

    if (firstObservedDate && firstObservedDate < monthlyStart) {
      const firstYear = Number(firstObservedDate.slice(0, 4));
      for (let year = firstYear; year <= monthlyStartDate.getFullYear(); year += 1) {
        const start = `${year}-01-01`;
        const end = `${year + 1}-01-01`;
        const bucketEnd = end < monthlyStart ? end : monthlyStart;
        const periodDays = calendarDaysBetween(start, bucketEnd);
        activityTrend.push(bucket(start, String(year), "Jahr", start, bucketEnd, periodDays));
      }
    }

    const monthCursor = new Date(monthlyStartMonth);
    const lastMonthlyDate = new Date(recentStartDate.getFullYear(), recentStartDate.getMonth(), 1);
    while (monthCursor <= lastMonthlyDate) {
      const nextMonth = new Date(monthCursor.getFullYear(), monthCursor.getMonth() + 1, 1);
      const date = `${monthCursor.getFullYear()}-${String(monthCursor.getMonth() + 1).padStart(2, "0")}-01`;
      const label = new Intl.DateTimeFormat("de-DE", { month: "short", year: "2-digit" }).format(monthCursor);
      const nextMonthKey = `${nextMonth.getFullYear()}-${String(nextMonth.getMonth() + 1).padStart(2, "0")}-01`;
      const bucketEnd = nextMonthKey < recentStart ? nextMonthKey : recentStart;
      const fullMonthDays = new Date(Date.UTC(monthCursor.getFullYear(), monthCursor.getMonth() + 1, 0)).getUTCDate();
      const periodDays = bucketEnd === nextMonthKey ? fullMonthDays : calendarDaysBetween(date, bucketEnd);
      if (date < recentStart) activityTrend.push(bucket(date, label, "Monat", date, bucketEnd, periodDays));
      monthCursor.setTime(nextMonth.getTime());
    }

    for (const date of recentDates) {
      const dateObj = new Date(`${date}T12:00:00`);
      const label = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit" }).format(dateObj);
      const value = dailyActivity.get(date);
      activityTrend.push({ date, label, resolution: "Tag", activityMinutes: value === undefined ? null : Math.round(value * 10) / 10, targetMinutes: dailyTarget, measuredDays: value === undefined ? 0 : 1, periodDays: 1 });
    }
    // A session counted as "today" necessarily belongs to the current week.
    // Keep the weekly target robust for legacy/imported rows whose timestamps
    // previously made the two summaries disagree.
    const targetActualMinutes = (target.period === "Tag"
      ? targetTodaySeconds
      : Math.max(targetWeekSeconds, targetTodaySeconds)) / 60;
    const avatarProgress = getAvatarProgress(profile.startingFitness, strengthMinutes, enduranceMinutes, getFitnessStageCount(profile.id, profile.birthDate));
    const plan = plansResult.rows.find((item) => String(item.profile_id) === profileId);
    let nextTrainingText: string | null = null;
    if (plan) {
      try {
        const rawJson = typeof plan.plan_json === "string" ? JSON.parse(plan.plan_json) : plan.plan_json;
        const planJson = normalizePlanJson(rawJson);
        const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
        let todaySession: { title: string; minutes: number } | null = null;
        let upcomingSession: { title: string; minutes: number; date?: string } | null = null;

        if (Array.isArray(planJson.weeks)) {
          for (const week of planJson.weeks) {
            if (Array.isArray(week.sessions)) {
              for (const session of week.sessions) {
                if (session.date === todayStr) {
                  todaySession = session;
                  break;
                }
                if (session.date && session.date > todayStr) {
                  if (!upcomingSession || !upcomingSession.date || session.date < upcomingSession.date) {
                    upcomingSession = session;
                  }
                }
              }
            }
            if (todaySession) break;
          }
        }

        if (todaySession) {
          nextTrainingText = `${todaySession.title} (${todaySession.minutes} Min. heute)`;
        } else if (upcomingSession) {
          nextTrainingText = `${upcomingSession.title} (${upcomingSession.minutes} Min.)`;
        } else {
          nextTrainingText = String(plan.title);
        }
      } catch {
        nextTrainingText = String(plan.title);
      }
    }

    return {
      ...profile,
      progress: progress(dailyActivity, healthToday, target.minutes * (target.period === "Tag" ? 7 : 1), monthSteps.get(profileId) ?? 0),
      weeklyRecap: weeklyRecap(now, profileSegments.map(segment => ({
        startedAt: String(segment.started_at), endedAt: asString(segment.ended_at),
        type: String(segment.type) as TrainingType,
        source: String(segment.session_id).startsWith("health:") ? "health" : "app",
        factor: factorFor(segment.session_id)
      } satisfies RecapSegment)), [...(recentEnergyByProfile.get(profileId)?.entries() ?? [])].map(([date, day]) => ({
        date, stepCount: day.stepCount, activeEnergyKcal: day.activeEnergyKcal,
        trainingMinutes: movementExtras.get(date) ?? 0
      }))),
      healthEnergy: energy ? { date: String(energy.date), activeEnergyKcal: Number(energy.active_energy_kcal), stepCount: energy.step_count == null ? null : Number(energy.step_count), updatedAt: String(energy.updated_at), latestReceivedAt: String(lastHealthReceipts.rows.find(receipt => String(receipt.profile_id) === profileId)?.received_at ?? energy.updated_at), sourceName: energy.source_name == null ? null : String(energy.source_name), goalKcal: energyGoal(energyGoals.get(energyGoalKey(String(row.id)))), goalSteps: stepGoal(energyGoals.get(stepGoalKey(String(row.id)))), goalPercent: energyGoalPercent(Number(energy.active_energy_kcal), energyGoal(energyGoals.get(energyGoalKey(String(row.id))))) } : null,
      healthDailyTrend: recentDates.map(date => {
        const day = recentEnergyByProfile.get(profileId)?.get(date);
        return { date, activeEnergyKcal: day?.activeEnergyKcal ?? null, stepCount: day?.stepCount ?? null, sourceName: day?.sourceName ?? null, updatedAt: day?.updatedAt ?? null };
      }),
      ...avatarProgress,
      trainingMinutes: Math.floor(totalSeconds / 60 + 1e-9),
      trainingProgress: trainingProgress(completedSeconds / 60, completedSessions.size),
      score: Math.floor(profile.scoreBaseline + points + 1e-9),
      totalMinutes: Math.floor(totalSeconds / 60 + 1e-9),
      todayMinutes: Math.floor(todaySeconds / 60 + 1e-9),
      targetPercent: Math.round((targetActualMinutes / target.minutes) * 100),
      targetActualMinutes,
      targetMinutes: target.minutes,
      targetPeriod: target.period,
      nextTraining: nextTrainingText,
      activeTraining: active
        ? {
            sessionId: String(active.session_id),
            recordingMode: active.recording_mode === "health" ? "health" : "app",
            segmentId: String(active.segment_id),
            type: String(active.type) as TrainingType,
            exerciseId: asString(active.exercise_id),
            exerciseName: asString(active.exercise_name),
            equipmentName: asString(active.equipment_name),
            startedAt: String(active.session_started_at),
            segmentStartedAt: String(active.segment_started_at)
          }
        : null,
      activityTrend
    };
  });
}

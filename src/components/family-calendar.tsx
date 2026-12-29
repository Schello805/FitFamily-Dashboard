"use client";
import { useState } from "react";
import type { DashboardProfile } from "@/lib/domain";
import { familyGoals, formatCount } from "@/lib/family-progress";
import { Modal } from "./modal";

export function FamilyCalendar({ profile, profiles }: { profile: DashboardProfile; profiles: DashboardProfile[] }) {
  const [year, setYear] = useState<number>();
  const [selected, select] = useState("");
  const data = profile.progress;
  if (!data) return null;
  const current = Number(data.today.slice(0, 4));
  const open = (y: number) => { setYear(y); select(""); };
  return <>
    <button className="series-link" onClick={() => open(current)} aria-label={`${profile.name}: Jahresübersicht und Familienziele`}>Serie {data.streak} Wo. ›</button>
    {year && <Modal onClose={() => setYear(undefined)}>
      <section role="dialog" aria-modal="true" aria-label="Jahresübersicht und Familienziele" className="family-calendar">
        <header><h2>{profile.name} · {data.streak} {data.streak === 1 ? "Woche" : "Wochen"} in Folge</h2>
          <button onClick={() => setYear(undefined)}>Schließen</button></header>
        <small>Ab {data.goal} Minuten pro Woche (Mo–So). Die laufende Woche kann deine Serie verlängern.</small>
        <h3>Familienziele · {new Date(data.today).toLocaleDateString("de-DE", {month:"long",year:"numeric",timeZone:"UTC"})}</h3>
        <div className="family-goals">{familyGoals(profiles).map(g => <label key={g.label}>
          {formatCount(g.value)} / {formatCount(g.goal)} {g.label} {g.value >= g.goal && "✓ Ziel erreicht"}
          <progress value={g.value} max={g.goal}/></label>)}</div>
        <header><button aria-label="Vorjahr" onClick={() => open(year-1)}>‹</button>
          <b>{year} · {selected ? selected.split("-").reverse().join(".") + " · " + (data.calendar[selected]?.toLocaleString("de-DE") ?? "0") + " Min." : "Tag antippen"}</b>
          <button aria-label="Folgejahr" disabled={year >= current} onClick={() => open(year+1)}>›</button></header>
        <div className="year-months">{Array.from({length:12}, (_, m) => {
          const first = new Date(Date.UTC(year,m,1));
          const offset = (first.getUTCDay()+6)%7;
          return <div key={m}><b>{first.toLocaleDateString("de-DE",{month:"short", timeZone:"UTC"})}</b>
            <div className="month-days">{Array.from({length:new Date(Date.UTC(year,m+1,0)).getUTCDate()}, (_,i) => {
              const key = new Date(Date.UTC(year,m,i+1)).toISOString().slice(0,10);
              const min = data.calendar[key] ?? 0;
              const label = key.split("-").reverse().join(".") + " · " + min + " Min.";
              return <button key={key} data-high={min>=60} disabled={key>data.today} aria-label={label} title={label} aria-pressed={key===selected}
                style={{gridColumn:i===0 ? offset+1 : undefined, background:min>=60?"#09786c":min>=30?"#31bba9":min>0?"#9de2da":undefined}}
                onClick={() => select(key)}>{i+1}</button>;
            })}</div></div>;
        })}</div>
        <small>Montag bis Sonntag · Je dunkler das Grün, desto aktiver der Tag (ab 1, 30 und 60 Min.). Grau = keine gewertete Aktivität.</small>
      </section>
    </Modal>}
  </>;
}

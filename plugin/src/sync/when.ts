const DAY = 86_400_000;

/** Kalendertag in der Zeitzone als Zahl, damit "gestern" nicht erst nach 24 Stunden beginnt. */
function dayNumber(date: Date, timeZone?: string): number {
  const [year, month, day] = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(date).split("-").map(Number);
  return Date.UTC(year!, month! - 1, day!) / DAY;
}

/** Kurze Zeitangabe für Listen und Schichten: so genau wie nötig. */
export function shortWhen(iso: string, now = new Date(), timeZone?: string): string {
  const date = new Date(iso);
  const days = dayNumber(now, timeZone) - dayNumber(date, timeZone);
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("de-DE", { timeZone, ...options }).format(date);
  if (days <= 0) return `heute, ${format({ hour: "2-digit", minute: "2-digit" })}`;
  if (days === 1) return "gestern";
  if (days < 7) return format({ weekday: "long" });
  const sameYear = format({ year: "numeric" }) === new Intl.DateTimeFormat("de-DE", { timeZone, year: "numeric" }).format(now);
  return format({ day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

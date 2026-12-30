import { sanitizeNoDashes } from "@/lib/text/noDashes";
import { formatGranularWeekLabel } from "@/lib/season/labels";
import type { PvpScheduleRow, Side } from "./store";
import { formatTimeInZone, LEAGUE_CALENDAR_TIME_ZONE } from "./time";

export interface PvpMessage {
  content: string;
  button?: { label: string; path: string };
}

export function weekLabel(row: PvpScheduleRow): string {
  return formatGranularWeekLabel(row.week_index);
}

function opponent(row: PvpScheduleRow, side: Side): string {
  return side === "home" ? row.away_coach_name : row.home_coach_name;
}

function teams(row: PvpScheduleRow): string {
  return row.away_team_name + " at " + row.home_team_name;
}

function clean(content: string, button?: PvpMessage["button"]): PvpMessage {
  return button ? { content: sanitizeNoDashes(content), button } : { content: sanitizeNoDashes(content) };
}

export function gapText(minutes: number): string {
  const hours = minutes / 60;
  if (minutes >= 60 && minutes % 60 === 0) return hours + (hours === 1 ? " hour" : " hours");
  return minutes + " minutes";
}

export function requestMessage(row: PvpScheduleRow, side: Side, zone: string, windowEndIso: string): PvpMessage {
  return clean(
    weekLabel(row) + " is live. You have a PvP game against " + opponent(row, side) + ": " + teams(row) +
      ". Tap Set my availability and pick the 1 hour blocks that work for you. The window runs through " +
      formatTimeInZone(windowEndIso, zone) +
      ". Once you both submit, I will lock in the earliest time that works for both of you.",
    { label: "Set my availability", path: "/pvp-schedule/" + row.game_key },
  );
}

export function scheduledMessage(row: PvpScheduleRow, side: Side, zone: string): PvpMessage {
  const backup = row.backup_at
    ? " Backup time: " + formatTimeInZone(row.backup_at, zone) + "."
    : " No backup time was found on the next day.";
  return clean(
    "Your " + weekLabel(row) + " PvP game against " + opponent(row, side) + " (" + teams(row) + ") is set for " +
      formatTimeInZone(row.scheduled_at!, zone) + "." + backup,
    { label: "Open Watch Party", path: "/watch/" + row.game_key },
  );
}

export function lobbyMessage(row: PvpScheduleRow, awayZone: string, homeZone: string, updated = false): string {
  const primary = row.scheduled_at!;
  let text =
    weekLabel(row) + " PvP: " + row.away_coach_name + " (" + row.away_team_name + ") at " +
    row.home_coach_name + " (" + row.home_team_name + ") is set for ";
  if (awayZone === homeZone) {
    text += formatTimeInZone(primary, homeZone) + ".";
    if (row.backup_at) text += " Backup: " + formatTimeInZone(row.backup_at, homeZone) + ".";
  } else {
    text +=
      formatTimeInZone(primary, awayZone) + " for " + row.away_coach_name + ", " +
      formatTimeInZone(primary, homeZone) + " for " + row.home_coach_name + ".";
    if (row.backup_at) {
      text += " Backup: " + formatTimeInZone(row.backup_at, awayZone) + " / " + formatTimeInZone(row.backup_at, homeZone) + ".";
    }
  }
  return sanitizeNoDashes((updated ? "Updated: " : "") + text);
}

export function noOverlapMessage(row: PvpScheduleRow, side: Side, zone: string): PvpMessage {
  const misses = row.near_misses ?? [];
  let content =
    "No shared 1 hour block yet for your " + weekLabel(row) + " game against " + opponent(row, side) +
    " (" + teams(row) + ").";
  if (misses.length) {
    content += " Closest options in your time zone:\n";
    content += misses
      .map((m, i) => {
        const mine = side === "home" ? m.a : m.b;
        const theirs = side === "home" ? m.b : m.a;
        const later = Date.parse(m.a) >= Date.parse(m.b) ? m.a : m.b;
        return (
          i + 1 + ". You picked " + formatTimeInZone(mine, zone) + ", " + opponent(row, side) +
          " picked " + formatTimeInZone(theirs, zone) + ", " + gapText(m.gapMinutes) +
          " apart. You could meet at " + formatTimeInZone(later, zone) + "."
        );
      })
      .join("\n");
    content += "\nUpdate your availability and I will check again.";
  } else {
    const empty: string[] = [];
    if (!row.home_availability_mask) empty.push(row.home_coach_name);
    if (!row.away_availability_mask) empty.push(row.away_coach_name);
    const who = empty.length ? empty.join(" and ") : "One of you";
    content += " " + who + " did not pick any open blocks. Update your availability and I will check again.";
  }
  return clean(content, { label: "Update availability", path: "/pvp-schedule/" + row.game_key });
}

export function commissionerNoOverlapMessage(row: PvpScheduleRow, site: string): string {
  return sanitizeNoDashes(
    "Heads up: " + row.away_coach_name + " (" + row.away_team_name + ") and " + row.home_coach_name +
      " (" + row.home_team_name + ") have no shared 1 hour block for " + weekLabel(row) +
      ". Both coaches received their closest options. You can review or reset this game in the Commissioner console: " +
      site + "/commissioner",
  );
}

export function reminderMessage(row: PvpScheduleRow, side: Side, zone: string): PvpMessage {
  return clean(
    "Reminder: your " + weekLabel(row) + " PvP game against " + opponent(row, side) + " (" + teams(row) +
      ") is set for " + formatTimeInZone(row.scheduled_at!, zone) + ", about 1 hour from now.",
    { label: "Open Watch Party", path: "/watch/" + row.game_key },
  );
}

export function deadlineRiskMessage(row: PvpScheduleRow, deadlineIso: string): string {
  return sanitizeNoDashes(
    "Heads up: the advance deadline for " + weekLabel(row) + " moved to " +
      formatTimeInZone(deadlineIso, LEAGUE_CALENDAR_TIME_ZONE) + ". " +
      row.away_coach_name + " vs " + row.home_coach_name + " is scheduled for " +
      formatTimeInZone(row.scheduled_at!, LEAGUE_CALENDAR_TIME_ZONE) + ", which is after that deadline.",
  );
}

export function resetLobbyMessage(row: PvpScheduleRow): string {
  return sanitizeNoDashes(
    "Scheduling reset by the Commissioner: " + row.away_coach_name + " vs " + row.home_coach_name +
      " (" + weekLabel(row) + ").",
  );
}

export function timeChangeMessage(
  row: PvpScheduleRow,
  side: Side,
  zone: string,
  editorName: string,
  previousIso: string,
): PvpMessage {
  const backup = row.backup_at
    ? " Backup time: " + formatTimeInZone(row.backup_at, zone) + "."
    : " No backup time was found on the next day.";
  return clean(
    "Time change for your " + weekLabel(row) + " PvP game against " + opponent(row, side) +
      " (" + teams(row) + "). " + editorName + " updated their availability, so the new time is " +
      formatTimeInZone(row.scheduled_at!, zone) + ", replacing " + formatTimeInZone(previousIso, zone) + "." + backup,
    { label: "Open Watch Party", path: "/watch/" + row.game_key },
  );
}

export function reschedulingLobbyMessage(row: PvpScheduleRow): string {
  return sanitizeNoDashes(
    weekLabel(row) + " PvP: " + row.away_coach_name + " (" + row.away_team_name + ") at " +
      row.home_coach_name + " (" + row.home_team_name + ") is being rescheduled.",
  );
}

export function commissionerRescheduleMessage(row: PvpScheduleRow, zone: string, site: string): string {
  return sanitizeNoDashes(
    "Heads up: " + row.away_coach_name + " (" + row.away_team_name + ") and " + row.home_coach_name +
      " (" + row.home_team_name + ") have changed their " + weekLabel(row) + " game time " +
      row.reschedule_count + " times. The current time is " + formatTimeInZone(row.scheduled_at!, zone) +
      ". You can review or reset this game in the Commissioner console: " + site + "/commissioner",
  );
}

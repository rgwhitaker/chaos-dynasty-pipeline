import type { BotCommand } from "@/bot/commands/types";
import { advanceCommand } from "@/bot/commands/advance";
import { deleteTeamCommand } from "@/bot/commands/deleteTeam";
import { editTeamCommand } from "@/bot/commands/editTeam";
import { forgetMeCommand, resetMemoryCommand } from "@/bot/commands/memory";
import { importFromOnedriveCommand } from "@/bot/commands/importFromOnedrive";
import { newspaperCommand } from "@/bot/commands/newspaper";
import { pingCommand } from "@/bot/commands/ping";
import { processScreenshotCommand } from "@/bot/commands/processScreenshot";
import { processVideoCommand } from "@/bot/commands/processVideo";
import { registerCommand } from "@/bot/commands/register";
import { setWeekCommand } from "@/bot/commands/setWeek";
import { statusCommand } from "@/bot/commands/status";
import { syncOnedriveCommand } from "@/bot/commands/syncOnedrive";
import { unlinkCommand } from "@/bot/commands/unlink";

export { handleAdvanceButton } from "@/bot/commands/advanceButton";
export { handleMemoryButton } from "@/bot/commands/memory";
export { handleDynastyStatusButton } from "@/bot/dynastyStatus";

export const commands: BotCommand[] = [
  statusCommand,
  advanceCommand,
  setWeekCommand,
  newspaperCommand,
  registerCommand,
  editTeamCommand,
  unlinkCommand,
  deleteTeamCommand,
  pingCommand,
  processVideoCommand,
  processScreenshotCommand,
  syncOnedriveCommand,
  importFromOnedriveCommand,
  forgetMeCommand,
  resetMemoryCommand,
];

export const commandMap = new Map<string, BotCommand>(
  commands.map((command) => [command.data.name, command]),
);

export function getCommandPayloads() {
  return commands.map((command) => command.data.toJSON());
}

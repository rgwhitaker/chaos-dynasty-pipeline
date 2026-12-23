# Chaos Dynasty Pipeline Team Coding and Writing Standards

## Writing and Copy Style
- **No double hyphens or em dashes:** Never use double hyphens (`--`) or em dashes in any bot-generated text, AI prompts, Discord posts, drafts, technical specs, documentation, or commit messages. Use commas, periods, colons, or restructure sentences instead.
- **Mirror in-game CFB 27 terminology:** All user-facing Discord text must match what players see in-game in CFB 27 (for example, `Preseason`, `Week 1`) and never expose raw Dynasty API strings.
- **Preferred coach display names:** Always render coaches using their preferred display name (`resolveCoachDisplayName`), never raw gamertags or Discord handles.
- **No new user-facing slash commands:** League users interact via buttons, visuals, and tagging the bot. Reserve slash commands for admin/Commissioner actions only.
- **Ping discipline:** Use the `Active Member` role instead of `@everyone`, and keep automated commentary, show posts, and routine updates ping-free (`allowedMentions: { parse: [] }`).

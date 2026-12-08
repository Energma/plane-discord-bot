import type { ChatInputCommandInteraction, SlashCommandBuilder } from 'discord.js';

/**
 * Slash commands the bot answers. Empty for now: the bot only posts notifications.
 *
 * To add one later:
 *   1. create src/discord/commands/<name>.ts exporting a `SlashCommand`
 *      (`data` built with `new SlashCommandBuilder()`, `execute(interaction)`),
 *   2. add it to `commands` below,
 *   3. register it with Discord once (REST `Routes.applicationGuildCommands`), e.g. from a
 *      `make register-commands` target.
 * The invite URL in the README already includes the `applications.commands` scope, so adding
 * commands needs no re-invite. Commands are interactions, not message reads, so they need no
 * privileged intent either.
 */
export interface SlashCommand {
  data: Pick<SlashCommandBuilder, 'name' | 'toJSON'>;
  execute(interaction: ChatInputCommandInteraction): Promise<void>;
}

export const commands: SlashCommand[] = [];

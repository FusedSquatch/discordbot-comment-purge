require("dotenv").config();

const {
  ChannelType,
  Client,
  GatewayIntentBits,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
} = require("discord.js");

const {
  DISCORD_CLIENT_ID,
  DISCORD_GUILD_ID,
  DISCORD_TOKEN,
} = process.env;

if (!DISCORD_TOKEN || !DISCORD_CLIENT_ID) {
  throw new Error(
    "Missing required environment variables. Set DISCORD_TOKEN and DISCORD_CLIENT_ID."
  );
}

const purgeUserCommand = new SlashCommandBuilder()
  .setName("purge-user")
  .setDescription("Delete recent messages from a specific user in this channel.")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .setDMPermission(false)
  .addUserOption((option) =>
    option
      .setName("user")
      .setDescription("The user whose messages should be deleted.")
      .setRequired(true)
  )
  .addIntegerOption((option) =>
    option
      .setName("amount")
      .setDescription("How many matching messages to delete.")
      .setRequired(true)
      .setMinValue(1)
      .setMaxValue(100)
  )
  .addIntegerOption((option) =>
    option
      .setName("scan_limit")
      .setDescription("How many recent messages to scan per channel.")
      .setRequired(false)
      .setMinValue(1)
      .setMaxValue(1000)
  )
  .addStringOption((option) =>
    option
      .setName("scope")
      .setDescription("Delete from only this channel or from channels across the server.")
      .setRequired(false)
      .addChoices(
        { name: "Current channel", value: "channel" },
        { name: "All server channels", value: "guild" }
      )
  );

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
});

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);
  const body = [purgeUserCommand.toJSON()];

  if (DISCORD_GUILD_ID) {
    await rest.put(
      Routes.applicationGuildCommands(DISCORD_CLIENT_ID, DISCORD_GUILD_ID),
      { body }
    );
    console.log(`Registered guild command in guild ${DISCORD_GUILD_ID}.`);
    return;
  }

  await rest.put(Routes.applicationCommands(DISCORD_CLIENT_ID), { body });
  console.log("Registered global application command.");
}

function isOlderThan14Days(message) {
  const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000;
  return Date.now() - message.createdTimestamp >= fourteenDaysMs;
}

function isSupportedTextChannel(channel) {
  return (
    channel?.type === ChannelType.GuildText ||
    channel?.type === ChannelType.GuildAnnouncement ||
    channel?.type === ChannelType.PublicThread ||
    channel?.type === ChannelType.PrivateThread ||
    channel?.type === ChannelType.AnnouncementThread
  );
}

async function collectMessages(channel, scanLimit) {
  const collected = [];
  let before;

  while (collected.length < scanLimit) {
    const remaining = scanLimit - collected.length;
    const batchSize = Math.min(100, remaining);

    const batch = await channel.messages.fetch({
      limit: batchSize,
      before,
    });

    if (batch.size === 0) {
      break;
    }

    const messages = [...batch.values()];
    collected.push(...messages);
    before = messages[messages.length - 1].id;
  }

  return collected;
}

async function collectCandidateChannels(interaction, scope) {
  if (scope === "channel") {
    return [interaction.channel];
  }

  const fetchedChannels = await interaction.guild.channels.fetch();

  return [...fetchedChannels.values()].filter((channel) => {
    if (!channel || !isSupportedTextChannel(channel)) {
      return false;
    }

    const permissions = channel.permissionsFor(interaction.guild.members.me);
    return (
      permissions?.has(PermissionFlagsBits.ViewChannel) &&
      permissions?.has(PermissionFlagsBits.ReadMessageHistory) &&
      permissions?.has(PermissionFlagsBits.ManageMessages)
    );
  });
}

async function collectMatchingMessages(channels, targetUserId, scanLimit) {
  const matches = [];

  for (const channel of channels) {
    try {
      const recentMessages = await collectMessages(channel, scanLimit);
      const channelMatches = recentMessages.filter(
        (message) => message.author.id === targetUserId
      );

      matches.push(...channelMatches);
    } catch (error) {
      console.warn(`Skipping channel ${channel.id}:`, error.message);
    }
  }

  return matches.sort((a, b) => b.createdTimestamp - a.createdTimestamp);
}

async function deleteMessages(messages) {
  const grouped = new Map();

  for (const message of messages) {
    if (!grouped.has(message.channel.id)) {
      grouped.set(message.channel.id, []);
    }

    grouped.get(message.channel.id).push(message);
  }

  let deletedCount = 0;
  let failedCount = 0;

  for (const channelMessages of grouped.values()) {
    const recent = channelMessages.filter((message) => !isOlderThan14Days(message));
    const old = channelMessages.filter((message) => isOlderThan14Days(message));

    if (recent.length > 0) {
      try {
        const result = await channelMessages[0].channel.bulkDelete(recent, true);
        deletedCount += result.size;
      } catch (error) {
        console.warn(
          `Bulk delete failed in channel ${channelMessages[0].channel.id}:`,
          error.message
        );

        for (const message of recent) {
          try {
            await message.delete();
            deletedCount += 1;
          } catch (singleDeleteError) {
            failedCount += 1;
            console.warn(
              `Single delete failed for message ${message.id}:`,
              singleDeleteError.message
            );
          }
        }
      }
    }

    for (const message of old) {
      try {
        await message.delete();
        deletedCount += 1;
      } catch (error) {
        failedCount += 1;
        console.warn(`Single delete failed for message ${message.id}:`, error.message);
      }
    }
  }

  return { deletedCount, failedCount };
}

client.once("ready", () => {
  console.log(`Logged in as ${client.user.tag}.`);
});

client.on("interactionCreate", async (interaction) => {
  if (!interaction.isChatInputCommand()) {
    return;
  }

  if (interaction.commandName !== "purge-user") {
    return;
  }

  if (!isSupportedTextChannel(interaction.channel)) {
    await interaction.reply({
      content: "This command can only be used in a server text channel or thread.",
      ephemeral: true,
    });
    return;
  }

  if (
    !interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)
  ) {
    await interaction.reply({
      content: "You need the Manage Messages permission to use this command.",
      ephemeral: true,
    });
    return;
  }

  await interaction.deferReply({ ephemeral: true });

  const targetUser = interaction.options.getUser("user", true);
  const amount = interaction.options.getInteger("amount", true);
  const scope = interaction.options.getString("scope") ?? "channel";
  const scanLimit =
    interaction.options.getInteger("scan_limit") ??
    (scope === "guild" ? 200 : Math.min(500, amount * 5));

  try {
    const channels = await collectCandidateChannels(interaction, scope);
    const matchingMessages = await collectMatchingMessages(
      channels,
      targetUser.id,
      scanLimit
    );

    if (matchingMessages.length === 0) {
      await interaction.editReply(
        scope === "guild"
          ? `No recent messages from ${targetUser.tag} were found across ${channels.length} channel(s) while scanning up to ${scanLimit} message(s) per channel.`
          : `No recent messages from ${targetUser.tag} were found in the last ${scanLimit} scanned messages.`
      );
      return;
    }

    const toDelete = matchingMessages.slice(0, amount);
    const { deletedCount, failedCount } = await deleteMessages(toDelete);
    const foundCount = matchingMessages.length;
    const requestedText =
      foundCount < amount
        ? scope === "guild"
          ? `Only ${foundCount} matching message(s) were found across ${channels.length} channel(s) while scanning up to ${scanLimit} message(s) per channel.`
          : `Only ${foundCount} matching message(s) were found while scanning ${scanLimit} message(s).`
        : `Requested ${amount} matching message(s).`;

    let response =
      scope === "guild"
        ? `${requestedText} Deleted ${deletedCount} message(s) from ${targetUser.tag} across ${channels.length} channel(s).`
        : `${requestedText} Deleted ${deletedCount} message(s) from ${targetUser.tag}.`;

    if (failedCount > 0) {
      response += ` ${failedCount} message(s) could not be deleted, usually because of permissions or message state changes.`;
    }

    await interaction.editReply(response);
  } catch (error) {
    console.error("Failed to purge user messages:", error);
    await interaction.editReply(
      "Something went wrong while trying to delete messages. Check the bot permissions and try again."
    );
  }
});

async function main() {
  await registerCommands();
  await client.login(DISCORD_TOKEN);
}

main().catch((error) => {
  console.error("Bot failed to start:", error);
  process.exit(1);
});

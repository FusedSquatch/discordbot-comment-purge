# Discord User Purge Bot

This bot adds a `/purge-user` slash command that removes messages from one specific user in either the current channel or across the server.

## What it does

- Scans recent messages in the current channel or across server channels.
- Deletes only the messages written by the selected user.
- Stops after deleting the requested number of messages or after it finishes scanning.
- Uses bulk deletion for recent messages and falls back to individual deletion when needed.

## Setup

1. Install dependencies:

   ```powershell
   npm install
   ```

2. Copy `.env.example` to `.env` and fill in:

   - `DISCORD_TOKEN`
   - `DISCORD_CLIENT_ID`
   - `DISCORD_GUILD_ID` for faster testing in one server

3. Invite the bot to your server with these permissions:

   - `Manage Messages`
   - `Read Message History`
   - `View Channels`
   - `Send Messages`
   - `Use Application Commands`

4. In the Discord Developer Portal, enable:

   - `Server Members Intent`

5. Start the bot:

   ```powershell
   npm start
   ```

## Deploy On Railway

1. Push this project to GitHub.
2. In Railway, create a new project and choose `Deploy from GitHub repo`.
3. Select this repository.
4. In the Railway service variables, add:

   - `DISCORD_TOKEN`
   - `DISCORD_CLIENT_ID`
   - `DISCORD_GUILD_ID`

5. Railway should detect Node automatically and use the existing start script:

   ```text
   npm start
   ```

6. Deploy the service.

Notes:

- This bot is a long-running worker and does not need a public domain.
- If Railway suggests variables from `.env.example`, you can import them and then fill in the real values.
- If you later want production slash commands across all servers, you can remove `DISCORD_GUILD_ID`, but guild-scoped commands update faster while testing.

## Command

```text
/purge-user user:@SomeUser amount:25 scope:guild scan_limit:200
```

- `user`: the user whose messages should be removed
- `amount`: how many of that user's messages to delete
- `scope`: `channel` for only the current channel, or `guild` to scan across server channels
- `scan_limit`: how many recent messages to inspect per channel

When `scope:guild` is used, the bot scans each accessible text channel independently and deletes the newest matching messages it finds across the server.

`scan_limit` should be larger than `amount` when the target user's messages are mixed in with other people’s messages.

## Notes

- The command only works in guild text channels.
- Messages newer than 14 days are bulk deleted when possible.
- Older messages are deleted one by one when possible.
- For safety, the command requires the person running it to have `Manage Messages`.

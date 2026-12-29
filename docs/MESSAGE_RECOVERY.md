# Private messages read back from the platform

A webhook can be lost, late, or never sent. This reads a page's private chats through Meta's Conversations API and brings in
what is missing. It replaces `META_DM_RECOVERY.md`.

**It is switched off.** Three things are needed before anything is stored: `MESSAGE_RECOVERY=store`, the page's own switch in
the database, and proof that this connection can read and that its message ids are the webhook's. The SQL is not a migration.

## Rules it keeps

- It starts nothing: no agent, reply, notification, draft or job. A chat that needs an answer goes to the owner (`needs_owner`).
- It never says that nothing is missing. See "Three different things".
- It never reads the platform's silence, or an error, as a deletion or as an empty inbox.
- A deleted message and a person whose data was deleted are not brought back.
- The words and the time of a message are never enough to say that two messages are the same one. Only the id is.

## Modes

| `MESSAGE_RECOVERY` | Does |
|---|---|
| empty, or anything else | Nothing. No request to Meta, no job |
| `compare` | Reads up to 7 days and counts. No words and no ids are kept, in a table or a log |
| `store` | The same until the connection has proven itself. After that, missing messages become part of the chat |

**Proof:** a comparison that finds at least one message we know from elsewhere (a webhook brought it, or we sent it), under the
same id, and no contradiction. A new connection starts without proof.

## How a scan works

`src/modules/recovery/scan.ts`. One request at a time, at least 600 ms apart, 90 seconds at most.

1. List all chats, to the end. Meta doesn't describe their order, so no page is a reason to stop.
2. Open the chats that changed since the start of the window, those with an open gap, and those that aren't clear.
3. List them all again. Open what changed. Repeat until a round brings nothing new, at most 5 rounds.

In store mode a long scan goes on in the next run. In compare mode it ends where it is, because nothing is kept.
The window ends 15 minutes before now. It starts a day before the last verified moment, at most 7 days ago.

## Three different things

| | Means | Moves when |
|---|---|---|
| `observed_until` | A scan came to a calm end, and all it saw was stored or put on record as a gap | Every such scan |
| `verified_from`, `verified_until` | In this stretch, every message we know from elsewhere was seen by the scan too, there was at least one, and no gap is open | Only then. Two scans with the same result are not enough |
| `message_recovery_gaps` | What is known to be missing | Never removed by progress. Closed only by a complete look that finds it all |

"Verified" is still no promise about what the platform doesn't show, for example quiet chats in the Requests folder.

| Gap | Means |
|---|---|
| `hidden` | The chat has more messages in the window than Meta shows (about 20) |
| `unusable` | A message has no clear sender, person or time |
| `unreadable` | The chat could not be opened, tried twice |
| `ids_differ` | Its ids are not the ones we know. Nothing of this chat is stored |
| `not_seen` | Something we know from elsewhere was in no list |
| `too_old` | Longer ago than 7 days, so nobody looked |
| `unverified` | It was read, never verified, and is too old to be read again |

## When a chat gets a recovered message

| The recovered message | The chat |
|---|---|
| is the newest, from the customer | `needs_owner`. `ignored` stays |
| is the newest, from the page | `replied`. `done` and `ignored` stay |
| is older, or its order is unknown | Status stays, unless a draft was waiting: that draft is set aside and the chat goes to the owner |
| comes while a reply is on its way or unknown | Status stays |

**When the webhook comes after all**, the message becomes a live one, once. The agent works on it only if the chat is still as
recovery left it, it is the newest, it is less than 24 hours old, and nobody has a draft or a reply there.

## Someone asks for their data to be deleted

Run this first, before their rows are erased. From then on they are never read back, by any workspace that has the page:

```sql
select exclude_person_from_recovery('instagram', '<account id>', '<person id>');
```

Only a digest of the ids is kept. It doesn't erase anything, and it doesn't stop a new message that the person writes later.

## Observe mode and full mode

Recovery behaves the same in both: no model, no send, no draft. What differs is the webhook that comes after all. In observe mode the
message goes to a person. In full mode it is worked on, if it still meets the conditions above. Changing the mode never brings
recovered or older messages to the agent.

## Before store mode is used on real data

- [ ] `PROCESSING_MODE` is as intended. Observe mode is the default, and stays on for the first runs.
- [ ] Deleting a person's data is a written procedure whose **first** step is `exclude_person_from_recovery`, and whoever handles
      such requests has tried it on made-up data. **Nothing in the app calls it.** Forgotten, a person whose rows were erased can be read back.
- [ ] People whose data was deleted before today are excluded too.
- [ ] The checks under "Not proven yet" passed on a real account.
- [ ] Someone knows how to switch one page off at once.

## Switching it on

Needs `MESSAGE_LIFECYCLE=on` and its SQL (`MESSAGE_LIFECYCLE_PROPOSAL.md`).

1. Back up. Load `supabase/proposals/message_recovery.sql`. Nothing changes.
2. Set `MESSAGE_RECOVERY=compare` and deploy.
3. Switch on one page, and look at the counts for a few days:
   ```sql
   select enable_message_recovery('<workspace>', '<channel>', true);
   select state, last_error, last_result from message_recovery;
   ```
   Go on only if `state` is `working`, `witnesses` equals `witnesses_expected`, and `conflicts` is 0.
4. Set `MESSAGE_RECOVERY=store` and deploy. Watch gaps, chats and drafts. Then add the other pages.

**Off again, at any step:** set `MESSAGE_RECOVERY` to empty and deploy, or switch off one page with
`enable_message_recovery('<workspace>', '<channel>', false)`, which works at once: a run that is under way can store nothing more. An older server keeps its variables until it ends, so use this one when it has to stop now. Neither changes `PROCESSING_MODE`, and going back never means a version without observe mode. Recovered messages, gaps and the list of
excluded people stay. To remove the functions too, load `message_recovery_remove.sql`, before `message_lifecycle_remove.sql`.

What was recovered can be told apart by `messages.recovered_at`, until a webhook brings the same message.

## Not proven yet

Nothing here has been run against Meta. To check on a real account, with approval: that chats can be read at all, that message
ids are the webhook's, that `updated_time` changes with every new message, and what a missing permission answers.

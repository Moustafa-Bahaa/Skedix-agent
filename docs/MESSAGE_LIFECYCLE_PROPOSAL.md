# Private messages with versions, and deleted messages

People unsend private messages, write again, and get answered elsewhere while Skedix is at work. This makes every
private draft, request and reply name exactly what it was written on, and lets the database refuse what no longer fits.

**It is switched off.** The code is in place, but nothing here runs until the SQL below is loaded and
`MESSAGE_LIFECYCLE=on` is set. The SQL is not a migration and must not be run on a real project before the owner decides.
Comments are not affected either way.

## How it works

1. **Capture.** `captureWork` (`src/lib/message-work.ts`) reads the message, the visible chat and two revisions in one
   transaction: the chat's `context_rev`, which goes up with every message stored or erased, and the page's `connection_rev`.
2. **Work.** The agent, the copilot, approvals and people's replies carry that capture. It is checked before each step and
   before each model answer is used. Drafts, requests and changes to the chat are saved only while all of it still holds, and
   only for the workspace, page, chat and message it was read from.
3. **Send.** `sendOnce` reserves the reply, asks for a permit right before Meta is called, and writes the outcome with
   everything that follows from it in one transaction. A permit is given once. A reply never leaves without one.
4. **Erase.** A deletion notice is put on record before Meta gets its 200, then carried out. One that fails is tried again by
   the scheduler, for as long as it takes. Until it is done, only that chat is held back.

A request that is on its way to Meta can't be called back. Its outcome is recorded, without the words if the chat was erased.
If the database fails right then, the reply keeps its place, so nothing else goes out, and it is never sent again by itself.
Its outcome is unknown until a person says what happened. A message with the same words may be somebody's own, so it is only
shown as a hint. If the person confirms, and exactly one message can be it, that message is taken as the reply.

**A customer's message that comes late**, older than what is in the chat already, is stored and shown as unread. It opens nothing
again and the agent doesn't work on it. If a draft was waiting, it is set aside and the chat goes to the owner.

| Who | May answer |
|---|---|
| Skedix by itself | An open chat whose last word is the message being answered, once per message |
| A person | Also after an answer, in their own name or on an approval that covers the exact words; never past a newer message |

## Switches

| Variable | Does | Needs |
|---|---|---|
| `MESSAGE_LIFECYCLE=on` | Versions for private messages | `message_lifecycle.sql` and `message_lifecycle_work.sql` |
| `MESSAGE_DELETION_INTAKE=on` | Acts on Meta's deletion notices. Off: they are counted and ignored | The one above, and a real notice that was seen and checked |
| `MESSAGE_DELETION_PRIOR=on` | Also erases the copy a workspace kept after the page left it. Off: it is only reported | A decision of the owner |

## Order of activation

1. Back up, and load `message_lifecycle.sql`, then `message_lifecycle_work.sql`. The app goes on as before.
2. Set `MESSAGE_LIFECYCLE=on` and deploy. Wait until no older server is running (300 seconds).
3. Load `message_lifecycle_enforce.sql`. From here the database refuses private drafts, requests and replies that did not come
   this way (SK006). Older waiting drafts are closed, because nothing says what they were written on.
4. Later, and separately: `MESSAGE_DELETION_INTAKE=on`.

**Observe mode** (`PROCESSING_MODE`) works the same with these switches on or off, and none of them changes it. Never go back to a version without it.

**Going back:** set the switches to off, deploy, and load `message_lifecycle_remove.sql` (after `message_recovery_remove.sql`, if recovery was loaded). With step 3 loaded and the switch
off, private messages are not answered at all. That is on purpose: it fails closed.

## Error codes

| SQLSTATE | Means | What the app does |
|---|---|---|
| SK004 | The page or the owner of the row is not what it was | Looks again, tries once more, then a limited number of times |
| SK005 | The message was deleted | Ends there, with a 200 |
| SK006 | A private write that did not come through `message-work.ts` | Refuses; never tried again |
| 40P01, 55P03 | Two transactions met, or a lock took more than 5 seconds | Tried again, a limited number of times |

Private messages that no webhook brought are read back by a separate switch: `MESSAGE_RECOVERY.md`.
## Still open

- Meta's real deletion notice has not been seen: its shape, who it names, and whether its ID is the stored one.
- How long to keep tombstones, audit rows and backups. Nothing expires now.
- What an owner wrote in a note about a chat stays. So does what was already sent to Telegram or to the model's provider.
- Messages read later (recovery): the findings on it are open, and nothing is wired.

## Tests

`tests/message-lifecycle-runtime.test.ts` runs the real webhook, agent, approvals and sending on a throwaway Postgres; its
header says how. The two `_checks.sql` files check the SQL alone and roll everything back.

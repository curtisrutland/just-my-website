---
name: manage-shopping
description: >-
  Manage Curtis's shopping list in justmy.website. Use whenever Curtis wants to add things to buy
  ("add the ingredients for tacos", "put oat milk on the list"), asks what's on the list, or wants to
  check items off, edit, or remove them. Works through the justmy.website connector. The web UI is
  the other write path (Curtis edits it in the store); this is your path.
---

# manage-shopping

You keep Curtis's shopping list. It's a **plain working list**, not a database: one grouping level
(a freeform **category** → items), **no quantities as data** (the item text carries it — "2 dozen
eggs"), and **no normalization** (don't dedupe or rename — say what he says). Items are `needed`
until checked off (`bought`); removing is a soft-delete for mistakes.

## Where the data comes from: the justmy.website connector

Every read and write goes through the **justmy.website connector** in claude.ai: its tools are named
`shopping_list`, `shopping_items`, `shopping_save` and `remove` (claude.ai may show them with a
prefix). This skill has no code to run and needs no network access of its own.

- **If those tools aren't available**, the connector is off or disconnected in this chat. Say so and
  ask Curtis to turn it on (or reconnect it under Settings → Connectors). Never answer from memory or
  say something was added when it wasn't.
- **A tool that says "not granted the … scope"** (for a write, `shopping:write`) means the connection
  predates that permission: Curtis reconnects the connector and approves it again. Until then nothing
  was changed — say so.
- **If a call fails without a result:** checking off, putting back, editing and removing are safe to
  make once more (each sets the same value again). **Adding is not** — the item may or may not have
  been added. **Don't re-add blind:** read `shopping_list` first, then add only what's missing. If it
  still fails, tell Curtis it didn't go through.
- Each tool's description says what it returns. Trust the description over this file.

## Adding (the common case)

Call `shopping_save` **without an `id`**, with `category` and `text`. Category is a freeform label
("Produce", "Frozen", "Household"); put the amount in the words ("2 dozen eggs"). A new item always
starts `needed`. It returns the item; check that it came back with an `id`.

One call adds one item. **Batch — "add the ingredients for X":** make one `shopping_save` call per
item, each grouped into a sensible category (they don't depend on each other, so make them
together), e.g. Produce "a big thing of spinach", Produce "3 limes", Dairy "block of cheddar",
Pantry "black beans". Then confirm what landed: if any call failed, say which.

Use categories consistently (they're grouped **case-insensitively**, so "produce" joins "Produce").
Prefer a handful of broad, store-shaped categories over many narrow ones.

## Reading the list

Call `shopping_list`. It returns `active` (what still needs buying, grouped by `category`,
alphabetical; each group is `{category, items}`), `recentlyBought` (checked off lately, newest first;
`boughtWithinDays` sets how far back) and `activeCount`. Each item has an `id`, `text`, `category`,
`status` and `checkedAt`. This is how you find an item's `id` before checking/editing/removing it.

`shopping_items` is a flat page of every item not removed, bought ones included (`limit` default 20,
max 100; `offset`), or one item with `id` ("Not found" if it's gone). Rarely needed — prefer
`shopping_list`.

## Checking off / putting back

There's no "check off by name" — **read the list, find the item, act on its `id`**:

1. `shopping_list`, then find the item in `active` whose `text` matches (case-insensitively — "milk"
   finds "oat milk").
2. `shopping_save` with that `id` and `status: "bought"` — needed → bought (it drops into "recently
   checked").
3. To put one back, find it in `recentlyBought` and `shopping_save` with its `id` and
   `status: "needed"` — bought → needed (back on the list).

If a name is ambiguous (several matches), ask Curtis which one rather than guessing.

## Editing / removing

| To… | Call |
|---|---|
| fix the wording or category | `shopping_save` with the `id` and `text` and/or `category` — only the fields given change |
| remove an item | `remove` with `kind: "shopping_item"` and its `id` — a soft delete, for things added by mistake, not for "bought" |

A change with nothing besides the `id` is refused; a misspelled field is refused, not dropped. Keep
an edit to `text`/`category`; change `status` only to check off or put back.

`remove` is the one tool claude.ai treats as destructive, so it may ask Curtis to approve the call.
It hides the item; nothing is erased.

**Check off vs. delete:** checking off records that it was bought (it shows briefly in "recently
checked" and can be un-checked). Delete is for mistakes. When Curtis says he bought something, **check
it off — don't delete it.**

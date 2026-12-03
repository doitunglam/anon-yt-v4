# Stage 2 Series UI — Open Product Questions for the Owner

Please confirm or override these 6 short product decisions before the Red phase locks tests. Each item carries a recommendation aligned with Stage 1 Studio desk (`docs/ui-guide.md` §12) and Stage 2 core specs (`specs/changes/series/`).

1. **Where does the `Series` section sit on `/channels/$channelId`?**
   - **Options:** (A) Below `Asked for each series and episode` (current route composition order) vs (B) Directly under `ActivityZone` / above `Production plan`.
   - **Recommendation:** **(A) Keep below `Asked for each series and episode`** in `routes/channels/$channelId.tsx`. Keeps `ChannelDetailPage` and `ChannelSeriesSection` strictly decoupled (no cross-feature imports) and matches `design.md` §Frontend.

2. **Status dot-pill wording for `planStatus: "none"`:**
   - **Options:** (A) **`No plan`** (gray dot) vs (B) **`None`** (legacy label).
   - **Recommendation:** **(A) `No plan`**. Follows `RULE-explain` rung 1 (label states what is true) and pairs cleanly with the `"No plan yet"` empty state; `"None"` is ambiguous next to a series title.

3. **Does `Edit series` `Modal` stay open after Save (like `Edit channel`) or close on Save?**
   - **Options:** (A) Stay open in clean `"No changes"` state with toast in `ToastSlot` (matches `Edit channel` round-2 arbitration A) vs (B) Close automatically on Save.
   - **Recommendation:** **(A) Stay open clean**, matching `Edit channel` so all entity editors behave identically (`New series` and `Rework plan` close on submit because they are creation/trigger dialogs).

4. **Should `filledBy: "ai"` series-level custom fields be editable in `Edit series` during Stage 2?**
   - **Options:** (A) Editable by the owner with an `Agent` `ActorChip` visible in the row vs (B) Read-only until Stage 5 implements AI field filling.
   - **Recommendation:** **(A) Editable by the owner** (with `Agent` `ActorChip` showing who normally fills it). AI custom-field execution is Stage 5 (`proposal.md` Out of Scope), so keeping values editable lets owners supply or override values today without blocking planning.

5. **Show `Proposed slate` (`plan.episodes`) inside `Series plan` before approval?**
   - **Options:** (A) Show a collapsible `Proposed slate` (`Collapse` > 3 + `Details` popover for `pitch`/`demand`/`surprise`/`cost`) inside `Series plan` while `Planned episodes` stays empty until approval vs (B) Omit `plan.episodes` until approved (legacy Stage 2 UI).
   - **Recommendation:** **(A) Show `Proposed slate` inside `Series plan`**. Owners need to see the drafted episode slate before clicking `Approve plan`, while `Planned episodes` stays strictly empty until materialized (`REQ-series-005` N1, `REQ-series-014` N2).

6. **Confirm `episode`-level custom field values stay out of Stage 2 Series detail:**
   - **Options:** (A) Fill only `series`-level fields on Series detail (`series.get` returns `series`-level definitions/values per `REQ-series-002`); `episode`-level values wait for Stage 4 Episode detail vs (B) Add inline per-episode custom-field editors on Series detail now.
   - **Recommendation:** **(A) Stage 4 scope** — requires zero Stage 2 API/contract changes and keeps `SeriesDetailPage` focused on one entity (`RULE-one-view`).

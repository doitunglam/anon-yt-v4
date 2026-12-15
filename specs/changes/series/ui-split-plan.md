# Stage 2 Series UI split plan

The Series code merge and locked-test reconciliation are a separate coordinator-owned prerequisite; this spec branch changes no production or test files. Apply [guideline additions](guideline-additions.md) to shared guidance after owner confirmation of dialog save classification. Integrate D13–D15 and the Series requirement changes before implementation.

1. **Contract and test planning:** establish trusted actor and atomic field-write gate specified in guideline additions, review API error shape, extend the identity registry and shared oracles; enumerate all scenario IDs and layers from the spec and test list. Agree ownership before changing locked tests or `tests.lock`.
2. **Red:** write failing tests for every declared scenario layer, including shell navigation, list, detail, ownership, proposed slate, live states, dialog lifecycle, row rhythm and accessibility. Keep feature, shell and API test files under disjoint ownership; prove the expected failure and obtain the required lock authorization.
3. **Green:** implement shared shell Channel Select and sidebar behavior, list and creation, detail/editor/plan, and the API actor gate in coordinated disjoint areas. Reuse shared UI; no feature imports another feature. Keep episode values out until Stage 4.
4. **Verify:** run `pnpm verify` and `pnpm verify:e2e`, exercise checklist charters and stated viewports/schemes, report exceptions, and obtain deliberate owner visual baseline approval. Never run visual approval as part of this spec task.

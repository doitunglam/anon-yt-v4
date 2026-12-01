/**
 * The AI Support item shapes shared by every item page and the assistant feature.
 *
 * `shared/` is the only layer a feature may import (routes → features → shared), so the item-ref
 * shape an item page hands the assistant lives here instead of in `features/assistant-panel`.
 */

/** The four item kinds a page can ask the assistant about (REQ-ai-support-001 M1). */
export type AssistantItemKindValue = 'channel' | 'series' | 'move' | 'episode';

/** `{ kind, id, title }` — what an item page selects in the one shared panel. */
export interface AssistantItemRef {
  kind: AssistantItemKindValue;
  id: string;
  title: string;
}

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

/**
 * What one item page publishes to the layout: the item it shows, plus the request its
 * `Ask Assistant` button pre-fills into the composer (REQ-ai-support-001 M1). The request is a
 * starting point the owner edits, never a message that is sent on their behalf.
 */
export interface AssistantItemSelection extends AssistantItemRef {
  /** The prefilled composer text of this page's `Ask Assistant` button. */
  request: string;
  /** Optional owner-defined custom attribute labels (`key -> label`) for diff rows. */
  fieldLabels?: Record<string, string>;
}

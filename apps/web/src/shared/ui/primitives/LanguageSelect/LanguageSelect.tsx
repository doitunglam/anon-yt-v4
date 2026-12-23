import type { ReactNode } from 'react';
import { Select, type SelectProps } from '@mantine/core';

/** The languages a channel can publish in, English first and the rest A–Z. */
export const LANGUAGES: readonly string[] = [
  'English',
  'Arabic',
  'Bengali',
  'Chinese (Simplified)',
  'Chinese (Traditional)',
  'Czech',
  'Danish',
  'Dutch',
  'Filipino',
  'Finnish',
  'French',
  'German',
  'Greek',
  'Hebrew',
  'Hindi',
  'Hungarian',
  'Indonesian',
  'Italian',
  'Japanese',
  'Korean',
  'Malay',
  'Norwegian',
  'Polish',
  'Portuguese',
  'Romanian',
  'Russian',
  'Spanish',
  'Swedish',
  'Thai',
  'Turkish',
  'Ukrainian',
  'Vietnamese',
];

export interface LanguageSelectProps extends Omit<
  SelectProps,
  'data' | 'searchable' | 'allowDeselect' | 'nothingFoundMessage'
> {
  /** The stored language; one outside the list stays selectable so an old channel keeps its value. */
  value?: string | null;
  defaultValue?: string | null;
}

/**
 * The one language control (`RULE-choice-select`): a searchable `Select` over a fixed list. Language
 * is a choice, not free text, so the owner picks it and a typo can never reach an agent.
 */
export function LanguageSelect(props: LanguageSelectProps): ReactNode {
  const stored = props.value ?? props.defaultValue;
  const data = stored && !LANGUAGES.includes(stored) ? [stored, ...LANGUAGES] : [...LANGUAGES];
  return (
    <Select
      {...props}
      data={data}
      searchable
      allowDeselect={false}
      nothingFoundMessage="No matching language"
    />
  );
}

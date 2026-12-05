import { useRef } from 'react';
import { useForm, type UseFormReturnType } from '@mantine/form';
import type { EditorInput, EditorInputs } from '../model/channelDetailForm';

/** The Basics values the form holds: `name`, `language`, `description`. */
type Drafts = Record<string, string>;

/** What one Basics input's draft started from: the server value, and whether it compares as `lines`. */
type InputBase = Pick<EditorInput, 'base' | 'lines'>;

export function useDescriptionMetadata() {
  const form: UseFormReturnType<Drafts> = useForm<Drafts>({ initialValues: {} });
  const basesRef = useRef<Record<string, InputBase>>({});
  const initializedChannelIdRef = useRef<string | null>(null);

  const inputsOf = (): EditorInputs => {
    const values = form.values;
    const inputs: EditorInputs = {};
    for (const [key, base] of Object.entries(basesRef.current)) {
      inputs[key] = { base: base.base, draft: values[key] ?? base.base, lines: base.lines };
    }
    return inputs;
  };

  const applyInputs = (next: EditorInputs) => {
    const bases: Record<string, InputBase> = {};
    const drafts: Drafts = {};
    for (const [key, input] of Object.entries(next)) {
      bases[key] = { base: input.base, lines: input.lines };
      drafts[key] = input.draft;
    }
    basesRef.current = bases;
    form.setInitialValues(drafts);
    form.reset();
  };

  return { form, basesRef, initializedChannelIdRef, inputsOf, applyInputs };
}

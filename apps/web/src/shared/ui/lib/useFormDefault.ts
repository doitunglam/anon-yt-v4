import type { UseFormReturnType } from '@mantine/form';
import { useEffect } from 'react';

/**
 * Keeps a creation form's field on a default that may load or change after the form mounted. A
 * value the owner picked stays, and the default alone never makes the draft dirty.
 */
export function useFormDefault<Values extends object>(
  form: UseFormReturnType<Values>,
  initialValues: Values,
  field: keyof Values & string,
): void {
  const value = initialValues[field];
  useEffect(() => {
    const picked = form.isDirty(field);
    form.setInitialValues(initialValues);
    form.resetDirty(initialValues);
    if (!picked) form.setFieldValue(field, value as never);
  }, [value]);
}

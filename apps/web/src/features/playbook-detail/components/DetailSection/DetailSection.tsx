import type { ReactNode } from 'react';
import { Card, Group, Stack, Title } from '@mantine/core';
import classes from './DetailSection.module.css';

export interface DetailSectionProps {
  /** The section's heading, which also names its region (`Specification`, `Move uses`). */
  title: string;
  /** The heading's element id, referenced by `aria-labelledby`. */
  headingId: string;
  /** The in-page anchor of the section (`move-checklist`), when something links to it. */
  anchorId?: string;
  /** Controls beside the heading: an `(i)` trigger, a status pill. */
  headingAside?: ReactNode;
  /** The section's one action, at the end of the heading row (`Add move use`). */
  action?: ReactNode;
  testId?: string;
  children: ReactNode;
}

/**
 * One section card of the move detail page (`docs/ui-guide.md` §12.3): a named region with an
 * `h2`, an optional `(i)` beside it and one action at the row's end.
 *
 * The card draws its edge from the theme's border token in this module rather than through
 * Mantine's `withBorder`, so its rows are flat lines inside one surface — never a bordered card
 * nested in a card (`REQ-playbook-ui-006.N2`, ui-checklist B1).
 */
export function DetailSection({
  title,
  headingId,
  anchorId,
  headingAside,
  action,
  testId,
  children,
}: DetailSectionProps): ReactNode {
  return (
    <Card
      component="section"
      withBorder={false}
      id={anchorId}
      aria-labelledby={headingId}
      data-testid={testId}
      className={classes.section}
    >
      <Stack gap="md">
        <Group justify="space-between" align="center" wrap="nowrap" gap="sm" miw={0}>
          <Group gap={4} align="center" wrap="nowrap" miw={0}>
            <Title order={2} id={headingId}>
              {title}
            </Title>
            {headingAside}
          </Group>
          {action}
        </Group>
        {children}
      </Stack>
    </Card>
  );
}

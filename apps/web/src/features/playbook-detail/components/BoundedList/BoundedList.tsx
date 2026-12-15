import { useState, type ReactNode } from 'react';
import { Box, Button, Group, Stack } from '@mantine/core';
import { UI } from '../../../../shared/ui';
import { DETAIL_ROW_LIMIT } from '../../model/moveDetailModel';
import classes from './BoundedList.module.css';

export interface BoundedListProps<T> {
  items: ReadonlyArray<T>;
  /** Renders one row (an `li`). */
  renderItem: (item: T, index: number) => ReactNode;
  /** Rows shown at rest. @default DETAIL_ROW_LIMIT */
  limit?: number;
}

/**
 * A flat list bounded to its first rows, with `Show more` / `Show less` and never a count
 * (`REQ-playbook-ui-006.M6`, `N4`): the whole list is one column of rows in the page flow, never an
 * inner scrollbar.
 */
export function BoundedList<T>({
  items,
  renderItem,
  limit = DETAIL_ROW_LIMIT,
}: BoundedListProps<T>): ReactNode {
  const [expanded, setExpanded] = useState(false);
  const bounded = items.length > limit;
  const visible = expanded || !bounded ? items : items.slice(0, limit);

  return (
    <Stack gap="xs">
      <Box component="ul" className={classes.list}>
        {visible.map((item, index) => renderItem(item, index))}
      </Box>
      {bounded ? (
        <Group justify="flex-start">
          <Button
            type="button"
            variant="subtle"
            size="compact-sm"
            mih={{ base: 44, sm: 'auto' }}
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded ? UI.showLessButton.name : UI.showMoreButton.name}
          </Button>
        </Group>
      ) : null}
    </Stack>
  );
}

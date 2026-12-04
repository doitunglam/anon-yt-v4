import { Box, Button, Group, Menu, Stack, Text, Textarea } from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconMenu2, IconPlus, IconTrash } from '@tabler/icons-react';
import { FadeClamp, IconAction, TID, UI } from '../../../../shared/ui';

export interface CheckListTableProps {
  mode: 'checks';
  values: readonly string[];
  readOnly: boolean;
  onChange: (values: string[]) => void;
}

export function CheckListTable({ values, readOnly, onChange }: CheckListTableProps) {
  const move = (index: number, direction: -1 | 1) => {
    const next = [...values];
    const other = index + direction;
    if (other < 0 || other >= next.length) return;
    [next[index], next[other]] = [next[other]!, next[index]!];
    onChange(next);
  };
  return (
    <Stack gap="xs">
      <Text size="sm" fw={500}>
        Checks
      </Text>
      <FadeClamp mode="list" label="checks" maxHeight={240}>
        {values.map((value, index) => (
          <Group key={index} data-testid={TID.checkRow} wrap="nowrap" align="center" gap="xs">
            <Textarea
              aria-label={UI.checkInput(index + 1).name}
              value={value}
              readOnly={readOnly}
              onChange={(event) =>
                onChange(values.map((item, i) => (i === index ? event.currentTarget.value : item)))
              }
              autosize
              minRows={1}
              flex={1}
            />
            <Menu position="bottom-end" withinPortal>
              <Menu.Target>
                <IconAction label={UI.checkRowMenu(index + 1).name} disabled={readOnly}>
                  <IconMenu2 size={18} />
                </IconAction>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item
                  leftSection={<IconArrowUp size={16} />}
                  disabled={readOnly || index === 0}
                  onClick={() => move(index, -1)}
                >
                  Move up
                </Menu.Item>
                <Menu.Item
                  leftSection={<IconArrowDown size={16} />}
                  disabled={readOnly || index === values.length - 1}
                  onClick={() => move(index, 1)}
                >
                  Move down
                </Menu.Item>
                <Menu.Item
                  color="red"
                  leftSection={<IconTrash size={16} />}
                  disabled={readOnly}
                  onClick={() => onChange(values.filter((_, i) => i !== index))}
                >
                  {UI.removeCheckMenuItem.name}
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>
        ))}
      </FadeClamp>
      <Box>
        <Button
          type="button"
          variant="subtle"
          leftSection={<IconPlus size={16} />}
          disabled={readOnly}
          onClick={() => onChange([...values, ''])}
        >
          {UI.addCheckButton.name}
        </Button>
      </Box>
    </Stack>
  );
}

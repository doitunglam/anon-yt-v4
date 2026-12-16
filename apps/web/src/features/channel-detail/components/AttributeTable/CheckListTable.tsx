import type { KeyboardEvent } from 'react';
import { useRef } from 'react';
import { Box, Button, Group, Stack, Text, Textarea } from '@mantine/core';
import { DragDropContext, Draggable, Droppable, type DropResult } from '@hello-pangea/dnd';
import { DotsSixVerticalIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react';
import { IconAction, TID, UI } from '../../../../shared/ui';
import classes from './AttributeTable.module.css';
import { onGripKeyDown } from './gripKeyboard';

export interface CheckListTableProps {
  mode: 'checks';
  values: readonly string[];
  readOnly: boolean;
  onChange: (values: string[]) => void;
}

/**
 * Checks as rows (D8): drag to reorder, one inline `Remove check` icon (a single row action never
 * hides in a menu), `Add check` last.
 */
export function CheckListTable({ values, readOnly, onChange }: CheckListTableProps) {
  // Stable ids so a dragged row keeps its identity while the values array is re-ordered.
  const idsRef = useRef<string[]>([]);
  const seqRef = useRef(0);
  while (idsRef.current.length < values.length) idsRef.current.push(`check-${++seqRef.current}`);
  idsRef.current.length = values.length;
  const ids = idsRef.current;

  const handleDragEnd = ({ source, destination }: DropResult) => {
    if (!destination || destination.index === source.index) return;
    const next = [...values];
    const [moved] = next.splice(source.index, 1);
    next.splice(destination.index, 0, moved!);
    const nextIds = [...ids];
    const [movedId] = nextIds.splice(source.index, 1);
    nextIds.splice(destination.index, 0, movedId!);
    idsRef.current = nextIds;
    onChange(next);
  };

  const moveBy = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= values.length) return;
    handleDragEnd({
      source: { index, droppableId: 'check-rows' },
      destination: { index: target, droppableId: 'check-rows' },
    } as DropResult);
  };

  const remove = (index: number) => {
    idsRef.current = ids.filter((_, i) => i !== index);
    onChange(values.filter((_, i) => i !== index));
  };

  return (
    <Stack gap="xs">
      <Text size="sm" fw={500}>
        Checks
      </Text>
      <DragDropContext onDragEnd={handleDragEnd}>
        <Droppable droppableId="check-rows">
          {(dropProvided) => (
            <Stack gap="xs" ref={dropProvided.innerRef} {...dropProvided.droppableProps}>
              {values.map((value, index) => (
                <Draggable
                  key={ids[index]}
                  draggableId={ids[index]!}
                  index={index}
                  isDragDisabled={readOnly}
                >
                  {(dragProvided, dragSnapshot) => (
                    <Group
                      ref={dragProvided.innerRef}
                      {...dragProvided.draggableProps}
                      data-testid={TID.checkRow}
                      data-dragging={dragSnapshot.isDragging ? 'true' : undefined}
                      wrap="nowrap"
                      align="flex-start"
                      gap="xs"
                      className={classes.checkRow}
                    >
                      <IconAction
                        label={UI.checkDragHandle(index + 1).name}
                        variant="subtle"
                        color="gray"
                        size="sm"
                        disabled={readOnly}
                        mih={{ base: 44, sm: 36 }}
                        miw={{ base: 44, sm: 28 }}
                        className={classes.gripHandle}
                        {...({
                          ...dragProvided.dragHandleProps,
                          onKeyDown: (event: KeyboardEvent<HTMLElement>) =>
                            onGripKeyDown(event, ids[index]!, (direction) =>
                              moveBy(index, direction),
                            ),
                        } as object)}
                      >
                        <DotsSixVerticalIcon size={16} />
                      </IconAction>
                      <Textarea
                        aria-label={UI.checkInput(index + 1).name}
                        value={value}
                        readOnly={readOnly}
                        onChange={(event) =>
                          onChange(
                            values.map((item, i) =>
                              i === index ? event.currentTarget.value : item,
                            ),
                          )
                        }
                        autosize
                        minRows={1}
                        flex={1}
                        // One row, one line box (`RULE-row-rhythm`): the field's own input is exactly
                        // as tall as its sibling grip and trash icons at each breakpoint, so the row
                        // centres on one line instead of the field hanging 4px above the 44px floor.
                        classNames={{ input: classes.checkInput }}
                      />
                      <IconAction
                        label={UI.removeCheckButton(index + 1).name}
                        variant="subtle"
                        color="gray"
                        disabled={readOnly}
                        mih={{ base: 44, sm: 36 }}
                        miw={{ base: 44, sm: 36 }}
                        onClick={() => remove(index)}
                      >
                        <TrashIcon size={16} />
                      </IconAction>
                    </Group>
                  )}
                </Draggable>
              ))}
              {dropProvided.placeholder}
            </Stack>
          )}
        </Droppable>
      </DragDropContext>
      <Box>
        <Button
          type="button"
          variant="subtle"
          leftSection={<PlusIcon size={16} />}
          disabled={readOnly}
          onClick={() => onChange([...values, ''])}
        >
          {UI.addCheckButton.name}
        </Button>
      </Box>
    </Stack>
  );
}

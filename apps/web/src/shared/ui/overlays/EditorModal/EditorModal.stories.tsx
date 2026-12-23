import { useState } from 'react';
import { DragDropContext, Draggable, Droppable } from '@hello-pangea/dnd';
import {
  Alert,
  Button,
  Checkbox,
  Group,
  NumberInput,
  Paper,
  Select,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test';
import { setStoryViewport } from '../../../../test/story-viewport';
import preview from '../../../../../.storybook/preview';
import { TID, UI } from '../../lib/test-ids';
import { useToastContext } from '../../feedback/ToastProvider';
import { EditorModal, EditorModalFooter } from './EditorModal';

function Example({
  long = false,
  dirty = false,
  error = false,
  initiallyOpen = true,
  saving = false,
}: {
  long?: boolean;
  dirty?: boolean;
  error?: boolean;
  initiallyOpen?: boolean;
  saving?: boolean;
}) {
  const [opened, setOpened] = useState(initiallyOpen);
  const { addToast } = useToastContext();
  const [confirm, setConfirm] = useState(false);
  const close = () => {
    if (saving) return;
    if (dirty) setConfirm(true);
    else setOpened(false);
  };
  return (
    <>
      <Button onClick={() => setOpened(true)}>Edit channel</Button>
      <EditorModal
        opened={opened}
        onClose={close}
        title={UI.editChannelModal.name}
        closeLabel="Close editor"
      >
        <form onSubmit={(event) => event.preventDefault()}>
          <Stack>
            {Array.from({ length: long ? 20 : 1 }, (_, index) => (
              <TextInput
                key={index}
                label={index === 0 ? UI.channelNameInput.name : `Field ${index}`}
              />
            ))}
            {error && <Alert color="red">Could not save</Alert>}
            <EditorModalFooter>
              {confirm ? (
                <>
                  <Text>Discard unsaved changes?</Text>
                  <Button onClick={() => setOpened(false)}>Discard changes</Button>
                  <Button onClick={() => setConfirm(false)}>Keep editing</Button>
                </>
              ) : (
                <Group>
                  <Button onClick={close}>Cancel</Button>
                  <Button type="submit" onClick={() => addToast('error', 'Could not save')}>
                    Save changes
                  </Button>
                </Group>
              )}
            </EditorModalFooter>
          </Stack>
        </form>
      </EditorModal>
    </>
  );
}

const meta = preview.meta({ title: 'Shared/Overlays/EditorModal', component: EditorModal });
export const Short = meta.story({
  tags: ['no-visual'],
  render: () => <Example />,
  play: async () => {
    const page = within(document.body);
    const dialog = await page.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    expect(page.getAllByTestId(TID.drawerOverlay)).toHaveLength(1);
    await expect(dialog).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect(page.getByRole('button', { name: 'Edit channel' })).toBeVisible();
  },
});
export const ShortPreview = meta.story({ render: () => <Example /> });
export const Long = meta.story({
  render: () => <Example long />,
  play: async () => {
    const page = within(document.body);
    const footer = page.getByRole('button', { name: 'Save changes' }).getBoundingClientRect();
    expect(footer.bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(footer.top).toBeGreaterThanOrEqual(0);
  },
});
export const Dirty = meta.story({
  tags: ['no-visual'],
  render: () => <Example dirty />,
  play: async () => {
    const page = within(document.body);
    const backdrop = document.elementFromPoint(1, 1);
    if (!backdrop) throw new globalThis.Error('Missing backdrop');
    fireEvent.click(backdrop);
    await expect(
      page.getByRole(UI.discardChangesButton.role, { name: UI.discardChangesButton.name }),
    ).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: 'Keep editing' }));
    expect(
      page.queryByRole(UI.discardChangesButton.role, { name: UI.discardChangesButton.name }),
    ).toBeNull();
  },
});
export const Saving = meta.story({
  render: () => <Example saving />,
  play: async () => {
    const page = within(document.body);
    const backdrop = document.elementFromPoint(1, 1);
    if (!backdrop) throw new globalThis.Error('Missing backdrop');
    fireEvent.click(backdrop);
    await expect(
      page.getByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
    ).toBeVisible();
  },
});
export const Error = meta.story({ render: () => <Example error /> });

function ToastHandoffExample() {
  const [opened, setOpened] = useState(false);
  const { addToast } = useToastContext();
  return (
    <>
      <Group>
        <Button onClick={() => addToast('error', 'Could not save')}>Save changes</Button>
        <Button onClick={() => setOpened(true)}>Edit channel</Button>
      </Group>
      <EditorModal
        opened={opened}
        onClose={() => setOpened(false)}
        title={UI.editChannelModal.name}
        closeLabel="Close editor"
      >
        <TextInput label={UI.channelNameInput.name} />
      </EditorModal>
    </>
  );
}

export const ToastDuringEntrance = meta.story({
  tags: ['no-visual'],
  name: '[DR9] Toast stays in place during entrance',
  render: () => <ToastHandoffExample />,
  play: async () => {
    const page = within(document.body);
    await userEvent.click(page.getByRole('button', { name: 'Save changes' }));
    const before = page.getByTestId(TID.toastItem).getBoundingClientRect();
    fireEvent.click(page.getByRole('button', { name: 'Edit channel' }));
    await page.findByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name });
    const during = page.getByTestId(TID.toastItem).getBoundingClientRect();
    expect(Math.abs(during.x - before.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(during.y - before.y)).toBeLessThanOrEqual(1);
  },
});

export const Openable = meta.story({
  tags: ['no-visual'],
  render: () => <Example initiallyOpen={false} />,
});

export const Entrance = meta.story({
  tags: ['no-visual'],
  name: '[DR6] Focus and reopen during entrance',
  render: () => <Example initiallyOpen={false} />,
  play: async () => {
    const page = within(document.body);
    const opener = page.getByRole('button', { name: 'Edit channel' });
    fireEvent.click(opener);
    const dialog = await page.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    await userEvent.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard('{Escape}');
    fireEvent.click(opener);
    await waitFor(() =>
      expect(
        page.getAllByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
      ).toHaveLength(1),
    );
    expect(page.getAllByTestId(TID.drawerOverlay)).toHaveLength(1);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(page.queryByTestId(TID.drawerOverlay)).toBeNull());
  },
});

const layoutProbe: {
  footer: HTMLDivElement | null;
  field: HTMLInputElement | null;
  actions: HTMLDivElement | null;
} = { footer: null, field: null, actions: null };

function LayoutExample({ long = false, wrapped = false }: { long?: boolean; wrapped?: boolean }) {
  return (
    <EditorModal
      opened
      onClose={() => undefined}
      title={UI.editChannelModal.name}
      closeLabel="Close editor"
    >
      <form onSubmit={(event) => event.preventDefault()}>
        <Stack>
          {Array.from({ length: long ? 20 : 1 }, (_, index) => (
            <TextInput
              key={index}
              label={index === 0 ? UI.channelNameInput.name : `Field ${index}`}
              ref={
                index === 0
                  ? (node) => {
                      layoutProbe.field = node;
                    }
                  : undefined
              }
            />
          ))}
          <EditorModalFooter
            ref={(node) => {
              layoutProbe.footer = node;
            }}
          >
            {wrapped && <Text>Starts a new proposed version</Text>}
            <Group
              ref={(node) => {
                layoutProbe.actions = node;
              }}
            >
              <Button>Cancel</Button>
              <Button>{wrapped ? 'Start revision' : 'Save changes'}</Button>
            </Group>
          </EditorModalFooter>
        </Stack>
      </form>
    </EditorModal>
  );
}

export const FooterFlush = meta.story({
  tags: ['no-visual'],
  name: '[DR4] Long form stays above the footer',
  render: () => <LayoutExample long />,
  play: async () => {
    for (const width of [1024, 375]) {
      await setStoryViewport(width, 812);
      const dialog = await within(document.body).findByRole(UI.editChannelModal.role, {
        name: UI.editChannelModal.name,
      });
      await waitFor(() => expect(layoutProbe.footer).not.toBeNull());
      expect(
        Math.abs(
          dialog.getBoundingClientRect().bottom -
            layoutProbe.footer!.getBoundingClientRect().bottom,
        ),
      ).toBeLessThanOrEqual(1);
    }
  },
});

export const FooterGap = meta.story({
  tags: ['no-visual'],
  name: '[DR4] Short form leaves space above the footer',
  render: () => <LayoutExample />,
  play: async () => {
    await setStoryViewport(375, 812);
    await waitFor(() => expect(layoutProbe.footer).not.toBeNull());
    const footer = layoutProbe.footer!;
    const gap =
      footer.getBoundingClientRect().top - layoutProbe.field!.getBoundingClientRect().bottom;
    expect(gap).toBeGreaterThanOrEqual(
      Number.parseFloat(getComputedStyle(footer).paddingInlineStart),
    );
  },
});

export const FooterWrap = meta.story({
  tags: ['no-visual'],
  name: '[DR4] Wrapped footer actions align right',
  render: () => <LayoutExample wrapped />,
  play: async () => {
    await setStoryViewport(375, 812);
    await waitFor(() => expect(layoutProbe.actions).not.toBeNull());
    const footer = layoutProbe.footer!;
    const expectedRight =
      footer.getBoundingClientRect().right -
      Number.parseFloat(getComputedStyle(footer).paddingRight);
    expect(
      Math.abs(layoutProbe.actions!.getBoundingClientRect().right - expectedRight),
    ).toBeLessThanOrEqual(1);
  },
});

export const MotionFrames = meta.story({
  tags: ['no-visual'],
  name: '[DR5] Drawer stays opaque throughout motion',
  render: () => <Example initiallyOpen={false} />,
  play: async () => {
    await setStoryViewport(1024, 812);
    const screen = within(document.body);
    fireEvent.click(screen.getByRole('button', { name: 'Edit channel' }));
    const dialog = await screen.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    const sample = async (frames: number) => {
      const result: Array<{ opacity: string; transform: string }> = [];
      for (let frame = 0; frame < frames; frame += 1) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        if (dialog.isConnected)
          result.push({
            opacity: getComputedStyle(dialog).opacity,
            transform: getComputedStyle(dialog).transform,
          });
      }
      return result;
    };
    const entered = await sample(20);
    fireEvent.click(screen.getByRole('button', { name: 'Close editor' }));
    const exited = await sample(16);
    expect(new Set(entered.map((frame) => frame.transform)).size).toBeGreaterThan(1);
    expect(new Set(exited.map((frame) => frame.transform)).size).toBeGreaterThan(1);
    expect(
      [...entered, ...exited].map((frame) => frame.opacity).every((opacity) => opacity === '1'),
    ).toBe(true);
  },
});

export const RestingPanel = meta.story({
  tags: ['no-visual'],
  name: '[DR5] Resting panel has no transform',
  render: () => <Example initiallyOpen={false} />,
  play: async () => {
    const screen = within(document.body);
    const name = { name: UI.editChannelModal.name };
    for (const width of [1024, 375]) {
      await setStoryViewport(width, 812);
      await userEvent.click(screen.getByRole('button', { name: 'Edit channel' }));
      const dialog = await screen.findByRole(UI.editChannelModal.role, name);
      await waitFor(() => expect(getComputedStyle(dialog).transform).toBe('none'));
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole(UI.editChannelModal.role, name)).toBeNull());
    }
  },
});

function DragExample() {
  return (
    <EditorModal
      opened
      onClose={() => undefined}
      title={UI.editChannelModal.name}
      closeLabel="Close editor"
    >
      <DragDropContext onDragEnd={() => undefined}>
        <Droppable droppableId="rows">
          {(list) => (
            <Stack ref={list.innerRef} {...list.droppableProps}>
              {['First row', 'Second row'].map((row, index) => (
                <Draggable key={row} draggableId={row} index={index}>
                  {(item) => (
                    <Paper
                      ref={item.innerRef}
                      {...item.draggableProps}
                      {...item.dragHandleProps}
                      withBorder
                      p="sm"
                    >
                      {row}
                    </Paper>
                  )}
                </Draggable>
              ))}
              {list.placeholder}
            </Stack>
          )}
        </Droppable>
      </DragDropContext>
    </EditorModal>
  );
}

export const DragFollowsPointer = meta.story({
  tags: ['no-visual'],
  name: '[DR4] A dragged row follows the pointer',
  render: () => <DragExample />,
  play: async () => {
    await setStoryViewport(1024, 812);
    // A resize cancels a drag, so let the viewport change's `resize` event pass first.
    for (let frame = 0; frame < 2; frame += 1) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
    const screen = within(document.body);
    const dialog = await screen.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    await waitFor(() =>
      expect(Math.abs(dialog.getBoundingClientRect().right - window.innerWidth)).toBeLessThan(1),
    );
    const row = screen.getByRole('button', { name: 'First row' });
    const from = row.getBoundingClientRect();
    const start = { clientX: from.x + 20, clientY: from.y + 10 };
    const lift = { clientX: start.clientX, clientY: start.clientY + 10 };
    const move = { clientX: start.clientX, clientY: lift.clientY + 40 };
    fireEvent.mouseDown(row, { button: 0, ...start });
    // The first move passes the drag threshold and lifts the row; the second one drags it.
    fireEvent.mouseMove(window, lift);
    await waitFor(() => {
      // Repeated: the sensor ignores a move that arrives before its lift is committed.
      fireEvent.mouseMove(window, move);
      const dragged = row.getBoundingClientRect();
      expect(Math.abs(dragged.x - from.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(dragged.y - from.y - 40)).toBeLessThanOrEqual(1);
    });
    fireEvent.mouseUp(window, move);
  },
});

export const ToastThroughMotion = meta.story({
  tags: ['no-visual'],
  name: '[DR9] Toast stays in place through entrance and exit',
  render: () => <ToastHandoffExample />,
  play: async () => {
    await setStoryViewport(1440, 812);
    const screen = within(document.body);
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    const before = screen.getByTestId(TID.toastItem).getBoundingClientRect();
    const drift: number[] = [];
    const sample = async (frames: number) => {
      for (let frame = 0; frame < frames; frame += 1) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        const now = screen.getByTestId(TID.toastItem).getBoundingClientRect();
        drift.push(Math.max(Math.abs(now.x - before.x), Math.abs(now.y - before.y)));
      }
    };
    fireEvent.click(screen.getByRole('button', { name: 'Edit channel' }));
    await sample(40);
    fireEvent.click(screen.getByRole('button', { name: 'Close editor' }));
    await sample(30);
    expect(drift.flatMap((value, frame) => (value > 1 ? [`${frame}:${value}`] : []))).toEqual([]);
  },
});

function ToastBandExample() {
  const { addToast } = useToastContext();
  return (
    <EditorModal
      opened
      onClose={() => undefined}
      title={UI.editChannelModal.name}
      closeLabel="Close editor"
      size="xl"
    >
      <form onSubmit={(event) => event.preventDefault()}>
        <Stack gap="lg">
          <Title order={3} size="h5">
            Basics
          </Title>
          {Array.from({ length: 12 }, (_, index) => (
            <TextInput
              key={index}
              label={index === 0 ? UI.channelNameInput.name : `Field ${index}`}
            />
          ))}
          <EditorModalFooter>
            <Text size="sm" c="dimmed">
              1 unsaved change
            </Text>
            <Group gap="sm">
              <Button type="button" variant="default">
                Cancel
              </Button>
              <Button
                type="submit"
                variant="filled"
                onClick={() =>
                  addToast('error', 'Could not save changes: Database unavailable right now')
                }
              >
                Save changes
              </Button>
            </Group>
          </EditorModalFooter>
        </Stack>
      </form>
    </EditorModal>
  );
}

export const ToastBandBelowMd = meta.story({
  tags: ['no-visual'],
  name: '[DR9] Toast band below md is inset and keeps first body heading uncut',
  render: () => <ToastBandExample />,
  play: async () => {
    const screen = within(document.body);
    for (const [width, height] of [
      [375, 667],
      [768, 1024],
    ] as const) {
      await setStoryViewport(width, height);
      const dialog = await screen.findByRole(UI.editChannelModal.role, {
        name: UI.editChannelModal.name,
      });
      // Wait for entrance to settle so ToastSlot registers inside the drawer.
      await waitFor(() => expect(getComputedStyle(dialog).transform).toBe('none'));
      await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      const toast = await screen.findByTestId(TID.toastItem);
      const dialogRect = dialog.getBoundingClientRect();
      const toastRect = toast.getBoundingClientRect();
      const heading = screen.getByRole('heading', { name: 'Basics' });
      const body = heading.closest('form')!.parentElement!;
      const bodyRect = body.getBoundingClientRect();
      const headingRect = heading.getBoundingClientRect();

      expect(toastRect.left - dialogRect.left).toBeGreaterThanOrEqual(12);
      expect(dialogRect.right - toastRect.right).toBeGreaterThanOrEqual(12);
      expect(headingRect.top).toBeGreaterThanOrEqual(toastRect.bottom + 8);
      expect(headingRect.top).toBeGreaterThanOrEqual(bodyRect.top - 1);

      await userEvent.click(screen.getByRole('button', { name: UI.toastDismissButton.name }));
    }
  },
});

export const TabletStripAt768 = meta.story({
  tags: ['no-visual'],
  name: '[DR2] Right drawer at 768px leaves a 64px clickable page strip',
  render: () => <Example />,
  play: async () => {
    await setStoryViewport(768, 1024);
    const screen = within(document.body);
    const dialog = await screen.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    await waitFor(() => expect(getComputedStyle(dialog).transform).toBe('none'));
    const rect = dialog.getBoundingClientRect();
    expect(rect.left).toBeGreaterThanOrEqual(64);
    expect(Math.abs(rect.right - 768)).toBeLessThanOrEqual(1);
    const strip = document.elementFromPoint(32, 400);
    expect(strip).not.toBeNull();
    expect(dialog.contains(strip)).toBe(false);
    fireEvent.click(strip!);
    await waitFor(() =>
      expect(
        screen.queryByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
      ).toBeNull(),
    );
  },
});

export const KeyboardTabClearsFooterAt375 = meta.story({
  tags: ['no-visual'],
  name: '[DR4] Tabbing through a long form at 375px clears the sticky footer',
  render: () => <LayoutExample long />,
  play: async () => {
    await setStoryViewport(375, 667);
    const screen = within(document.body);
    const dialog = await screen.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    await waitFor(() => expect(getComputedStyle(dialog).transform).toBe('none'));
    const footer = layoutProbe.footer!;
    const body = footer.closest('form')!.parentElement!;
    const scrollPadBottom = Number.parseFloat(getComputedStyle(body).scrollPaddingBottom) || 0;
    expect(scrollPadBottom).toBeGreaterThanOrEqual(48);

    const firstInput = screen.getByLabelText(UI.channelNameInput.name);
    firstInput.focus();
    for (let step = 0; step < 19; step += 1) {
      await userEvent.tab();
      const active = document.activeElement as HTMLElement | null;
      if (active && active.tagName === 'INPUT') {
        const activeRect = active.getBoundingClientRect();
        const footerRect = footer.getBoundingClientRect();
        expect(activeRect.bottom).toBeLessThanOrEqual(footerRect.top + 1);
      }
    }
  },
});

function MobileTouchExample() {
  return (
    <EditorModal
      opened
      onClose={() => undefined}
      title="Mobile touch form"
      closeLabel="Close mobile form"
      size="md"
    >
      <form onSubmit={(event) => event.preventDefault()}>
        <Stack gap="md">
          <TextInput label="Intent" />
          <Select label="Evidence" data={['Magnitude', 'Comparison']} defaultValue="Magnitude" />
          <NumberInput label="Episode count" defaultValue={5} min={1} max={20} />
          <Checkbox.Group label="Material kinds" defaultValue={['figure']}>
            <Group gap="lg" mt="xs">
              <Checkbox value="figure" label="figure" />
              <Checkbox value="headline" label="headline" />
            </Group>
          </Checkbox.Group>
          <Button type="button" variant="subtle">
            Add check
          </Button>
          <EditorModalFooter>
            <Group gap="sm">
              <Button type="button" variant="default">
                Cancel
              </Button>
              <Button type="submit" variant="filled">
                Save
              </Button>
            </Group>
          </EditorModalFooter>
        </Stack>
      </form>
    </EditorModal>
  );
}

export const MobileTouchTargetsInDrawers = meta.story({
  tags: ['no-visual'],
  name: '[UIC-B7] Inputs, buttons, checkboxes and number inputs clear 44px below sm',
  render: () => <MobileTouchExample />,
  play: async () => {
    await setStoryViewport(375, 667);
    const screen = within(document.body);
    const dialog = await screen.findByRole('dialog', { name: 'Mobile touch form' });
    await waitFor(() => expect(getComputedStyle(dialog).transform).toBe('none'));

    for (const control of [
      screen.getByLabelText('Intent'),
      screen.getByRole('combobox', { name: 'Evidence' }),
      screen.getByLabelText('Episode count'),
    ]) {
      const rect = control.getBoundingClientRect();
      expect(rect.height).toBeGreaterThanOrEqual(44);
    }

    for (const name of ['Add check', 'Cancel', 'Save']) {
      const rect = screen.getByRole('button', { name }).getBoundingClientRect();
      expect(rect.height).toBeGreaterThanOrEqual(44);
      expect(rect.width).toBeGreaterThanOrEqual(44);
    }

    // No tiny NumberInput stepper buttons visible below sm.
    const visibleButtons = within(dialog)
      .getAllByRole('button')
      .filter((btn) => {
        const r = btn.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
    for (const btn of visibleButtons) {
      const r = btn.getBoundingClientRect();
      expect(r.width).toBeGreaterThanOrEqual(43.5);
      expect(r.height).toBeGreaterThanOrEqual(43.5);
    }

    // Checkboxes have >= 44px touch target on their clickable body/label.
    const checkboxes = within(dialog).getAllByRole('checkbox');
    expect(checkboxes.length).toBeGreaterThan(0);
    for (const checkbox of checkboxes) {
      const body = checkbox.parentElement?.parentElement;
      expect(body).not.toBeNull();
      const r = body!.getBoundingClientRect();
      expect(r.height).toBeGreaterThanOrEqual(44);
      expect(r.width).toBeGreaterThanOrEqual(44);
    }
  },
});

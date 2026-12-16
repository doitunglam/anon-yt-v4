import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import {
  Box,
  Combobox,
  InputBase,
  OptionsDropdown,
  Skeleton,
  useCombobox,
  type ComboboxStore,
} from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import type { ChannelSummary } from '@aio/contract';
import { useApi } from '../../../../shared/api';
import { useCloseOnOutsidePress } from '../../../../shared/ui';
import {
  CHANNEL_SWITCHER_NAME,
  CHANNEL_SWITCHER_PLACEHOLDER,
  storeChannelChoice,
} from '../../model/channelChoice';
import classes from './ChannelSwitcher.module.css';

export interface ChannelSwitcherProps {
  /** The channel the header shows: the route's, else the restored pick (`REQ-channel-026.S11`). */
  currentChannelId: string | null;
  /** Where a pick goes (`REQ-channel-026.S10`); the shell maps it through `channelHrefFor`. */
  onSelectChannel: (channelId: string) => void;
}

/**
 * The searchable channel dropdown in the `AppShell` header, right of the brand (`REQ-channel-026`
 * S9/S10, D15, `docs/ui-guide.md` §5 & §12.6).
 *
 * Mantine `Combobox` primitives (`RULE-mantine-only`) laid out like a searchable `Select` (Mantine's
 * own `OptionsDropdown`, check icon and chevron; the theme's `Select` size and no-transition hover),
 * fed by `orpc.channels.list` (`RULE-orpc-query`): typing filters, arrows move the highlight,
 * `Enter` picks it and `Escape` closes the list.
 *
 * It is not a stock `Select` because `Select` updates its keyboard highlight index in zero-delay
 * tasks when the list opens and closes. A key that arrives between those tasks (machine-speed
 * input on a busy page) found an option highlighted but the index at -1, so `Enter` was ignored.
 * Here the index changes in the same event as the highlight, so `Enter` always picks what is
 * highlighted (`REQ-channel-026.S12`).
 *
 * A skeleton holds its place while the channel list loads. Once loaded, the switcher supports
 * keyboard operation (`REQ-channel-026.S12`) and is disabled for an empty list or failed read
 * (`REQ-channel-026.S13`).
 *
 * A pick is persisted before it navigates, so reloading the page it opened restores it
 * (`REQ-channel-026.S11`).
 */
export function ChannelSwitcher({
  currentChannelId,
  onSelectChannel,
}: ChannelSwitcherProps): ReactNode {
  const { orpc } = useApi();
  const channelsQuery = useQuery(orpc.channels.list.queryOptions());
  const channels: ReadonlyArray<ChannelSummary> = channelsQuery.data ?? [];

  if (channelsQuery.isPending) {
    return (
      <Box className={classes.frame}>
        <Skeleton className={classes.skeleton} radius="md" aria-hidden />
      </Box>
    );
  }

  return (
    <Box className={classes.frame}>
      <ChannelCombobox
        channels={channels}
        currentChannelId={currentChannelId}
        onSelectChannel={onSelectChannel}
      />
    </Box>
  );
}

interface ChannelComboboxProps extends ChannelSwitcherProps {
  channels: ReadonlyArray<ChannelSummary>;
}

function ChannelCombobox({
  channels,
  currentChannelId,
  onSelectChannel,
}: ChannelComboboxProps): ReactNode {
  const data = channels.map((channel) => ({ value: channel.id, label: channel.name }));
  const currentLabel = data.find((option) => option.value === currentChannelId)?.label ?? '';
  const disabled = data.length === 0;

  // The input shows the current channel's name until the owner types; a new current channel (a
  // pick, a route change, a rename) replaces whatever was typed.
  const [search, setSearch] = useState(currentLabel);
  const [shownLabel, setShownLabel] = useState(currentLabel);
  if (shownLabel !== currentLabel) {
    setShownLabel(currentLabel);
    setSearch(currentLabel);
  }

  const inputRef = useRef<HTMLInputElement>(null);
  const escapePressedRef = useRef(false);
  const dropdownMarker = `channel-switcher-dropdown-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const combobox = useCombobox({
    // Every highlight-index change happens synchronously with the event that causes it: no
    // zero-delay task can land between a highlight and the `Enter` that picks it.
    onDropdownOpen: () => {
      const activeIndex = data.findIndex((option) => option.value === currentChannelId);
      // Typing filters the list after this render, so the index of the current channel is only
      // meaningful while the whole list shows its name.
      if (activeIndex !== -1 && search === currentLabel) {
        combobox.updateSelectedOptionIndex(activeIndex, { scrollIntoView: true });
      }
    },
    onDropdownClose: () => combobox.resetSelectedOption(),
  });

  return (
    <Combobox
      store={combobox}
      keepMounted={false}
      width={280}
      position="bottom-start"
      onOptionSubmit={(value) => {
        const label = data.find((option) => option.value === value)?.label ?? '';
        setSearch(label);
        combobox.closeDropdown();
        if (value === currentChannelId) return;
        storeChannelChoice(value);
        onSelectChannel(value);
      }}
      classNames={{ dropdown: dropdownMarker }}
      onClose={() => {
        if (!escapePressedRef.current) setSearch(currentLabel);
        escapePressedRef.current = false;
      }}
    >
      <ChannelDropdownGuards
        combobox={combobox}
        inputRef={inputRef}
        dropdownMarker={dropdownMarker}
        escapePressedRef={escapePressedRef}
        onResetSearch={() => setSearch(currentLabel)}
      />
      <Combobox.Target targetType="input" withExpandedAttribute autoComplete="off">
        <InputBase
          ref={inputRef}
          size="sm"
          value={search}
          placeholder={CHANNEL_SWITCHER_PLACEHOLDER}
          aria-label={CHANNEL_SWITCHER_NAME}
          disabled={disabled}
          classNames={{ input: classes.input }}
          rightSection={<Combobox.Chevron />}
          rightSectionPointerEvents="none"
          onChange={(event) => {
            setSearch(event.currentTarget.value);
            combobox.openDropdown();
            // After opening: the typed text filters the list, so nothing is highlighted yet.
            combobox.resetSelectedOption();
          }}
          // Focus alone never opens the list: the owner reaches the control with `Tab` and opens
          // it by typing, an arrow key or a tap (`REQ-channel-026.S12`).
          // Mantine reads the options synchronously in its arrow-key handler. Mount them first
          // so a closed dropdown can highlight an option in that same key event.
          onKeyDown={(event) => {
            if (
              !combobox.dropdownOpened &&
              (event.code === 'ArrowDown' || event.code === 'ArrowUp')
            ) {
              flushSync(() => combobox.openDropdown());
            }
          }}
          onClick={() => combobox.openDropdown()}
        />
      </Combobox.Target>
      {/* `Select`'s own options list, with `Select`'s defaults for the props it requires. */}
      <OptionsDropdown
        data={data}
        filter={undefined}
        limit={undefined}
        withScrollArea
        maxDropdownHeight={undefined}
        unstyled={undefined}
        labelId={undefined}
        scrollAreaProps={undefined}
        search={search}
        // The input holding the current channel's name shows every channel, not just that one.
        filterOptions={search !== currentLabel}
        value={currentChannelId}
        hidden={disabled}
        withCheckIcon
        checkIconPosition="left"
        nothingFoundMessage="No channel by that name"
        aria-label={CHANNEL_SWITCHER_NAME}
      />
    </Combobox>
  );
}

interface ChannelDropdownGuardsProps {
  combobox: ComboboxStore;
  inputRef: RefObject<HTMLInputElement | null>;
  dropdownMarker: string;
  escapePressedRef: RefObject<boolean>;
  onResetSearch: () => void;
}

function ChannelDropdownGuards({
  combobox,
  inputRef,
  dropdownMarker,
  escapePressedRef,
  onResetSearch,
}: ChannelDropdownGuardsProps): null {
  const getDropdown = () => document.querySelector<HTMLElement>(`.${dropdownMarker}`);

  useCloseOnOutsidePress({
    opened: combobox.dropdownOpened,
    onClose: () => {
      combobox.closeDropdown();
      onResetSearch();
    },
    regions: [inputRef, getDropdown],
    closeOnEscape: false,
  });

  useEffect(() => {
    if (!combobox.dropdownOpened) return undefined;
    escapePressedRef.current = false;
    const onEscapeCapture = (event: KeyboardEvent) => {
      if (event.key === 'Escape') escapePressedRef.current = true;
    };
    const onPointerReset = () => {
      escapePressedRef.current = false;
    };
    const dropdown = getDropdown();
    const keepInputFocus = (event: MouseEvent) => event.preventDefault();
    document.addEventListener('keydown', onEscapeCapture, true);
    document.addEventListener('pointerdown', onPointerReset, true);
    dropdown?.addEventListener('mousedown', keepInputFocus);
    return () => {
      document.removeEventListener('keydown', onEscapeCapture, true);
      document.removeEventListener('pointerdown', onPointerReset, true);
      dropdown?.removeEventListener('mousedown', keepInputFocus);
    };
  }, [combobox.dropdownOpened, dropdownMarker, escapePressedRef]);

  return null;
}

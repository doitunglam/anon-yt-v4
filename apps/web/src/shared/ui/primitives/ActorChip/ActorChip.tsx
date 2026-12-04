import type { ReactNode } from 'react';
import {
  Box,
  polymorphicFactory,
  useProps,
  useStyles,
  type BoxProps,
  type ElementProps,
  type PolymorphicFactory,
  type StylesApiProps,
} from '@mantine/core';
import { useHover, useMergedRef } from '@mantine/hooks';
import { IconRobot, IconUser } from '@tabler/icons-react';
import { TID } from '../../lib/test-ids';
import classes from './ActorChip.module.css';

/** The selectors a caller may target with `classNames` / `styles`. */
export type ActorChipStylesNames = 'root' | 'avatar' | 'label';

/** Who signs off on an output (`docs/ui-guide.md` §12.4). */
export type Actor = 'you' | 'agent';

export interface ActorChipProps
  extends BoxProps, StylesApiProps<ActorChipFactory>, ElementProps<'span'> {
  /** The actor the marker stands for: `you` (`IconUser`) or `agent` (`IconRobot`). */
  actor: Actor;
  /** Accessible name override; defaults to `You` / `Agent`. */
  children?: ReactNode;
}

export type ActorChipFactory = PolymorphicFactory<{
  props: ActorChipProps;
  defaultRef: HTMLSpanElement;
  defaultComponent: 'span';
  stylesNames: ActorChipStylesNames;
}>;

const ACTOR_LABELS: Record<Actor, string> = {
  you: 'You',
  agent: 'Agent',
};

const defaultProps = {} satisfies Partial<ActorChipProps>;

/**
 * The actor marker (`RULE-token-forms`, D5): icon only (`IconUser` for `You`, `IconRobot` for
 * `Agent`) with the accessible name on the root element and no visible text pill.
 */
export const ActorChip = polymorphicFactory<ActorChipFactory>((_props) => {
  const props = useProps('ActorChip', defaultProps, _props);
  const {
    actor,
    children,
    classNames,
    className,
    style,
    styles,
    unstyled,
    vars,
    attributes,
    mih,
    miw,
    mod,
    ref,
    ...otherProps
  } = props;

  const component = (props as { component?: React.ElementType }).component;
  const { ref: hoverRef, hovered } = useHover<HTMLElement>();
  const mergedRef = useMergedRef(hoverRef, ref);

  const getStyles = useStyles<ActorChipFactory>({
    name: 'ActorChip',
    classes,
    props,
    className,
    style,
    classNames,
    styles,
    unstyled,
    vars,
    attributes,
    rootSelector: 'root',
  });

  const label = typeof children === 'string' && children.trim().length > 0 ? children : ACTOR_LABELS[actor];
  const interactive = component === 'button';
  const Element = (component ?? 'span') as 'span';

  return (
    <Box
      component={Element}
      ref={mergedRef}
      {...getStyles('root', { focusable: interactive })}
      mod={interactive ? [{ hovered }, mod] : mod}
      mih={mih ?? (interactive ? { base: 44, sm: 26 } : undefined)}
      miw={miw ?? (interactive ? { base: 44, sm: 26 } : undefined)}
      aria-label={label}
      role={interactive ? undefined : 'img'}
      {...otherProps}
      data-testid={TID.actorChip}
      data-actor={actor}
      data-interactive={interactive ? '' : undefined}
    >
      {actor === 'you' ? (
        <IconUser size={16} stroke={1.75} aria-hidden="true" data-testid={TID.actorUserIcon} />
      ) : (
        <IconRobot size={16} stroke={1.75} aria-hidden="true" data-testid={TID.actorRobotIcon} />
      )}
    </Box>
  );
});

ActorChip.displayName = 'ActorChip';
ActorChip.classes = classes;

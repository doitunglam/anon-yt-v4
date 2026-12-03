import type { ReactNode } from 'react';
import {
  Avatar,
  Box,
  Text,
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
  /** The actor the chip stands for: `you` (filled ink avatar) or `agent` (outlined avatar). */
  actor: Actor;
  /** The visible label; defaults to `You` / `Agent`. */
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
 * The actor token (`RULE-token-forms`, docs/ui-guide.md §12.4): one round chip, one actor.
 *
 * `You` carries a filled ink avatar and `Agent` an outlined neutral one, so who signs off is a
 * person/agent shape rather than another colour pill. It is polymorphic: the default `<span>` is a
 * static chip in a read-only table or legend, while an output row passes `component="button"` and
 * an `onClick` (wrapped in the row's consequence `Tooltip`) to make it a real toggle. The button
 * form answers the pointer (`RULE-hover-feedback`), takes the 44px mobile floor below `sm` and wears
 * the theme's shared `:focus-visible` ring. The avatar fills are set on Mantine's `placeholder` part
 * (which paints over the root), so `You` reads as filled ink in both schemes.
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

  // `component` is the polymorphic wrapper's own prop: the factory's inner props type does not
  // carry it, so it is read here rather than destructured from the typed props.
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

  const label = children ?? ACTOR_LABELS[actor];
  const interactive = component === 'button';
  const Element = (component ?? 'span') as 'span';

  return (
    <Box
      component={Element}
      ref={mergedRef}
      {...getStyles('root', { focusable: interactive })}
      mod={interactive ? [{ hovered }, mod] : mod}
      mih={mih ?? (interactive ? { base: 44, sm: 26 } : undefined)}
      miw={miw ?? (interactive ? { base: 44, sm: 'auto' } : undefined)}
      {...otherProps}
      data-testid={TID.actorChip}
      data-actor={actor}
      data-interactive={interactive ? '' : undefined}
    >
      <Avatar
        size={20}
        radius="xl"
        variant={actor === 'you' ? 'filled' : 'outline'}
        color={actor === 'you' ? 'dark' : 'gray'}
        {...getStyles('avatar')}
        classNames={{ placeholder: actor === 'you' ? classes.youInk : classes.agentInk }}
        aria-hidden
      >
        {actor === 'you' ? (
          <IconUser size={12} stroke={2} />
        ) : (
          <IconRobot size={12} stroke={1.75} />
        )}
      </Avatar>
      <Text component="span" size="sm" fw={500} {...getStyles('label')}>
        {label}
      </Text>
    </Box>
  );
});

ActorChip.displayName = 'ActorChip';
ActorChip.classes = classes;

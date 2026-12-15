import type { ReactNode } from 'react';
import {
  Group,
  Text,
  factory,
  useProps,
  useStyles,
  type Factory,
  type GroupProps,
  type StylesApiProps,
} from '@mantine/core';
import type { Icon as PhosphorIcon } from '@phosphor-icons/react';
import { TID } from '../../lib/test-ids';
import classes from './CategoryText.module.css';

/** The selectors a caller may target with `classNames` / `styles`. */
export type CategoryTextStylesNames = 'root' | 'icon' | 'label';

export interface CategoryTextProps
  extends
    Omit<GroupProps, 'children' | 'classNames' | 'styles' | 'vars' | 'unstyled' | 'attributes'>,
    StylesApiProps<CategoryTextFactory> {
  /** The Phosphor icon that names the category's kind. */
  icon: PhosphorIcon;
  /** The category word(s), in sentence case (`Finance niche`, `Voice-over`). */
  children: ReactNode;
}

export type CategoryTextFactory = Factory<{
  props: CategoryTextProps;
  ref: HTMLDivElement;
  stylesNames: CategoryTextStylesNames;
}>;

const defaultProps = {
  gap: 'xs',
  wrap: 'nowrap',
  align: 'flex-start',
} satisfies Partial<CategoryTextProps>;

/**
 * The category token (`RULE-token-forms`, docs/ui-guide.md §12.4): a Phosphor icon and a plain,
 * dimmed word. It never takes a fill or a border, because a category is not a status and never
 * shares the status pill's form (`CategoryText` vs `EntityStatusBadge`).
 *
 * The icon sits on the label's first line box (`RULE-align`): the 18px icon is centred on that line,
 * so `Finance niche` reads as one line rather than an icon floating above a word, and a label that
 * wraps keeps its icon beside its first line instead of the block's middle.
 */
export const CategoryText = factory<CategoryTextFactory>((_props) => {
  const props = useProps('CategoryText', defaultProps, _props);
  const {
    icon: Icon,
    children,
    classNames,
    className,
    style,
    styles,
    unstyled,
    vars,
    attributes,
    ref,
    ...groupProps
  } = props;

  const getStyles = useStyles<CategoryTextFactory>({
    name: 'CategoryText',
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

  return (
    <Group {...getStyles('root')} ref={ref} {...groupProps} data-testid={TID.categoryText}>
      <Icon size={18} aria-hidden {...getStyles('icon')} />
      <Text component="span" size="sm" c="dimmed" {...getStyles('label')}>
        {children}
      </Text>
    </Group>
  );
});

CategoryText.displayName = 'CategoryText';
CategoryText.classes = classes;

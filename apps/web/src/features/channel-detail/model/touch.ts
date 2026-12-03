import styles from '../components/channelDetail.module.css';

/**
 * Touch-target floor for the detail page below `sm` (RULE-responsive, ui-checklist B7): controls the
 * owner taps are at least 44px tall on a phone and return to their Mantine size above it.
 *
 * A Mantine button root takes `mih`; an input needs the height on the control element, which is what
 * `TOUCH_INPUT` (its `classNames.input`) does.
 */
export const TOUCH = { mih: { base: 44, sm: 'auto' } } as const;

export const TOUCH_INPUT = { classNames: { input: styles.touchInput } } as const;

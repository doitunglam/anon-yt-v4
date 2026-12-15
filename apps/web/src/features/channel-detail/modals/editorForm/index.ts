import styles from './editorForm.module.css';

/**
 * The editor form chrome every channel-detail editor `Modal` shares: the `modalForm` focus scroll
 * margin, the save bar's `dirtyDot`, and its `tabularNums` count. Import it through this index, and
 * read a class from `EDITOR_FORM` rather than reaching into the stylesheet.
 */
export const EDITOR_FORM = {
  /** `className` for the `<form>` inside `EditorModal`: keeps focused controls in view. */
  form: styles.modalForm,
  /** The save bar's cobalt changed-marker beside `N unsaved changes`. */
  dirtyDot: styles.dirtyDot,
  /** Tabular digits for the unsaved-change count. */
  tabularNums: styles.tabularNums,
} as const;

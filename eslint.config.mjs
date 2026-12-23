import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

/**
 * Styling guardrails for `apps/web` (docs/ui-guide.md §5, RULE-mantine-only and
 * RULE-theme-tokens): components use Mantine style props and CSS variables, never colour literals,
 * and every interactive element is a native control rather than a clickable container.
 */

/** Colour literals no component may hard-code: hex, `rgb()`/`rgba()` and `hsl()`/`hsla()`. */
const COLOR_LITERAL = String.raw`/#[0-9a-fA-F]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\(/`;

/** A stylesheet import that is not a `*.module.css` (docs/ui-guide.md §5 rule 3). */
const GLOBAL_STYLESHEET_IMPORT = String.raw`/(?<!\.module)\.css$/`;

/** Any icon library other than Phosphor (RULE-icons): Tabler, Lucide, react-icons, Heroicons, Feather, FontAwesome, MUI. */
const NON_PHOSPHOR_ICON_IMPORT = String.raw`/^(@tabler\/icons|lucide-react|react-icons|@heroicons\/|react-feather|@fortawesome\/|@mui\/icons-material)/`;

const colorLiteralRules = [
  {
    selector: `Literal[value=${COLOR_LITERAL}]`,
    message:
      'No colour literals in components. Use Mantine colour props or var(--mantine-color-*) from shared/ui/theme.ts (docs/ui-guide.md §5 rule 4).',
  },
  {
    selector: `TemplateElement[value.raw=${COLOR_LITERAL}]`,
    message:
      'No colour literals in components. Use Mantine colour props or var(--mantine-color-*) from shared/ui/theme.ts (docs/ui-guide.md §5 rule 4).',
  },
];

const NO_BREADCRUMBS = {
  name: '@mantine/core',
  importNames: ['Breadcrumbs'],
  message:
    'No Breadcrumbs (P2-R2): pages use the EntityHeader and the sidebar channel switcher / Series row for navigation context.',
};

const CONTAINER_WITH_CLICK =
  'JSXOpeningElement[name.name=/^(div|span|section|article|li|ul|ol|main|header|footer|p|h[1-6])$/] > JSXAttribute[name.name="onClick"]';

/** Failure-toast wording rule (docs/ui-guide.md §6, AGENTS.md): `Could not <verb> <object>`. */
const TOAST_ERROR_PREFIX_PATTERN = String.raw`/^Could not [a-z]+ [a-z][a-z0-9 -]*$/`;
const TOAST_ERROR_WORDING_MESSAGE =
  'Failure toast prefixes must use `Could not <verb> <object>` (docs/ui-guide.md §6).';

const toastErrorWordingRules = [
  {
    selector: `Property[key.name="errorPrefix"] > Literal[value!=${TOAST_ERROR_PREFIX_PATTERN}]`,
    message: TOAST_ERROR_WORDING_MESSAGE,
  },
  {
    selector: `Property[key.name="errorPrefix"] > TemplateLiteral[expressions.length=0][quasis.0.value.cooked!=${TOAST_ERROR_PREFIX_PATTERN}]`,
    message: TOAST_ERROR_WORDING_MESSAGE,
  },
  ...['callee.name', 'callee.property.name'].flatMap((callee) => [
    {
      selector: `CallExpression[${callee}="reportError"][arguments.length<2]`,
      message: TOAST_ERROR_WORDING_MESSAGE,
    },
    {
      selector: `CallExpression[${callee}="reportError"][arguments.1.type="Literal"][arguments.1.value!=${TOAST_ERROR_PREFIX_PATTERN}]`,
      message: TOAST_ERROR_WORDING_MESSAGE,
    },
    {
      selector: `CallExpression[${callee}="reportError"][arguments.1.type="TemplateLiteral"][arguments.1.expressions.length=0][arguments.1.quasis.0.value.cooked!=${TOAST_ERROR_PREFIX_PATTERN}]`,
      message: TOAST_ERROR_WORDING_MESSAGE,
    },
  ]),
];

/** Page and card errors read like the toasts: `Could not <verb> <object>: <reason>`. */
const OLD_PAGE_ERROR_WORDING = String.raw`/Failed to [a-z]|(Load|Cancel|Decision) failed/`;
const pageErrorWordingRules = ['JSXText[value', 'Literal[value', 'TemplateElement[value.raw'].map(
  (node) => ({
    selector: `${node}=${OLD_PAGE_ERROR_WORDING}]`,
    message: 'Page errors read `Could not <verb> <object>: <reason>` (docs/ui-guide.md §6).',
  }),
);

const webUiBaseRules = [
  ...colorLiteralRules,
  ...toastErrorWordingRules,
  ...pageErrorWordingRules,
  {
    selector:
      ':matches(JSXOpeningElement[name.name="Drawer"], JSXOpeningElement[name.object.name="Drawer"]) > JSXAttribute[name.name="transitionProps"] Property[key.name="duration"][value.value=0]',
    message: 'Drawer motion uses the shared transition; do not disable it.',
  },
  {
    selector: CONTAINER_WITH_CLICK,
    message:
      'No click handler on a container element. Use a Mantine interactive component (Button, ActionIcon, Anchor, NavLink, UnstyledButton) so keyboard and focus work (docs/ui-guide.md §6 Accessibility).',
  },
  {
    selector: `ImportDeclaration[source.value=${NON_PHOSPHOR_ICON_IMPORT}]`,
    message:
      'Icons come only from @phosphor-icons/react (https://phosphoricons.com, RULE-icons, docs/ui-guide.md §5 rule 5).',
  },
  {
    selector:
      'ImportDeclaration[source.value="@phosphor-icons/react"] > ImportSpecifier[imported.name!=/Icon$|^IconContext$|^IconBase$/]',
    message:
      'Import the Icon-suffixed Phosphor name (PlusIcon, not Plus); the bare names are deprecated aliases (RULE-icons).',
  },
  {
    selector: `ImportDeclaration[source.value=${GLOBAL_STYLESHEET_IMPORT}]`,
    message:
      'No global stylesheet import. Only main.tsx and .storybook/preview.tsx load Mantine styles; layout belongs in Mantine props or a *.module.css (docs/ui-guide.md §5 rule 3).',
  },
];

/** Rules from the owner's UI review of 2026-12-22 (AGENTS.md 34–40). */
const ownerReviewRules = [
  {
    selector:
      'JSXOpeningElement[name.name=/^(TextInput|Textarea|Autocomplete)$/] > JSXAttribute[name.name="label"] :matches(Literal[value=/^Language$/], Identifier[name=/LanguageInput$/])',
    message:
      'Language is a choice, not free text: use LanguageSelect from shared/ui (RULE-choice-select).',
  },
  {
    selector:
      'JSXElement[openingElement.name.name="Title"] > JSXExpressionContainer > :matches(Identifier[name=/^(id|runId|.+Id)$/], MemberExpression[property.name=/^(id|runId|.+Id)$/])',
    message:
      'A raw id is never a title: use the entity name or jobTitle() from shared/ui (RULE-human-titles).',
  },
];

const ROOT_ONLY_ASSISTANT = {
  selector: 'JSXOpeningElement[name.name=/^(AssistantPanel|AskAssistantButton)$/]',
  message:
    'The assistant is one shared layer: only routes/__root.tsx renders its button and panel (RULE-assistant-layer).',
};

const mantineFullRules = [
  {
    selector:
      'JSXOpeningElement[name.name=/^(div|span|p|button|input|textarea|select|ul|ol|li|table|h[1-6]|a)$/]',
    message:
      'Use Mantine components (Box, Stack, Group, Text, Title, Button, ActionIcon, Anchor, List, Table, TextInput, Select) instead of raw HTML elements; <form> stays allowed (docs/ui-guide.md "Use the whole library").',
  },
  {
    selector: 'JSXAttribute[name.name="style"]',
    message:
      'No inline style={{}} prop on DOM elements or components. Use Mantine style props, Styles API (classNames/styles), or *.module.css (docs/ui-guide.md "Use the whole library").',
  },
];

/**
 * A drawer mounts a frame after it is opened, so a test that reads a dialog with `getByRole` passes
 * or fails on timing: await it with `findByRole`. Matches a `'dialog'` literal and the registered
 * dialog identities (`UI.…Modal.role`, `UI.…Drawer.role`, also the `(name)` factory form).
 */
const SYNC_DIALOG_QUERY = [
  'arguments.0.value=/^(alert)?dialog$/',
  'arguments.0.property.name="role"][arguments.0.object.property.name=/(Modal|Drawer|Dialog)$/i',
  'arguments.0.property.name="role"][arguments.0.object.name=/(Modal|Drawer|Dialog)$/i',
  'arguments.0.property.name="role"][arguments.0.object.callee.property.name=/(Modal|Drawer|Dialog)$/i',
].flatMap((dialog) =>
  ['callee.name', 'callee.property.name'].map((callee) => ({
    selector: `CallExpression[${callee}=/^get(All)?ByRole$/][${dialog}]`,
    message:
      'Await a dialog with findByRole: it mounts a frame after it opens. To check one is still open, assert on the element you already hold.',
  })),
);

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/.turbo/**',
      '**/coverage/**',
      '**/storybook-static/**',
      // BackstopJS generated output (bitmaps, reports, engine bundles): gitignored, never linted.
      '**/backstop_data/**',
      '**/.stryker-tmp/**',
      '**/reports/**',
      '**/.tanstack/**',
      '**/playwright-report/**',
      '**/test-results/**',
      '**/blob-report/**',
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    // docs/ui-guide.md §5 rules 1, 3 and 4, plus §6 Accessibility: no colour literals, no click
    // handler on a plain container, no global stylesheet import outside the two entry points.
    files: ['apps/web/src/**/*.{ts,tsx}', 'apps/web/.storybook/**/*.{ts,tsx}'],
    ignores: [
      'apps/web/src/main.tsx',
      'apps/web/.storybook/preview.tsx',
      // Pre-Mantine Stage 3 Playbook Remotion video composition uses video-frame colour literals.
      'apps/web/src/features/playbook-detail/components/MovePreviewPlayer/MovePreviewComposition.tsx',
    ],
    rules: {
      'no-restricted-syntax': ['error', ...webUiBaseRules],
    },
  },
  {
    // P2-R2: Studio desk pages carry no breadcrumb trail; the EntityHeader and the sidebar
    // (channel switcher, Series row) are the only navigation context.
    files: ['apps/web/src/**/*.{ts,tsx}', 'apps/web/.storybook/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { paths: [NO_BREADCRUMBS] }],
    },
  },
  {
    // RULE-toast-place: the shared toast provider is the only toast host, so no page can open a
    // second notification region in another corner. Features call useActionToast.
    files: ['apps/web/src/**/*.{ts,tsx}', 'apps/web/.storybook/**/*.{ts,tsx}'],
    ignores: [
      'apps/web/src/shared/ui/feedback/**',
      'apps/web/src/**/*.test.tsx',
      'apps/web/src/test/**',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            NO_BREADCRUMBS,
            {
              name: '@mantine/notifications',
              message:
                'Only shared/ui/feedback hosts toasts (RULE-toast-place); use useActionToast from shared/ui.',
            },
          ],
        },
      ],
    },
  },
  {
    // All application drawers and modals use the shared layer implementations.
    files: ['apps/web/src/**/*.{ts,tsx}'],
    ignores: ['apps/web/src/shared/ui/**', 'apps/web/src/**/*.test.tsx', 'apps/web/src/test/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            NO_BREADCRUMBS,
            { name: '@mantine/notifications', message: 'Use the shared toast provider.' },
            {
              name: '@mantine/core',
              importNames: ['Modal', 'Drawer'],
              message: 'Use a shared overlay.',
            },
          ],
        },
      ],
    },
  },
  {
    // docs/ui-guide.md "Use the whole library" (RULE-mantine-full): no raw HTML DOM elements
    // (except <form>) and no inline style={{}} prop in feature/shared UI code.
    files: ['apps/web/src/**/*.tsx'],
    ignores: [
      'apps/web/src/**/*.stories.tsx',
      'apps/web/src/**/*.test.tsx',
      'apps/web/src/main.tsx',
      // Pre-Mantine Stage 2 Series pages stay unmigrated until the spec-first Series UI phase.
      'apps/web/src/features/series-list/components/ChannelSeriesSection/ChannelSeriesSection.tsx',
      'apps/web/src/features/series-detail/page/SeriesDetailPage/SeriesDetailPage.tsx',
      // Pre-Mantine Stage 3 Playbook pages stay unmigrated until the spec-first Playbook UI phase.
      'apps/web/src/features/playbook-list/page/PlaybookListPage/PlaybookListPage.tsx',
      'apps/web/src/features/playbook-detail/components/MovePreviewPlayer/MovePreviewComposition.tsx',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...webUiBaseRules,
        ...mantineFullRules,
        ...ownerReviewRules,
        ROOT_ONLY_ASSISTANT,
      ],
    },
  },
  {
    // The one place that renders the assistant (RULE-assistant-layer).
    files: ['apps/web/src/routes/__root.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...webUiBaseRules,
        ...mantineFullRules,
        ...ownerReviewRules,
      ],
    },
  },
  {
    // The two entry points load Mantine's stylesheets and, until the integration removes it, the
    // legacy global stylesheet (docs/ui-guide.md §5 rule 3). They still may not hard-code colours.
    files: ['apps/web/src/main.tsx', 'apps/web/.storybook/preview.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...colorLiteralRules,
        {
          selector:
            'Program > ImportDeclaration:first-child[source.value!="@mantine/core/styles.css"]',
          message:
            "Import '@mantine/core/styles.css' before anything else, or Mantine's rules override our *.module.css (RULE-style-order).",
        },
      ],
    },
  },
  {
    files: ['apps/web/src/**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': ['error', ...webUiBaseRules, ...SYNC_DIALOG_QUERY],
    },
  },
);

// Floating menus, popovers and tooltips: base color, no ring and a deeper shadow (black in dark mode, where the default shadow is invisible).
const floating = 'bg-(--ui-bg-base) shadow-xl shadow-black/10 ring-0 dark:shadow-black/50'
const field = 'bg-(--ui-bg-field,var(--ui-bg-panel)) ring-0'
// No ring or outline on focus (any variant); the lighter background is the focus cue.
const focus = 'outline-none ring-0 focus-visible:ring-0 focus-visible:outline-none focus-visible:bg-elevated'
const anyVariant = ['outline', 'soft', 'subtle', 'ghost', 'none']

export default defineAppConfig({
  ui: {
    colors: {
      primary: 'amber',
      secondary: 'blue',
      success: 'green',
      info: 'blue',
      warning: 'yellow',
      error: 'red',
      neutral: 'zinc',
    },
    // Centered titles and no divider between a card's header, body and footer.
    card: {
      slots: {
        // Fields inside a card take the desktop sidebar color (--ui-bg-field).
        root: '[--ui-bg-field:var(--ui-bg-base)]',
        header: 'text-center',
      },
      variants: {
        variant: {
          outline: { root: 'divide-y-0' },
          soft: { root: 'divide-y-0 bg-(--ui-bg-panel)' },
          subtle: { root: 'divide-y-0' },
        },
      },
    },
    // Overlays take the base (sidebar) color; modals, drawers and toasts have no ring.
    popover: { slots: { content: floating } },
    dropdownMenu: { slots: { content: floating } },
    contextMenu: { slots: { content: floating } },
    tooltip: { slots: { content: floating } },
    drawer: { slots: { content: 'bg-(--ui-bg-base) ring-0' } },
    // Nothing separates a modal's header from its body.
    modal: {
      variants: { fullscreen: { false: { content: 'ring-0' } } },
      slots: {
        content: 'divide-y-0 bg-(--ui-bg-base)',
        header: 'p-2 sm:p-2 min-h-0',
        body: 'p-2 sm:p-2',
        footer: 'p-2 sm:p-2',
        wrapper: 'min-w-0',
        close: 'static ms-auto shrink-0 self-start',
      },
    },
    // Search menus are slideovers: no divider under their header.
    slideover: {
      slots: {
        content: 'divide-y-0 bg-(--ui-bg-base) sm:ring-0',
      },
    },
    toast: { slots: { root: 'bg-(--ui-bg-base) ring-0' } },
    // Quick switcher: no dividers, and the highlighted row takes the panel color on the base modal.
    commandPalette: {
      slots: { root: 'divide-y-0' },
      variants: {
        virtualize: { false: { viewport: 'divide-y-0' } },
        active: {
          true: { item: 'before:bg-(--ui-bg-panel)' },
          false: { item: 'data-highlighted:not-data-disabled:before:bg-(--ui-bg-panel)' },
        },
      },
    },
    // Small badges: horizontal padding is 2x the vertical.
    badge: { variants: { size: { sm: { base: 'px-2 py-1' } } } },
    // Keys take the panel color without a ring, like fields on a base surface.
    kbd: { compoundVariants: [{ color: 'neutral', variant: 'outline', class: 'bg-(--ui-bg-panel) ring-0' }] },
    // Filled neutral buttons take the field color too, so they alternate with the surface they sit on.
    button: {
      compoundVariants: [
        {
          color: 'neutral',
          variant: ['soft', 'subtle'],
          class:
            'bg-(--ui-bg-field,var(--ui-bg-panel)) disabled:bg-(--ui-bg-field,var(--ui-bg-panel)) aria-disabled:bg-(--ui-bg-field,var(--ui-bg-panel))',
        },
        // Touch targets: grow to ~40px on coarse pointers.
        { square: true, size: 'md', class: 'pointer-coarse:p-2.5' },
        { square: true, size: 'sm', class: 'pointer-coarse:p-2' },
        { square: true, size: 'xs', class: 'pointer-coarse:p-1.5' },
        { square: false, size: 'md', class: 'pointer-coarse:p-2.5' },
      ],
    },
    // Fields have no border and use the panel color, or --ui-bg-field (sidebar color) inside cards.
    // Focus lightens the background instead of drawing a ring.
    input: { variants: { variant: { outline: field } }, compoundVariants: [{ variant: anyVariant, class: focus }] },
    inputTags: { variants: { variant: { outline: field } }, compoundVariants: [{ variant: anyVariant, class: focus }] },
    inputMenu: {
      slots: { content: floating },
      variants: { variant: { outline: field } },
      compoundVariants: [{ variant: anyVariant, class: focus }],
    },
    inputNumber: {
      variants: { variant: { outline: field } },
      compoundVariants: [{ variant: anyVariant, class: focus }],
    },
    select: {
      slots: { content: floating },
      variants: { variant: { outline: field } },
      compoundVariants: [{ variant: anyVariant, class: `${focus} data-[state=open]:bg-elevated` }],
    },
    // The search field inside the menu has no line under it.
    selectMenu: {
      slots: { content: floating, input: 'border-b-0' },
      variants: { variant: { outline: field } },
      compoundVariants: [{ variant: anyVariant, class: `${focus} data-[state=open]:bg-elevated` }],
    },
    // Checkbox and radio: no ring, field background; the checked indicator (bg-primary) stays.
    checkbox: { slots: { base: 'ring-0 bg-(--ui-bg-field,var(--ui-bg-panel))' } },
    radioGroup: { slots: { base: 'ring-0 bg-(--ui-bg-field,var(--ui-bg-panel))' } },
    // piano: chat, dashboard shell and tabs.
    chatPrompt: {
      slots: { queue: 'border-0 bg-(--ui-bg-base)' },
      variants: { variant: { outline: { root: field }, subtle: { root: field }, soft: { root: field } } },
      compoundVariants: [
        {
          color: ['neutral', 'primary', 'secondary', 'success', 'info', 'warning', 'error'],
          variant: ['outline', 'subtle', 'soft'],
          class: {
            root: 'has-[textarea:focus-visible]:ring-0 has-[textarea:focus-visible]:outline-0 has-[[contenteditable]:focus-visible]:ring-0 has-[[contenteditable]:focus-visible]:outline-0',
          },
        },
      ],
    },
    chatMessage: {
      slots: { actions: '[@media(hover:hover)]:opacity-100' }, // always visible, not hover-only
      variants: {
        variant: {
          outline: { content: 'bg-(--ui-bg-panel) ring-0' },
          subtle: { content: 'bg-(--ui-bg-panel) ring-0' },
        },
        // One 8px rhythm between text, reasoning and tool blocks (default 16px).
        compact: { false: { container: 'pb-0', content: 'space-y-2' } },
      },
      // User bubble (soft) takes the sidebar color.
      compoundVariants: [
        { variant: 'soft', class: { content: 'bg-(--ui-bg-base)' } },
        { compact: false, actions: true, class: { container: 'has-[[data-slot=actions]:not(:empty)]:pb-8' } },
      ],
    },
    // Animate collapse/expand, but not while drag-resizing.
    dashboardSidebar: {
      slots: {
        root: 'overflow-x-clip transition-[width] duration-200 ease-out data-[dragging=true]:transition-none motion-reduce:transition-none',
      },
      variants: { side: { left: { root: 'border-e-0' } } },
    },
    dashboardPanel: {
      slots: {
        root: 'bg-(--ui-bg-base) lg:not-last:border-e-0',
        body: 'bg-(--ui-bg-panel) lg:rounded-tl-lg [--ui-bg-field:var(--ui-bg-base)]',
      },
    },
    dashboardNavbar: { slots: { root: 'border-b-0 bg-(--ui-bg-base) px-2 sm:px-2' } }, // same padding as the sidebars
    dashboardToolbar: { slots: { root: 'border-b-0' } },
    textarea: { variants: { variant: { outline: field } }, compoundVariants: [{ variant: anyVariant, class: focus }] },
    // Composer (UEditor): no borders or rings on code, quotes, rules or links; code and quotes take the panel color
    // (the composer field is the base color). Tables scroll sideways inside their wrapper; task checkboxes sit inline.
    editor: {
      slots: {
        base: [
          'text-base *:my-2 [&_p]:leading-6',
          '[&_a]:border-b-0 [&_a]:hover:border-transparent [&_a>code]:border-0 [&_a:hover>code]:border-transparent',
          '[&_blockquote]:border-s-0 [&_blockquote]:bg-(--ui-bg-panel) [&_blockquote]:rounded-md [&_blockquote]:p-2',
          '[&_hr]:border-t-0 [&_hr]:h-px [&_hr]:bg-(--ui-bg-panel)',
          '[&_pre]:border-0 [&_pre]:bg-(--ui-bg-panel)',
          '[&_code]:border-0 [&_code]:bg-(--ui-bg-panel)',
          '[&_.tableWrapper]:overflow-x-auto [&_table]:rounded-md [&_table]:overflow-hidden',
          '[&_th]:bg-(--ui-bg-panel) [&_th]:p-1.5 [&_th]:text-start [&_td]:p-1.5 [&_.selectedCell]:bg-primary/20',
          '[&_ul[data-type=taskList]]:list-none [&_ul[data-type=taskList]]:ps-0 [&_li[data-type=taskItem]]:flex [&_li[data-type=taskItem]]:items-start [&_li[data-type=taskItem]]:gap-2 [&_li[data-type=taskItem]]:ps-0 [&_li[data-type=taskItem]>div]:flex-1 [&_li[data-type=taskItem]>label]:mt-1.5',
        ],
      },
    },
    // Markdown in chat (Comark): code blocks and inline code take the base surface, no border.
    prose: {
      p: { base: 'my-0 not-first:mt-4' }, // no outer margin; keep spacing between paragraphs
      ul: { base: 'my-0' },
      ol: { base: 'my-0' },
      pre: { slots: { base: 'border-0 bg-(--ui-bg-base)', header: 'border-0 bg-(--ui-bg-base)', copy: 'ring-0' } },
      th: { base: 'border-0 first:border-s-0 bg-(--ui-bg-base) p-1.5' },
      td: { base: 'border-0 first:border-s-0 bg-(--ui-bg-panel) p-1.5' },
      blockquote: { base: 'border-0 bg-(--ui-bg-base) rounded-md p-2' },
      hr: { base: 'border-0 h-px bg-(--ui-bg-base)' },
      a: { base: 'hover:[&>code]:text-highlighted' }, // code chips look the same on hover, linked or not
      code: { variants: { color: { neutral: 'border-0 bg-(--ui-bg-base)' } } },
    },
  },
})

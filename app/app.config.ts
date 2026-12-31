// Every menu looks the same: rows touch each other and the edges, and only a line separates groups.
// Rows get their padding per size, since a size's own padding would win over a plain `slots` one.
const menuSlots = {
  viewport: 'scroll-py-0',
  group: 'p-0',
  item: 'before:inset-0 before:rounded-none'
}
const row = { item: 'gap-2.5 px-3 py-2' }
const smallRow = { item: 'gap-2.5 px-3 py-2 text-sm' }
const menu = {
  slots: menuSlots,
  variants: { size: { xs: row, sm: smallRow, md: row, lg: row, xl: row } }
}

// The fields in the forms use `sm`. Their text is as large as in the menus, and they stay as tall as before.
const field = { compoundVariants: [{ size: 'sm' as const, class: 'md:text-sm/4' }] }

export default defineAppConfig({
  ui: {
    colors: {
      // The accent itself is white, set as --ui-primary in main.css.
      primary: 'neutral',
      neutral: 'neutral'
    },
    commandPalette: menu,
    contextMenu: menu,
    dropdownMenu: menu,
    // Labels are a little smaller than the fields.
    formField: { variants: { size: { sm: { root: 'text-[13px]/4.5' } } } },
    input: field,
    inputMenu: { ...menu, ...field },
    inputNumber: field,
    select: { ...menu, ...field },
    selectMenu: { ...menu, ...field },
    textarea: field
  }
})

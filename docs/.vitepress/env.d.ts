// Single-file components, for the root typecheck (tsc doesn't read .vue files).
declare module '*.vue' {
  const component: unknown
  export default component
}

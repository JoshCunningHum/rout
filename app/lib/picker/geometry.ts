// The picker's measuring, in real pixels from the corner of a picture. See src-tauri/src/capture.rs.

export interface Point {
  x: number
  y: number
}

// `right` and `bottom` are the first pixels outside.
export interface PickBox {
  left: number
  top: number
  right: number
  bottom: number
}

export interface Area {
  left: number
  top: number
  width: number
  height: number
}

// One picture: a screen with its place on the desktop, or a single window.
export interface Shot extends Area {
  name: string
  // From front to back.
  windows: Area[]
  // The top left of a window that a position was picked on, when that position isn't measured from it.
  corner?: MeasuredFrom
}

export type OriginChoice = 'window' | 'screen' | 'desktop'

// The point everything is measured from. `from` is how a formula names it: empty for the window that is
// focused when the script runs, `desktop`, or the name of a screen.
export interface MeasuredFrom extends Point {
  from: string
}

export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))

export function windowAt(shot: Shot, { x, y }: Point): Area | undefined {
  return shot.windows.find(({ left, top, width, height }) => x >= left && y >= top && x < left + width && y < top + height)
}

// Where there is no window, the screen is used instead.
export function originAt(shot: Shot, choice: OriginChoice, point: Point): MeasuredFrom {
  if (choice === 'desktop') return { x: -shot.left, y: -shot.top, from: 'desktop' }
  const window = choice === 'window' && windowAt(shot, point)
  return window ? { x: window.left, y: window.top, from: '' } : { x: 0, y: 0, from: shot.name }
}

export const centerOf = (box: PickBox): Point => ({
  x: Math.floor((box.left + box.right) / 2),
  y: Math.floor((box.top + box.bottom) / 2)
})

export function shiftBox(box: PickBox, by: Point): PickBox {
  return { left: box.left + by.x, top: box.top + by.y, right: box.right + by.x, bottom: box.bottom + by.y }
}

// Between two corners, in any order, and at least one pixel big.
export function boxBetween(a: Point, b: Point, shot: Area): PickBox {
  const left = clamp(Math.min(a.x, b.x), 0, shot.width - 1)
  const top = clamp(Math.min(a.y, b.y), 0, shot.height - 1)
  return {
    left,
    top,
    right: clamp(Math.max(a.x, b.x), left + 1, shot.width),
    bottom: clamp(Math.max(a.y, b.y), top + 1, shot.height)
  }
}

// Keeps its size, so it stops at the edges.
export function moveBox(box: PickBox, by: Point, shot: Area): PickBox {
  return shiftBox(box, {
    x: clamp(by.x, -box.left, shot.width - box.right),
    y: clamp(by.y, -box.top, shot.height - box.bottom)
  })
}

// The sides that are dragged, such as `['right', 'bottom']` for a corner. A side stops at the opposite one.
export function resizeBox(box: PickBox, sides: (keyof PickBox)[], by: Point, shot: Area): PickBox {
  const next = { ...box }
  if (sides.includes('left')) next.left = clamp(box.left + by.x, 0, box.right - 1)
  if (sides.includes('right')) next.right = clamp(box.right + by.x, box.left + 1, shot.width)
  if (sides.includes('top')) next.top = clamp(box.top + by.y, 0, box.bottom - 1)
  if (sides.includes('bottom')) next.bottom = clamp(box.bottom + by.y, box.top + 1, shot.height)
  return next
}

// The corner that is measured from, on the picture. Nothing when that isn't known here.
export function originOn(shot: Shot, from: string): Point | undefined {
  if (from === 'desktop') return { x: -shot.left, y: -shot.top }
  const window = shot.windows[0]
  if (from === '') return window && { x: window.left, y: window.top }
  return from === shot.name ? { x: 0, y: 0 } : undefined
}

// Where an area that was picked before is now, if it's fully inside one of the pictures. Its window is
// taken to be the one in front, since a formula doesn't say which it was.
export function findBox(shots: Shot[], box: PickBox, from: string): { shot: number, box: PickBox } | null {
  for (const [index, shot] of shots.entries()) {
    const origin = originOn(shot, from)
    if (!origin) continue
    const found = shiftBox(box, origin)
    if (found.left >= 0 && found.top >= 0 && found.right <= shot.width && found.bottom <= shot.height
      && found.left < found.right && found.top < found.bottom) return { shot: index, box: found }
  }
  return null
}

// How a picture is shown: `scale` is CSS px per real pixel. A screen fills its window exactly.
export interface View extends Point {
  scale: number
}

export function viewOf(shot: Area, page: { width: number, height: number }, isApp: boolean, pixelRatio: number): View {
  if (!isApp) return { x: 0, y: 0, scale: page.width / shot.width }
  // Its real size, or smaller to leave room for the bar.
  const scale = Math.min(1 / pixelRatio, (page.width - 80) / shot.width, (page.height - 200) / shot.height)
  return { x: (page.width - shot.width * scale) / 2, y: (page.height - shot.height * scale) / 2, scale }
}

interface Box {
  x: number
  y: number
  width: number
  height: number
}

// Where to put an arrow at the edge of the canvas that points at something outside it. Null while any
// part of it shows. Both are in pixels from the canvas' top left corner, and `angle` is in degrees,
// where 0 points right.
export function edgePointer(box: Box, canvas: { width: number, height: number }, margin: number) {
  const visible = box.x < canvas.width && box.x + box.width > 0 && box.y < canvas.height && box.y + box.height > 0
  const halfWidth = canvas.width / 2 - margin
  const halfHeight = canvas.height / 2 - margin
  if (visible || halfWidth <= 0 || halfHeight <= 0) return null

  // On the line from the middle of the canvas to the thing, where it meets the edge.
  const x = box.x + box.width / 2 - canvas.width / 2
  const y = box.y + box.height / 2 - canvas.height / 2
  const scale = Math.min(halfWidth / Math.abs(x), halfHeight / Math.abs(y))
  return {
    x: canvas.width / 2 + x * scale,
    y: canvas.height / 2 + y * scale,
    angle: Math.atan2(y, x) * 180 / Math.PI
  }
}

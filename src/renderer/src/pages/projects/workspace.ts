// Only explicit project-wide views and searches may span folders.
export function fileScope(folderId: number | null, flat: boolean, descendants: Set<number> | null,
  rootFilter: boolean) {
  if (flat || (folderId === null && rootFilter)) return () => true
  return (id: number) => descendants ? descendants.has(id) : id === folderId
}

export function nodeAt(point: { x: number; y: number }, camera: { x: number; y: number; z: number }) {
  return { x: (point.x - camera.x) / camera.z - 87, y: (point.y - camera.y) / camera.z - 39 }
}

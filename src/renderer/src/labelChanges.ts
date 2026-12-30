type Listener = (previous: string, next: string) => void
const listeners = new Set<Listener>()

export function onLabelChange(listener: Listener) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function labelChanged(previous: string, next: string) {
  for (const listener of listeners) listener(previous, next)
}

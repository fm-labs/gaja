// localStorage that never throws (private windows, blocked storage); keys are prefixed with `gaja.`

const PREFIX = 'gaja.'

export function load(key: string): string | null {
  try {
    return localStorage.getItem(PREFIX + key)
  } catch {
    return null
  }
}

export function save(key: string, value: string) {
  try {
    localStorage.setItem(PREFIX + key, value)
  } catch {
    // storage unavailable
  }
}

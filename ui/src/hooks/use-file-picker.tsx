import React from 'react'

/**
 * The file picker (optionally the camera on phones): render `input` somewhere, call `open()` from a button or menu item.
 * `capture: 'environment'` opens the back camera on phones.
 */
export function useFilePicker(
  onFiles: (files: File[]) => void,
  { multiple = true, accept, capture }: { multiple?: boolean; accept?: string; capture?: 'environment' | 'user' } = {},
) {
  const ref = React.useRef<HTMLInputElement>(null)
  const input = (
    <input
      ref={ref}
      type='file'
      hidden
      multiple={multiple}
      accept={accept}
      capture={capture}
      onChange={(e) => {
        const files = Array.from(e.target.files ?? [])
        e.target.value = ''
        if (files.length) onFiles(files)
      }}
    />
  )
  return { open: () => ref.current?.click(), input }
}

// File types by extension, for the file type icons (components/file-type-icon): the kind gives the color, the label
// is the extension

export type FileKind = 'pdf' | 'text' | 'sheet' | 'slides' | 'image' | 'archive' | 'mail' | 'plain' | 'other'

const KINDS: Record<Exclude<FileKind, 'other'>, string[]> = {
  pdf: ['pdf'],
  text: ['doc', 'docx', 'odt', 'rtf', 'pages'],
  sheet: ['xls', 'xlsx', 'ods', 'csv', 'numbers'],
  slides: ['ppt', 'pptx', 'odp', 'key'],
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'tif', 'tiff', 'bmp', 'heic', 'svg'],
  archive: ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz'],
  mail: ['eml', 'msg'],
  plain: ['txt', 'md', 'log', 'json', 'xml', 'html', 'htm'],
}

const BY_EXT = new Map(Object.entries(KINDS).flatMap(([kind, exts]) => exts.map((e) => [e, kind as FileKind])))

/** The extension of a file name, lower case; '' if it has none (`.bashrc` has none) */
export function extOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : ''
}

/** Kind and label (the extension, at most 4 characters, upper case) of a file name */
export function fileTypeOf(name: string): { kind: FileKind; label: string } {
  const ext = extOf(name)
  return { kind: BY_EXT.get(ext) ?? 'other', label: ext.slice(0, 4).toUpperCase() }
}

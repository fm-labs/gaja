// The folder tree of the documents page, built from GET /api/v1/folders (the folders that hold documents)

/** A folder with documents and its number of documents (without subfolders), as the API gives it */
export type DmsFolder = { dir: string; count: number }

export type FolderNode = {
  /** the shown name: one path segment, or several joined with '/' where folders without documents were merged */
  name: string
  /** the folder's path: the `dir` filter */
  path: string
  /** documents in this folder and its subfolders */
  total: number
  children: FolderNode[]
}

type Trie = { path: string; own: number; children: Map<string, Trie> }

/** The tree of the folders: one level per path part (`/path/to/folder` → path › to › folder), siblings by name.
 * Documents directly in the root `/` get a top node `/`. */
export function buildFolderTree(folders: DmsFolder[]): FolderNode[] {
  const root: Trie = { path: '', own: 0, children: new Map() }
  for (const f of folders) {
    const absolute = f.dir.startsWith('/')
    const segments = f.dir.split('/').filter(Boolean)
    let node = root
    if (!segments.length) segments.push('/') // the root itself
    segments.forEach((segment, i) => {
      let child = node.children.get(segment)
      if (!child) {
        const path = segment === '/' ? '/' : (absolute ? '/' : '') + segments.slice(0, i + 1).join('/')
        child = { path, own: 0, children: new Map() }
        node.children.set(segment, child)
      }
      node = child
    })
    node.own += f.count
  }
  const toNode = (name: string, trie: Trie): FolderNode => {
    const children = [...trie.children].map(([n, c]) => toNode(n, c)).sort((a, b) => a.name.localeCompare(b.name))
    return { name, path: trie.path, total: trie.own + children.reduce((n, c) => n + c.total, 0), children }
  }
  return [...root.children].map(([n, c]) => toNode(n, c)).sort((a, b) => a.name.localeCompare(b.name))
}

/** The folders open at first: the top ones and those down to the selected folder `value`; an open folder with a
 * single subfolder opens it too, so a chain like /home/me/docs opens down to where it branches */
export function initiallyOpen(nodes: FolderNode[], value: string): Set<string> {
  const open = new Set(ancestorsOf(nodes, value).slice(0, -1))
  const walk = (list: FolderNode[], parentOpen: boolean) =>
    list.forEach((n) => {
      if (parentOpen && list.length === 1 && n.children.length) open.add(n.path) // the only subfolder of an open folder
      walk(n.children, open.has(n.path))
    })
  nodes.forEach((n) => open.add(n.path))
  walk(nodes, true)
  return open
}

/** The paths from the top folder down to `path` (to expand them); empty if the tree has no such folder */
export function ancestorsOf(nodes: FolderNode[], path: string): string[] {
  for (const node of nodes) {
    if (node.path === path) return [node.path]
    if (path.startsWith(node.path === '/' ? '/' : node.path + '/')) {
      const below = ancestorsOf(node.children, path)
      if (below.length) return [node.path, ...below]
    }
  }
  return []
}

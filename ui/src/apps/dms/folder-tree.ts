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

/** The tree of the folders, compacted: a folder without documents and with one subfolder is merged into it
 * (`/home/me/docs` instead of three levels), so absolute paths start where they branch. Siblings by name. */
export function buildFolderTree(folders: DmsFolder[]): FolderNode[] {
  const root: Trie = { path: '', own: 0, children: new Map() }
  for (const f of folders) {
    const segments = f.dir.replace(/\/+$/, '').split('/') // '/' → [''], 'a/b/' → ['a', 'b']
    let node = root
    // an absolute path starts with '' (the root '/'); its node gets the name '' and the path '/'
    segments.forEach((segment, i) => {
      let child = node.children.get(segment)
      if (!child) {
        const path = segments.slice(0, i + 1).join('/') || '/'
        child = { path, own: 0, children: new Map() }
        node.children.set(segment, child)
      }
      node = child
    })
    node.own += f.count
  }
  const toNode = (name: string, trie: Trie): FolderNode => {
    const children = [...trie.children].map(([n, c]) => toNode(n, c))
    if (trie.own === 0 && children.length === 1) {
      const [only] = children
      return { ...only, name: `${name}/${only.name}` }
    }
    children.sort((a, b) => a.name.localeCompare(b.name))
    return { name: name || '/', path: trie.path, total: trie.own + children.reduce((n, c) => n + c.total, 0), children }
  }
  const top = [...root.children].map(([n, c]) => toNode(n, c))
  return top.sort((a, b) => a.name.localeCompare(b.name))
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

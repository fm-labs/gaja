import { describe, expect, it } from 'vitest'

import { ancestorsOf, buildFolderTree, type FolderNode, initiallyOpen } from './folder-tree'

/** name (total) with the children, for short assertions */
const show = (nodes: FolderNode[]): unknown[] => nodes.map((n) => (n.children.length ? [`${n.name} (${n.total})`, show(n.children)] : `${n.name} (${n.total})`))

const tree = buildFolderTree([
  { dir: '/home/me/docs/scans', count: 2 },
  { dir: '/home/me/docs/scans/2025', count: 1 },
  { dir: '/home/me/docs/bills', count: 3 },
])

describe('buildFolderTree', () => {
  it('gives every path part its own level', () => {
    expect(show(tree)).toEqual([['home (6)', [['me (6)', [['docs (6)', ['bills (3)', ['scans (3)', ['2025 (1)']]]]]]]]])
    expect(tree[0].path).toBe('/home')
    expect(tree[0].children[0].children[0].children[1].children[0].path).toBe('/home/me/docs/scans/2025')
  })

  it('takes the root, trailing slashes and relative paths, and sorts by name', () => {
    expect(
      show(
        buildFolderTree([
          { dir: '/', count: 1 },
          { dir: '/x/', count: 2 },
        ]),
      ),
    ).toEqual(['/ (1)', 'x (2)'])
    expect(buildFolderTree([{ dir: '/x/', count: 2 }])[0].path).toBe('/x')
    const relative = buildFolderTree([
      { dir: 'z', count: 1 },
      { dir: 'a/b', count: 1 },
    ])
    expect(show(relative)).toEqual([['a (1)', ['b (1)']], 'z (1)'])
    expect(relative[0].children[0].path).toBe('a/b')
    expect(buildFolderTree([])).toEqual([])
  })
})

describe('ancestorsOf', () => {
  it('gives the path down to a folder', () => {
    expect(ancestorsOf(tree, '/home/me/docs/scans/2025')).toEqual(['/home', '/home/me', '/home/me/docs', '/home/me/docs/scans', '/home/me/docs/scans/2025'])
    expect(ancestorsOf(tree, '/home/me/docs/sc')).toEqual([])
    expect(ancestorsOf(tree, '/elsewhere')).toEqual([])
  })
})

describe('initiallyOpen', () => {
  it('opens the top folders and single-folder chains down to where they branch', () => {
    expect([...initiallyOpen(tree, '')].sort()).toEqual(['/home', '/home/me', '/home/me/docs'])
  })
  it('opens the folders down to the selected one', () => {
    const big = buildFolderTree([
      { dir: '/a/x/deep', count: 1 },
      { dir: '/a/y', count: 1 },
    ])
    expect([...initiallyOpen(big, '')].sort()).toEqual(['/a'])
    expect([...initiallyOpen(big, '/a/x/deep')].sort()).toEqual(['/a', '/a/x'])
  })
})

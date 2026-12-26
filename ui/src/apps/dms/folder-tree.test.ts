import { describe, expect, it } from 'vitest'

import { ancestorsOf, buildFolderTree, type FolderNode } from './folder-tree'

/** name (total) with the children, for short assertions */
const show = (nodes: FolderNode[]): unknown[] => nodes.map((n) => (n.children.length ? [`${n.name} (${n.total})`, show(n.children)] : `${n.name} (${n.total})`))

describe('buildFolderTree', () => {
  it('merges folders without documents into their only subfolder', () => {
    const tree = buildFolderTree([
      { dir: '/home/me/docs/scans', count: 2 },
      { dir: '/home/me/docs/scans/2025', count: 1 },
      { dir: '/home/me/docs/bills', count: 3 },
    ])
    expect(show(tree)).toEqual([['/home/me/docs (6)', ['bills (3)', ['scans (3)', ['2025 (1)']]]]])
    expect(tree[0].path).toBe('/home/me/docs')
    expect(tree[0].children[1].children[0].path).toBe('/home/me/docs/scans/2025')
  })

  it('keeps a folder with documents even with one subfolder, and the root', () => {
    expect(
      show(
        buildFolderTree([
          { dir: '/a', count: 1 },
          { dir: '/a/b/c', count: 1 },
        ]),
      ),
    ).toEqual([['/a (2)', ['b/c (1)']]])
    expect(
      show(
        buildFolderTree([
          { dir: '/', count: 1 },
          { dir: '/x', count: 2 },
        ]),
      ),
    ).toEqual([['/ (3)', ['x (2)']]])
  })

  it('takes relative paths and sorts by name', () => {
    expect(
      show(
        buildFolderTree([
          { dir: 'z', count: 1 },
          { dir: 'a', count: 1 },
        ]),
      ),
    ).toEqual(['a (1)', 'z (1)'])
    expect(buildFolderTree([])).toEqual([])
  })
})

describe('ancestorsOf', () => {
  const tree = buildFolderTree([
    { dir: '/home/me/docs/scans/2025', count: 1 },
    { dir: '/home/me/docs/bills', count: 1 },
    { dir: '/home/me/docs/scans-old', count: 1 },
  ])
  it('gives the path down to a folder', () => {
    expect(ancestorsOf(tree, '/home/me/docs/scans/2025')).toEqual(['/home/me/docs', '/home/me/docs/scans/2025'])
    expect(ancestorsOf(tree, '/home/me/docs/scans-old')).toEqual(['/home/me/docs', '/home/me/docs/scans-old'])
    expect(ancestorsOf(tree, '/elsewhere')).toEqual([])
  })
})

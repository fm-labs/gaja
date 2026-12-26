import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { Markdown } from './markdown'

const html = (text: string) => renderToStaticMarkup(<Markdown text={text} />)

describe('Markdown', () => {
  it('renders Tika output: bold, tables', () => {
    const out = html('**Wichtig:** Absturzsicherung.\n\n|Gefahr|Maßnahme|\n|---|---|\n|Absturz|Geländer|')
    expect(out).toContain('<strong>Wichtig:</strong>')
    expect(out).toMatch(/<table[^>]*>/)
    expect(out).toMatch(/<th[^>]*>Gefahr<\/th>/)
    expect(out).toMatch(/<td[^>]*>Geländer<\/td>/)
    expect(out).not.toContain('node=')
  })
  it('shows no raw HTML, scripts or remote images', () => {
    const out = html('<script>alert(1)</script>\n\n<b>x</b> [l](javascript:alert(1)) ![Plan](https://example.com/p.png)')
    expect(out).not.toContain('<script')
    expect(out).not.toContain('<b>')
    expect(out).not.toContain('javascript:')
    expect(out).not.toContain('<img')
    expect(out).toContain('[Plan]')
  })
})

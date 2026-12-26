// German texts for the API's own error messages (`detail`); unknown messages stay as they are

export function germanDetail(d: string) {
  if (/^document \d+ not found$/.test(d)) return 'Dokument nicht gefunden.'
  if (/^document type \d+ not found$/.test(d)) return 'Dokumenttyp nicht gefunden.'
  const inUse = d.match(/^document type (\S+) is used by (\d+) document\(s\)$/)
  if (inUse) return `Der Dokumenttyp ${inUse[1]} wird noch von ${inUse[2]} Dokument(en) verwendet.`
  if (d.startsWith('database not found')) return 'Die Datenbank fehlt (noch keine Dokumente importiert).'
  if (d.startsWith('file not found')) return 'Die Datei ist nicht mehr vorhanden.'
  if (d.startsWith('thumbnail not found')) return 'Keine Vorschau vorhanden.'
  if (d.startsWith('view not found')) return 'Ansicht nicht gefunden.'
  return d
}

const escapeHtml = str => str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

const makeHtml = paragraphs => {
    const body = paragraphs.length
        ? paragraphs.map(p =>
            `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`
        ).join('\n')
        : '<p></p>'
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>body { font-family: serif; } p { margin: 0 0 0.8em; }</style>
</head>
<body>
${body}
</body>
</html>`
}

export const makePlainText = async file => {
    const text = await file.text()
    const CHUNK = 50_000

    // Split by double newlines into logical paragraphs.
    // If a paragraph is larger than CHUNK (e.g. the whole file uses single newlines),
    // split it further by single newlines so we never put a huge block into one section.
    const units = []
    for (const block of text.split(/\n{2,}/)) {
        const trimmed = block.trim()
        if (!trimmed) continue
        if (trimmed.length <= CHUNK) {
            units.push(trimmed)
        } else {
            for (const line of trimmed.split('\n')) {
                const l = line.trim()
                if (l) units.push(l)
            }
        }
    }
    if (!units.length) units.push('')

    // Group units into ~50KB sections
    const groups = []
    let group = [], size = 0
    for (const u of units) {
        group.push(u)
        size += u.length
        if (size >= CHUNK) { groups.push(group); group = []; size = 0 }
    }
    if (group.length) groups.push(group)

    const title = file.name.replace(/\.[^.]+$/, '')
    const urls = []

    const sections = groups.map((paras, i) => {
        const html = makeHtml(paras)
        const blob = new Blob([html], { type: 'text/html' })
        const url = URL.createObjectURL(blob)
        urls.push(url)
        return {
            id: i,
            load: () => url,
            createDocument: () => new DOMParser().parseFromString(html, 'text/html'),
            size: paras.reduce((s, p) => s + p.length, 0),
        }
    })

    return {
        metadata: { title },
        sections,
        toc: sections.length > 1
            ? sections.map((_, i) => ({ label: String(i + 1), href: String(i) }))
            : [],
        getCover: async () => null,
        resolveHref: href => ({ index: parseInt(href) || 0 }),
        splitTOCHref: href => [href, null],
        getTOCFragment: () => null,
        rendition: { layout: 'reflowable' },
        destroy: () => { for (const url of urls) URL.revokeObjectURL(url) },
    }
}

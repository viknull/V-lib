const makeHtml = nodes => {
    const body = nodes.map(n => n.outerHTML).join('\n')
    return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body>
${body}
</body>
</html>`
}

export const makeMarkdown = async file => {
    const text = await file.text()
    const { marked } = await import('marked')

    const fullHtml = await marked.parse(text)
    const doc = new DOMParser().parseFromString(
        `<!DOCTYPE html><html><body>${fullHtml}</body></html>`,
        'text/html',
    )

    // H1 is the book title — extract it but don't split on it.
    // H2 and H3 are chapter headings — each starts a new section.
    let title = file.name.replace(/\.[^.]+$/, '')
    const firstH1 = doc.body.querySelector('h1')
    if (firstH1) title = firstH1.textContent.trim()

    const rawSections = []
    let current = { heading: title, nodes: [] }

    for (const node of doc.body.children) {
        if (node.tagName === 'H1') {
            // Book title — include in the current section as a heading, don't split
            current.nodes.push(node.cloneNode(true))
        } else if (node.tagName === 'H2' || node.tagName === 'H3') {
            if (rawSections.length > 0 || current.nodes.length > 0) {
                rawSections.push(current)
            }
            current = { heading: node.textContent.trim(), nodes: [node.cloneNode(true)] }
        } else {
            current.nodes.push(node.cloneNode(true))
        }
    }
    rawSections.push(current)

    const urls = []

    const sections = rawSections.map(({ heading, nodes }, i) => {
        const html = makeHtml(nodes)
        const blob = new Blob([html], { type: 'text/html' })
        const url = URL.createObjectURL(blob)
        urls.push(url)
        return {
            id: i,
            load: () => url,
            createDocument: () => new DOMParser().parseFromString(html, 'text/html'),
            size: nodes.reduce((s, n) => s + (n.textContent?.length ?? 0), 0),
        }
    })

    return {
        metadata: { title },
        sections,
        toc: rawSections.length > 1
            ? rawSections.map(({ heading }, i) => ({
                label: heading || String(i + 1),
                href: String(i),
            }))
            : [],
        getCover: async () => null,
        resolveHref: href => ({ index: parseInt(href) || 0 }),
        splitTOCHref: href => [href, null],
        getTOCFragment: () => null,
        rendition: { layout: 'reflowable' },
        destroy: () => { for (const url of urls) URL.revokeObjectURL(url) },
    }
}

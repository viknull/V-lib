import { readFile } from 'fs/promises'
import path from 'path'
import { NextResponse } from 'next/server'

export async function GET(
    _req: Request,
    { params }: { params: Promise<{ cmap: string }> },
) {
    const { cmap } = await params
    const filePath = path.join(process.cwd(), 'foliate-js/vendor/pdfjs/cmaps', cmap)
    try {
        const data = await readFile(filePath)
        return new NextResponse(data, {
            headers: { 'Content-Type': 'application/octet-stream' },
        })
    } catch {
        return new NextResponse(null, { status: 404 })
    }
}

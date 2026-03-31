import { readFile } from 'fs/promises'
import path from 'path'
import { NextResponse } from 'next/server'

export async function GET(
    _req: Request,
    { params }: { params: Promise<{ file: string }> },
) {
    const { file } = await params
    const filePath = path.join(process.cwd(), 'foliate-js/vendor/pdfjs', file)
    try {
        const data = await readFile(filePath)
        return new NextResponse(data, {
            headers: { 'Content-Type': 'text/css' },
        })
    } catch {
        return new NextResponse(null, { status: 404 })
    }
}

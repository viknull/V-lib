import { readFile } from 'fs/promises'
import path from 'path'
import { NextResponse } from 'next/server'

// Serves pdfjs-dist v5 core (matches pdf_viewer.mjs version)
// Separate from /api/pdfjs/main which serves the vendored v4 used by foliate-js
export async function GET() {
    const filePath = path.join(process.cwd(), 'node_modules/pdfjs-dist/build/pdf.mjs')
    const data = await readFile(filePath)
    return new NextResponse(data, {
        headers: { 'Content-Type': 'text/javascript' },
    })
}

import { readFile } from 'fs/promises'
import path from 'path'
import { NextResponse } from 'next/server'

// Serves pdfjs-dist v5 worker (matches core and pdf_viewer.mjs version)
export async function GET() {
    const filePath = path.join(process.cwd(), 'node_modules/pdfjs-dist/build/pdf.worker.mjs')
    const data = await readFile(filePath)
    return new NextResponse(data, {
        headers: { 'Content-Type': 'text/javascript' },
    })
}

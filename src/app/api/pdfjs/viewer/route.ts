import { readFile } from 'fs/promises'
import path from 'path'
import { NextResponse } from 'next/server'

export async function GET() {
    const filePath = path.join(process.cwd(), 'node_modules/pdfjs-dist/web/pdf_viewer.mjs')
    const data = await readFile(filePath)
    return new NextResponse(data, {
        headers: { 'Content-Type': 'text/javascript' },
    })
}

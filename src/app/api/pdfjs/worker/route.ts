import { readFile } from 'fs/promises'
import path from 'path'
import { NextResponse } from 'next/server'

export async function GET() {
    const filePath = path.join(process.cwd(), 'foliate-js/vendor/pdfjs/pdf.worker.mjs')
    const data = await readFile(filePath)
    return new NextResponse(data, {
        headers: { 'Content-Type': 'text/javascript' },
    })
}

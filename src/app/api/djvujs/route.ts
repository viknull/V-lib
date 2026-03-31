import { readFile } from 'fs/promises'
import path from 'path'
import { NextResponse } from 'next/server'

// Serves the DjVu.js library (IIFE, assigns global DjVu)
export async function GET() {
    const filePath = path.join(process.cwd(), 'djvujs/library/dist/djvu.js')
    const data = await readFile(filePath)
    return new NextResponse(data, {
        headers: { 'Content-Type': 'text/javascript' },
    })
}

import { emailIconPng } from '@/plugins/email/iconPng'

/**
 * An email action icon (`src/plugins/email/icons.ts`). Cached for a week
 * rather than forever, so a brand colour change reaches inboxes.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
): Promise<Response> {
  const png = emailIconPng((await params).file)
  if (!png) return new Response('Not found', { status: 404 })
  return new Response(new Uint8Array(await png), {
    headers: { 'Cache-Control': 'public, max-age=604800', 'Content-Type': 'image/png' },
  })
}

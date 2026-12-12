/**
 * OpenAPI Specification Endpoint
 *
 * Generates and filters the OpenAPI spec for client documentation, adding
 * `x-internal: true` markers to operations that should be hidden from the
 * Scalar documentation UI.
 *
 * Supports project-based filtering via ?project= query parameter:
 * - No project: Shows all collections accessible by any client role
 * - ?project=wemeditate-web: Shows only We Meditate Web collections
 * - ?project=wemeditate-app: Shows only We Meditate App collections
 * - ?project=sahaj-atlas: Shows only Sahaj Atlas collections
 *
 * Response caching is handled at the Cloudflare edge (Cache Rules + the
 * Cache-Control header); there is no in-app cache.
 */

import { NextRequest, NextResponse } from 'next/server'
import { getPayload } from 'payload'

import type { ProjectSlug } from '@/payload-types'
import { isValidProject } from '@/plugins/access'
import { checkBasicAuth } from '@/plugins/openapi/basicAuth'
import { generateFilteredSpec } from '@/plugins/openapi/filteredSpec'

import config from '@payload-config'

const CACHE_TTL = 300 // 5 minutes

export async function GET(request: NextRequest) {
  try {
    const docsPassword = process.env.DOCS_PASSWORD
    if (docsPassword) {
      const authHeader = request.headers.get('authorization') ?? ''
      if (!checkBasicAuth(authHeader, docsPassword)) {
        return new NextResponse('Authentication required', {
          status: 401,
          headers: {
            'WWW-Authenticate': 'Basic realm="Sahaj Cloud API Documentation"',
            'Content-Type': 'text/plain',
            'Cache-Control': 'no-store',
          },
        })
      }
    }

    // Parse project from query params
    const projectParam = request.nextUrl.searchParams.get('project')
    const project: ProjectSlug | null =
      projectParam && isValidProject(projectParam) ? projectParam : null

    const payload = await getPayload({ config })

    // The generator needs: payload, protocol, headers.get('host')
    const headers = new Headers({ host: request.headers.get('host') || request.nextUrl.host })
    const filteredSpec = await generateFilteredSpec(
      { payload, protocol: request.nextUrl.protocol, headers },
      project,
    )

    // Create response with cache headers
    const response = NextResponse.json(filteredSpec, {
      headers: {
        'Content-Type': 'application/json',
        // Don't cache password-protected responses publicly
        'Cache-Control': docsPassword ? 'private, no-store' : `public, max-age=${CACHE_TTL}`,
        Vary: 'Accept',
      },
    })

    return response
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('[OpenAPI] Error generating spec:', error)

    return NextResponse.json(
      { error: 'Internal server error while generating OpenAPI specification' },
      { status: 500 },
    )
  }
}

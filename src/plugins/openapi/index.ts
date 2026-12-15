/**
 * OpenAPI Utilities
 *
 * Provides utilities for generating and filtering OpenAPI specifications
 * with support for project-based filtering and custom Scalar documentation.
 */

// What both spec routes generate with, custom-endpoint schemas included
export { openapiOptions } from './openapiOptions'

// Custom Scalar plugin
export { scalarPlugin } from './scalarPlugin'

// Protect generated OpenAPI endpoints without Next middleware/proxy
export { openapiEndpointAuth } from './endpointAuthPlugin'

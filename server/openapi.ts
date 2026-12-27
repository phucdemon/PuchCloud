export function buildOpenApiSpec(baseUrl: string) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'DisCloud Storage & Streaming REST API',
      version: '1.0.0',
      description:
        'Self-hosted cloud storage API supporting resumable chunked uploads, AES-256-GCM server-side encryption, HTTP Range streaming, direct asset hosting, share links, and API keys.',
    },
    servers: [{ url: `${baseUrl.replace(/\/$/, '')}/api/v1` }],
    components: {
      securitySchemes: {
        BearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        ApiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
      },
    },
    security: [{ BearerAuth: [] }, { ApiKeyAuth: [] }],
    paths: {
      '/auth/login': {
        post: {
          summary: 'Sign in with email and password',
          tags: ['Auth'],
          responses: { '200': { description: 'Access token and user profile' } },
        },
      },
      '/auth/me': {
        get: {
          summary: 'Get current user profile and quota metrics',
          tags: ['Auth'],
          responses: { '200': { description: 'Current user object' } },
        },
      },
      '/files': {
        get: {
          summary: 'List files and folders with filters and sorting',
          tags: ['Files'],
          responses: { '200': { description: 'Paginated folder and file list' } },
        },
        post: {
          summary: 'Upload a file directly (single request) or create a quick text file',
          tags: ['Files'],
          responses: { '201': { description: 'Created file metadata with preview, direct, and download URLs' } },
        },
      },
      '/files/{id}': {
        get: { summary: 'Get file metadata, versions, and URLs', tags: ['Files'], responses: { '200': { description: 'File details' } } },
        patch: { summary: 'Rename, move, update visibility, or save text content', tags: ['Files'], responses: { '200': { description: 'Updated file' } } },
        delete: { summary: 'Soft delete to trash or permanently delete', tags: ['Files'], responses: { '200': { description: 'Deleted' } } },
      },
      '/files/{id}/content': {
        get: { summary: 'Stream file content with HTTP 206 Range support', tags: ['Streaming'], responses: { '200': { description: 'Full content' }, '206': { description: 'Partial content' }, '416': { description: 'Invalid byte range' } } },
        head: { summary: 'Inspect content headers and byte length', tags: ['Streaming'], responses: { '200': { description: 'Headers only' } } },
      },
      '/files/{id}/download': {
        get: { summary: 'Download file as attachment with resume support', tags: ['Files'], responses: { '200': { description: 'File stream' } } },
      },
      '/uploads': {
        post: { summary: 'Initialize a resumable chunked upload session', tags: ['Resumable Upload'], responses: { '201': { description: 'Upload session details' } } },
      },
      '/uploads/{id}': {
        get: { summary: 'Inspect completed parts of a resumable upload session', tags: ['Resumable Upload'], responses: { '200': { description: 'Session state' } } },
        delete: { summary: 'Abort upload session and clean up temporary parts', tags: ['Resumable Upload'], responses: { '200': { description: 'Aborted' } } },
      },
      '/uploads/{id}/parts/{index}': {
        put: { summary: 'Upload an individual binary chunk part', tags: ['Resumable Upload'], responses: { '200': { description: 'Part stored and checksummed' } } },
      },
      '/uploads/{id}/complete': {
        post: { summary: 'Finalize upload, verify SHA-256, and commit metadata', tags: ['Resumable Upload'], responses: { '201': { description: 'Completed file record' } } },
      },
      '/folders': {
        post: { summary: 'Create a folder', tags: ['Folders'], responses: { '201': { description: 'Created folder' } } },
      },
      '/shares': {
        get: { summary: 'List active and revoked share links', tags: ['Sharing'], responses: { '200': { description: 'Share link list' } } },
        post: { summary: 'Create a share link or grant user permission', tags: ['Sharing'], responses: { '201': { description: 'Created share link' } } },
      },
      '/api-keys': {
        get: { summary: 'List API keys', tags: ['API Keys'], responses: { '200': { description: 'API key list' } } },
        post: { summary: 'Create a scoped API key', tags: ['API Keys'], responses: { '201': { description: 'New API key (shown once)' } } },
      },
      '/health': { get: { summary: 'Liveness probe', tags: ['System'], responses: { '200': { description: 'Healthy' } } } },
      '/ready': { get: { summary: 'Readiness probe (DB & default storage)', tags: ['System'], responses: { '200': { description: 'Ready' } } } },
      '/admin/stats': { get: { summary: 'Admin system analytics and server metrics', tags: ['Admin'], responses: { '200': { description: 'Analytics payload' } } } },
      '/admin/logs': { get: { summary: 'Admin audit and sanitized access logs', tags: ['Admin'], responses: { '200': { description: 'Log entries' } } } },
      '/admin/storage-providers': { get: { summary: 'List storage providers', tags: ['Admin'], responses: { '200': { description: 'Storage providers' } } } },
    },
  };
}

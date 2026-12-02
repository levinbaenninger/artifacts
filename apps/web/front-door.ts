interface Service {
  fetch(request: Request): Promise<Response>
}

// The web origin's Worker: /api/* goes to the api Worker over the service binding, everything else to the SPA. [S8]
export default {
  fetch: (request: Request, env: { readonly API: Service; readonly ASSETS: Service }) =>
    new URL(request.url).pathname.startsWith("/api/") ? env.API.fetch(request) : env.ASSETS.fetch(request),
}

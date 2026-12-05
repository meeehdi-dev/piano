export default defineNuxtRouteMiddleware(async (to) => {
  const s = await fetchSetupState().catch(() => undefined)
  if (!s) return
  if (!s.ownerExists) return to.path === '/setup' ? undefined : navigateTo('/setup')
  if (!s.signedIn) {
    if (to.path === '/login' || (to.path === '/setup' && s.setupMode)) return
    return navigateTo('/login')
  }
  if (to.path === '/login') return navigateTo('/')
  if (!s.modelAccess && to.path !== '/setup') return navigateTo('/setup?step=model')
})

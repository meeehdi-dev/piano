export default defineEventHandler(async (event) => (await getAuthKit()).auth.handler(toWebRequest(event)))

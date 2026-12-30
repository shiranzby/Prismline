export function assetUrl(relativePath: string): string {
  const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '')
  const clean = relativePath.replace(/^\/+/, '')
  return `${base}/${clean}`
}

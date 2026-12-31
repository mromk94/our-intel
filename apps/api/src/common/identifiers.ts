const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Where-clause helper for entities addressable by UUID or publicRef
 * (intel_reports, incidents). Only tests `id` when the value is actually
 * a UUID — Prisma throws on invalid UUID coercion otherwise.
 */
export function idOrPublicRef(value: string): { OR: Array<{ id: string } | { publicRef: string }> } | { publicRef: string } {
  return UUID_RE.test(value)
    ? { OR: [{ id: value }, { publicRef: value }] }
    : { publicRef: value };
}

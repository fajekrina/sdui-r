// spec 2.7 — warnings (nothing is blocked) for an `overlap` the client will ignore.
import type { SduiNode } from '../core'

/// An `overlap` (a valid, positive one) that does nothing: outside a vstack, on a vstack's
/// first child, under a negative vstack spacing, or with `pin` on the child or the one before.
/// Visibility is not known here: a sibling hidden at run time moves the overlap to the one
/// before it, as the engine does.
export function layoutWarnings(root: SduiNode): string[] {
  const out: string[] = []
  const visit = (parent: SduiNode) => {
    parent.children.forEach((child, i) => {
      const v = child.value('overlap')
      if (typeof v === 'number' && v > 0) {
        const at = `${child.type} #${child.id ?? '?'}`
        const spacing = parent.value('spacing')
        if (parent.type !== 'vstack') out.push(`${at}: overlap works only inside a vstack (its parent is a ${parent.type}) — ignored`)
        else if (i === 0) out.push(`${at}: overlap on the first child of a vstack has nothing to overlap — ignored`)
        else if (typeof spacing === 'number' && spacing < 0) out.push(`${at}: overlap is ignored under a negative vstack spacing — use one of the two`)
        else if (child.string('pin') || parent.children[i - 1]!.string('pin')) out.push(`${at}: overlap is ignored with pin (on it or the component before it)`)
        else if (v > 400) out.push(`${at}: overlap ${v} is above 400 — ignored`)
      }
      visit(child)
    })
  }
  visit(root)
  return out
}

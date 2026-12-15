import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, it, expect } from 'vitest'
import { SidebarConfirmDialog } from '../../renderer/features/workspace/SidebarConfirmDialog'

describe('SidebarConfirmDialog', () => {
  it('is an in-app alert dialog naming the item, with Cancel and a confirm button', () => {
    const html = renderToStaticMarkup(
      React.createElement(SidebarConfirmDialog, {
        title: 'Delete "<b>x</b>.md"?',
        message: 'The file will be moved to the trash.',
        confirmLabel: 'Move to Trash',
        onConfirm: () => {},
        onCancel: () => {}
      })
    )
    expect(html).toContain('role="alertdialog"')
    expect(html).toContain('aria-modal="true"')
    expect(html).toContain('data-testid="sidebar-confirm-dialog"')
    // Names are rendered as text, never as markup.
    expect(html).toContain('Delete &quot;&lt;b&gt;x&lt;/b&gt;.md&quot;?')
    expect(html).toContain('The file will be moved to the trash.')
    expect(html).toContain('data-testid="sidebar-confirm-cancel"')
    expect(html).toContain('data-testid="sidebar-confirm-ok"')
    expect(html).toContain('Move to Trash')
  })

  it('shows a busy state and disables both buttons while the action runs', () => {
    const html = renderToStaticMarkup(
      React.createElement(SidebarConfirmDialog, {
        title: 't',
        message: 'm',
        confirmLabel: 'Move to Trash',
        busy: true,
        onConfirm: () => {},
        onCancel: () => {}
      })
    )
    expect(html.match(/disabled=""/g)?.length).toBe(2)
    expect(html).toContain('aria-busy="true"')
  })
})

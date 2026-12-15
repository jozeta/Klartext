import { describe, it, expect } from 'vitest'
import { parentDirectory } from '../../renderer/app/paths'

describe('parentDirectory', () => {
  it('works with POSIX and Windows paths', () => {
    expect(parentDirectory('/Users/me/Notes')).toBe('/Users/me')
    expect(parentDirectory('/Users/me/Notes/')).toBe('/Users/me')
    expect(parentDirectory('C:\\Users\\me\\Notes')).toBe('C:\\Users\\me')
    expect(parentDirectory('C:\\Notes')).toBe('C:\\')
    expect(parentDirectory('/Notes')).toBe('/')
    expect(parentDirectory('Notes')).toBe('')
    expect(parentDirectory('')).toBe('')
  })
})

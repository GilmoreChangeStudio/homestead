import { describe, expect, it } from 'vitest'
import { offerFor } from '../src/lib/getApp'

const device = (userAgent: string, platform = '', maxTouchPoints = 0) => offerFor({ userAgent, platform, maxTouchPoints })
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/19.0 Safari/605.1.15'

describe('offering the iPhone app on the website', () => {
  it('gives iPhones and iPads a button', () => {
    expect(device('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Mobile/15E148 Safari/604.1', 'iPhone', 5)).toBe('phone')
    expect(device(MAC, 'MacIntel', 5)).toBe('phone')
  })
  it('gives computers a code to scan', () => {
    expect(device(MAC, 'MacIntel')).toBe('computer')
    expect(device('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0', 'Win32')).toBe('computer')
  })
  it('says nothing on Android, which has no app yet', () => {
    expect(device('Mozilla/5.0 (Linux; Android 16; Pixel 10) Chrome/140.0 Mobile Safari/537.36', 'Linux armv8l', 5)).toBeNull()
    expect(device('Mozilla/5.0 (Linux; Android 16; Pixel Tablet) Chrome/140.0 Safari/537.36', 'Linux armv8l', 5)).toBeNull()
  })
})

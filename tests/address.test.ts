import { describe, expect, it } from 'vitest'
import { HOME, newAddressFor, OLD_HOME } from '../src/lib/address'

const at = (origin: string, search = '', hash = '') => ({ origin, pathname: '/', search, hash })
const none = () => null

describe('opening the old web address', () => {
  it('sends a browser with nothing saved to the new one, invite code and keys intact', () => {
    expect(newAddressFor(at(OLD_HOME, '?join=ABCD2345', '#k=secret'), none)).toBe(`${HOME}/?join=ABCD2345#k=secret`)
  })
  it('stays put when lists or a login are saved here', () => {
    for (const key of ['homestead:v1', 'gotrue.user', 'hs:login'])
      expect(newAddressFor(at(OLD_HOME), (k) => (k === key ? '{}' : null))).toBeNull()
  })
  it('stays put when storage can’t be read', () => {
    expect(newAddressFor(at(OLD_HOME), () => { throw new Error('blocked') })).toBeNull()
  })
  it('leaves the new address, previews and the apps alone', () => {
    for (const o of [HOME, 'https://deploy-preview-1--myhomestead.netlify.app', 'capacitor://localhost'])
      expect(newAddressFor(at(o), none)).toBeNull()
  })
})

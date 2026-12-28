import {expect,it,vi} from 'vitest'
import {expectedNotificationWorker,matchesNotificationWorker,trustedNotificationMessage,verifiedNotificationRegistration} from './system'
const base='https://example.test/more-food/index.html?x=1'
const expected={scope:'https://example.test/more-food/',script:'https://example.test/more-food/sw.js'}
const good={scriptURL:expected.script,state:'activated' as const}
const root={scriptURL:'https://example.test/sw.js',state:'activated' as const}
it('requires exact nested scope and activated current scripts, not enclosing root or unrelated controller',()=>{
 expect(expectedNotificationWorker(base)).toEqual(expected)
 expect(matchesNotificationWorker({scope:expected.scope,active:good},good,base)).toBe(true)
 expect(matchesNotificationWorker({scope:'https://example.test/',active:good},good,base)).toBe(false)
 expect(matchesNotificationWorker({scope:expected.scope,active:root},good,base)).toBe(false)
 expect(matchesNotificationWorker({scope:expected.scope,active:good},root,base)).toBe(false)
 expect(matchesNotificationWorker({scope:expected.scope,active:good},null,base)).toBe(false)
 expect(matchesNotificationWorker({scope:expected.scope,active:good},{...good,state:'activating'},base)).toBe(false)
})
it('explicitly queries expected scope and rejects wrong message source even if same origin',async()=>{
 const registration={scope:expected.scope,active:good}
 const getRegistration=vi.fn().mockResolvedValue(registration)
 const container={controller:good,getRegistration} as unknown as ServiceWorkerContainer
 expect(await verifiedNotificationRegistration(container,base)).toBe(registration)
 expect(getRegistration).toHaveBeenCalledWith(expected.scope)
 expect(await trustedNotificationMessage(good as unknown as ServiceWorker,container,base)).toBe(true)
 expect(await trustedNotificationMessage(root as unknown as ServiceWorker,container,base)).toBe(false)
 getRegistration.mockResolvedValue({scope:'https://example.test/',active:root})
 expect(await trustedNotificationMessage(good as unknown as ServiceWorker,container,base)).toBe(false)
 expect(await verifiedNotificationRegistration(container,base)).toBeUndefined()
})

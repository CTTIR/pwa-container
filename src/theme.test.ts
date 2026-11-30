import {afterEach,expect,it,vi} from 'vitest';
import {applyThemeIcon} from './theme.ts';
afterEach(()=>vi.unstubAllGlobals());
function environment(){
  const appendChild=vi.fn();
  vi.stubGlobal('document',{getElementById:()=>null,createElement:()=>({}),head:{appendChild}});
  return appendChild;
}
it('does not request a themed icon before a theme is available',async()=>{
  const append=environment();const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
  await applyThemeIcon(undefined);expect(fetch).not.toHaveBeenCalled();expect(append).not.toHaveBeenCalled();
});
it('uses an existing local theme icon and leaves missing icons on the neutral fallback',async()=>{
  const append=environment();const fetch=vi.fn().mockResolvedValueOnce({ok:true,headers:new Headers({'content-type':'image/svg+xml'})}).mockResolvedValueOnce({ok:false,headers:new Headers()});vi.stubGlobal('fetch',fetch);
  await applyThemeIcon('sample-course');expect(append).toHaveBeenCalledWith(expect.objectContaining({rel:'icon',href:'/themes/sample-course/favicon.svg?v=1'}));
  await applyThemeIcon('missing');expect(append).toHaveBeenCalledTimes(1);
});

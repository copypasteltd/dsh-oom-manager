import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {discoverRuntime,discoverNode,startIsolatedHost,pluginRoot} from '../../scripts/integration-host.mjs';
const runtime=discoverRuntime();if(!runtime)throw Error('Real DSH runtime required');
const node=discoverNode(runtime);
const output=path.join(pluginRoot,'assets/screenshots/native-theme');await fs.mkdir(output,{recursive:true});
const themeRoot=path.join(runtime.runtimeRoot,'node_modules/@deepseek-ai/dsh-client-ui-theme/src/styles');
const styleSources=['base.css','design-platform.css','focus.css','corner-shape.css'];
const nativeCss=(await Promise.all(styleSources.map(f=>fs.readFile(path.join(themeRoot,f),'utf8')))).join('\n');
const searchCss=await fs.readFile(path.join(runtime.runtimeRoot,'node_modules/@deepseek-ai/dsh-client-ui-settings-web-search/src/client/WebSearchCard.module.css'),'utf8');
const referenceCss=searchCss.replace(/[.]([a-zA-Z][a-zA-Z0-9_-]*)/g,(_m,name)=>'.native-ref-'+name);
const chrome=process.env.DSH_CHROME_EXECUTABLE||process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe';
let browser,context,host;const errors=[],external=[],cases=[];
try{
 host=await startIsolatedHost(runtime,node,{settingsUi:true});
 browser=await chromium.launch({executablePath:chrome,headless:true,args:['--disable-background-networking','--no-first-run','--disable-extensions']});
 context=await browser.newContext({viewport:{width:1280,height:1000},deviceScaleFactor:1,locale:'zh-CN',colorScheme:'dark'});
 const origin=new URL(host.ready.url).origin;
 await context.route('**/*',r=>{if(new URL(r.request().url()).origin!==origin){external.push(new URL(r.request().url()).origin);return r.abort();}return r.continue();});
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.goto(host.ready.url,{waitUntil:'domcontentloaded'});
 await page.locator('.dsh-oom-panel').waitFor({state:'visible',timeout:25000});
 await page.getByText(String(host.child.pid),{exact:true}).waitFor();
 await page.addStyleTag({content:nativeCss+'\n'+referenceCss+'\nbody{font-family:var(--dsw-font-family);margin:0}main{width:min(100%,760px);box-sizing:border-box} .native-reference{margin:0 0 28px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2)} .native-reference label{display:block;font-size:12px;color:var(--dsw-alias-label-tertiary);margin-bottom:6px}'});
 await page.evaluate(()=>{const ref=document.createElement('aside');ref.className='native-reference';ref.innerHTML='<label>Reference · native built-in plugin field styles</label><h3 class="native-ref-sectionTitle">Native settings section</h3><select class="native-ref-selector" aria-label="Native reference selector"><option>Default option</option></select>';document.querySelector('.dsh-oom-panel').before(ref);});
 const panel=page.locator('.dsh-oom-panel');
 // A CSS-only primary probe is explicitly test chrome, not a Host capability.
 await page.evaluate(()=>{const probe=document.createElement('button');probe.type='button';probe.className='oom-button oom-primary';probe.dataset.nativeStyleProbe='true';probe.textContent='Test-only primary style';document.querySelector('.dsh-oom-panel').append(probe);});
 const applyTheme=async(dark,overrides={})=>page.evaluate(({dark,overrides})=>{document.body.toggleAttribute('data-ds-dark-theme',dark);document.documentElement.style.colorScheme=dark?'dark':'light';document.documentElement.dataset.dsThemeSource=dark?'dark':'light';for(const key of window.__themeOverrideKeys||[])document.body.style.removeProperty(key);for(const [key,value]of Object.entries(overrides))document.body.style.setProperty(key,value);window.__themeOverrideKeys=Object.keys(overrides);},{dark,overrides});
 async function measure(name,width,dark,system,overrides={}){
   await page.emulateMedia({colorScheme:system});await applyTheme(dark,overrides);await page.evaluate(w=>{document.querySelector('main').style.maxWidth=(w+48)+'px';document.querySelector('main').style.width=(w+48)+'px';},width);await panel.scrollIntoViewIfNeeded();
   const metrics=await page.evaluate(()=>{const p=document.querySelector('.dsh-oom-panel');const cs=e=>getComputedStyle(e);const s=cs(p),ref=cs(document.querySelector('.native-ref-selector')),field=cs(p.querySelector('select')),heading=cs(p.querySelector('h3')),refHeading=cs(document.querySelector('.native-ref-sectionTitle')),control=p.querySelector('input[type="number"]');const root=cs(document.body);const elements=[...p.querySelectorAll('*')].filter(e=>!['STYLE','OPTION','TITLE'].includes(e.tagName));const wide=elements.filter(e=>{const r=e.getBoundingClientRect(),a=p.getBoundingClientRect();return r.width>0&&(r.right>a.right+1||r.left<a.left-1)&&!e.closest('.oom-table-scroll');}).map(e=>({tag:e.tagName,class:e.className?.baseVal??e.className})).slice(0,10);return {panelWidth:p.getBoundingClientRect().width,color:s.color,hostColor:root.getPropertyValue('--dsw-alias-label-primary').trim(),background:s.backgroundColor,primaryForeground:cs(p.querySelector('.oom-primary')).color,expectedPrimaryForeground:root.getPropertyValue('--dsw-alias-label-primary-foreground').trim(),font:s.fontFamily,bodyFont:root.fontFamily,headingSize:heading.fontSize,referenceHeadingSize:refHeading.fontSize,headingWeight:heading.fontWeight,referenceHeadingWeight:refHeading.fontWeight,inputHeight:cs(control).height,selector:{height:field.height,radius:field.borderRadius,background:field.backgroundColor,color:field.color,border:field.borderColor},reference:{height:ref.height,radius:ref.borderRadius,background:ref.backgroundColor,color:ref.color,border:ref.borderColor},overflow:wide};});
   assert.equal(metrics.background,'rgba(0, 0, 0, 0)',name+' must not paint a separate page background');assert.equal(metrics.font,metrics.bodyFont,name+' must inherit the host font');
   assert.deepEqual(metrics.selector,metrics.reference,name+' select matches the native built-in field');assert.equal(metrics.headingSize,metrics.referenceHeadingSize);assert.equal(metrics.headingWeight,metrics.referenceHeadingWeight);assert.equal(metrics.inputHeight,'34px');assert.equal(metrics.color,metrics.hostColor,name+' inherits host text');assert.equal(metrics.primaryForeground,metrics.expectedPrimaryForeground,name+' inherits primary foreground');assert.deepEqual(metrics.overflow,[],name+' overflows settings content');
   const file=name+'.png';await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:path.join(output,file),fullPage:true});const box=await page.locator('main').boundingBox();await page.screenshot({path:path.join(output,name+'-header.png'),clip:{x:Math.max(0,box.x-12),y:0,width:Math.min(box.width+24,1280),height:Math.min(900,await page.evaluate(()=>innerHeight))}});cases.push({name,width,dark,system,overrides:!!Object.keys(overrides).length,metrics,screenshot:'assets/screenshots/native-theme/'+file});
 }
 await measure('light-settings',559,false,'dark');
 await measure('dark-settings',559,true,'light');
 await measure('dark-narrow',320,true,'light');
 await measure('light-wide',760,false,'dark');
 await measure('custom-host-theme',559,true,'light',{'--dsw-alias-label-primary':'rgb(220, 235, 228)','--dsw-alias-label-primary-foreground':'rgb(15, 39, 25)','--dsw-alias-bg-layer-3':'rgb(38, 54, 47)','--dsw-alias-bg-module-platform':'rgb(30, 44, 38)','--dsw-alias-state-business-primary':'rgb(130, 207, 171)','--dsw-radius-md':'10px','--dsh-font-family-text':'Georgia'});
 // Change the host tokens in place with no component reload. The panel must react.
 await applyTheme(false,{'--dsw-alias-state-business-primary':'rgb(180, 70, 30)'});
 assert.equal(await page.locator('.oom-chart-line').first().evaluate(e=>getComputedStyle(e).stroke),'rgb(180, 70, 30)');
 await page.emulateMedia({reducedMotion:'reduce'});assert.equal(await panel.locator('button').first().evaluate(e=>getComputedStyle(e).transitionDuration),'0s');
 await applyTheme(true);await page.emulateMedia({forcedColors:'active'});assert.equal(await panel.locator('select').first().evaluate(e=>getComputedStyle(e).forcedColorAdjust),'auto');await page.emulateMedia({forcedColors:'none'});
 await page.setViewportSize({width:420,height:900});await measure('mobile-host',360,false,'dark');
 // Expanded content stays inside the same narrow settings column.
 await page.getByRole('button',{name:'展开最近样本',exact:true}).click();
 await page.getByRole('button',{name:'导出诊断',exact:true}).click();
 await panel.locator('.oom-export-text').waitFor();
 const expandedOverflow=await panel.evaluate(p=>{const box=p.getBoundingClientRect();return [...p.querySelectorAll('.oom-table-scroll,.oom-export-text,.oom-field,.oom-actions')].filter(e=>{const b=e.getBoundingClientRect();return b.width>0&&(b.left<box.left-1||b.right>box.right+1);}).map(e=>e.className);});
 assert.deepEqual(expandedOverflow,[],'Expanded table/export must remain bounded');
 await page.getByRole('button',{name:'EN',exact:true}).click();
 await panel.getByRole('heading',{name:'Runtime & memory',exact:true}).waitFor();
 const englishOverflow=await panel.evaluate(p=>{const box=p.getBoundingClientRect();return [...p.querySelectorAll('.oom-field,.oom-actions,.oom-header-actions')].filter(e=>{const b=e.getBoundingClientRect();return b.width>0&&(b.left<box.left-1||b.right>box.right+1);}).map(e=>e.className);});
 assert.deepEqual(englishOverflow,[],'English actions and forms remain bounded');
 assert.equal(errors.length,0,errors.join(';'));assert.equal(external.length,0,'No external browser requests');
 const report={schemaVersion:1,version:JSON.parse(await fs.readFile(path.join(pluginRoot,'package.json'),'utf8')).version,verifiedAt:new Date().toISOString(),scope:'Real isolated DSH Host and official settings modules; native CSS loaded from the installed theme and WebSearchCard. Synthetic settings-only root, not production profile.',themeSources:styleSources.map(f=>'@deepseek-ai/dsh-client-ui-theme/src/styles/'+f),nativeFieldSource:'@deepseek-ai/dsh-client-ui-settings-web-search/src/client/WebSearchCard.module.css',node:node.nodeVersion,hostPid:host.child.pid,cases,pageErrors:errors,externalBrowserRequests:external,checks:{selectorsMatchNativeComputedStyles:true,headingsMatchNativeComputedStyles:true,oppositeOsSchemeIgnored:true,liveTokenOverrides:true,narrowPanelNoHorizontalOverflow:true,reducedMotion:true,forcedColorsNotDisabled:true,primaryForegroundMatchesHost:true,expandedHistoryAndExportBounded:true,englishNarrowLayoutBounded:true},outcome:'passed'};
 await fs.mkdir(path.join(pluginRoot,'assets/evidence'),{recursive:true});await fs.writeFile(path.join(pluginRoot,'assets/evidence/native-theme.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({outcome:'passed',cases:cases.map(c=>({name:c.name,width:c.metrics.panelWidth,selectorsMatch:true,overflow:c.metrics.overflow.length})),pageErrors:errors}));
}finally{try{await context?.close();}finally{try{await browser?.close();}finally{if(host){const end=await host.stop();console.log(JSON.stringify({cleanup:end,browserClosed:true}));if(end.code!==0||end.forced)process.exitCode=1;}}}}

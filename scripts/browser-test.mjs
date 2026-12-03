import {chromium} from 'playwright-core';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const base=process.env.OOM_PREVIEW_URL||'http://127.0.0.1:3097';
const exe=process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe';
const out=path.resolve('assets/screenshots');await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:exe,headless:true});const page=await browser.newPage({viewport:{width:1440,height:1100},deviceScaleFactor:1});const errors=[];page.on('pageerror',e=>errors.push(e.message));
try{await page.goto(base+'/?lang=zh-CN');await page.getByText('Standalone Node',{exact:false}).first().waitFor({timeout:12000}).catch(()=>{});await page.waitForTimeout(1500);console.log((await page.locator('body').innerText()).slice(0,7000));await page.screenshot({path:path.join(out,'overview-zh.png'),fullPage:true});await page.goto(base+'/?lang=en');await page.waitForTimeout(1000);await page.screenshot({path:path.join(out,'overview-en.png'),fullPage:true});assert.equal(errors.length,0,errors.join(';'));console.log(JSON.stringify({base,errors,screenshots:['overview-zh.png','overview-en.png']}));}finally{await browser.close();}

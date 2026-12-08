import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { extname, join, sep } from 'node:path'
import { auditPlanFile, auditReport, previewPath, readAuditPlan, safeFile, sha } from './audit-state.js'

const origin='http://design-flow.invalid'
const mime={html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8',mjs:'text/javascript; charset=utf-8',json:'application/json',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',svg:'image/svg+xml',ico:'image/x-icon',woff:'font/woff',woff2:'font/woff2',ttf:'font/ttf'}
const wcagTags=['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']
const desktop={width:1366,height:850}
const mobile={width:390,height:844}

export function browserPath(env=process.env, platform=process.platform) {
  if (env.DESIGN_FLOW_CHROME) {
    if (!existsSync(env.DESIGN_FLOW_CHROME)) throw new Error('DESIGN_FLOW_CHROME не указывает на существующий файл браузера.')
    return env.DESIGN_FLOW_CHROME
  }
  let paths=[]
  if (platform==='win32') {
    for (const root of [env.ProgramFiles,env['ProgramFiles(x86)'],env.LOCALAPPDATA].filter(Boolean)) {
      paths.push(join(root,'Google/Chrome/Application/chrome.exe'),join(root,'Microsoft/Edge/Application/msedge.exe'))
    }
  } else if (platform==='darwin') {
    paths=['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
  } else {
    paths=['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser','/usr/bin/microsoft-edge']
  }
  return paths.find(path=>existsSync(path))
}

async function defaultBrowser() {
  const {chromium}=await import('playwright-core')
  const executablePath=browserPath()
  try {
    return await chromium.launch({executablePath,headless:true,chromiumSandbox:true,timeout:15_000})
  } catch {
    throw new Error('Не запустился Chrome/Edge/Chromium с песочницей. Укажите установленный браузер через DESIGN_FLOW_CHROME. Не отключайте песочницу ради проверки.')
  }
}

function ensureOutput(dir,path) {
  let base=dir
  for (const segment of path.split('/').slice(0,-1)) {
    base=join(base,segment)
    try { mkdirSync(base) } catch (e) {if(e.code!=='EEXIST') throw e}
    if (!lstatSync(base).isDirectory() || !realpathSync(base).startsWith(realpathSync(dir)+sep)) throw new Error('папка артефактов не должна быть ссылкой')
  }
}

function writeOutput(dir,path,bytes) {
  ensureOutput(dir,path)
  const temp=mkdtempSync(join(dir,'visual/audit','.write-'))
  try {
    writeFileSync(join(temp,'out'),bytes,{flag:'wx'})
    renameSync(join(temp,'out'),join(dir,path))
  } finally { rmSync(temp,{recursive:true,force:true}) }
}

async function expectation(page,value) {
  if(value.kind==='hash') return new URL(page.url()).hash===value.value && await page.locator(value.value).first().isVisible()
  if(value.kind==='path') return new URL(page.url()).origin===origin && new URL(page.url()).pathname==='/'+value.value
  const loc=page.locator(value.kind==='text'?value.selector:value.value).first()
  if(!await loc.isVisible()) return false
  return value.kind!=='text' || (await loc.textContent({timeout:800}) || '').includes(value.value)
}

async function settleExpectation(page,value,signal) {
  const start=Date.now()
  do {
    if(signal?.aborted) throw new Error('Проверка отменена.')
    if(await expectation(page,value)) return true
    await new Promise(resolve=>setTimeout(resolve,80))
  } while(Date.now()-start<1800)
  return false
}

async function measure(page) {
  return page.evaluate(()=>{
    const h=document.querySelector('h1')
    const visible=(el)=>!!(el.getClientRects().length && getComputedStyle(el).visibility!=='hidden')
    const images=[...document.images].filter(el=>visible(el))
    return {
      title:document.title.slice(0,160),
      heading:h&&visible(h)?(h.textContent||'').trim().slice(0,160):'',
      width:document.documentElement.clientWidth,
      scrollWidth:document.documentElement.scrollWidth,
      brokenImages:images.filter(el=>el.complete&&!el.naturalWidth).length,
      noAlt:images.filter(el=>!el.hasAttribute('alt')).length,
      reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,
      runningMotion:document.getAnimations().filter(a=>a.playState==='running').length,
    }
  })
}

export async function collectBrowserAudit(dir,project,phase,{signal,launch=defaultBrowser}={}) {
  const {screens}=readAuditPlan(dir,project,phase)
  const inputs=new Map()
  const addInput=(path,bytes)=>{
    const hash=sha(bytes)
    if(inputs.has(path)&&inputs.get(path)!==hash) throw new Error(`Изменился исходник ${path} во время проверки.`)
    if(!inputs.has(path)&&inputs.size>=250) throw new Error('Слишком много локальных ресурсов для одного отчёта.')
    inputs.set(path,hash)
  }
  addInput(auditPlanFile,safeFile(dir,auditPlanFile))
  for (const {file} of screens) addInput(file,safeFile(dir,file))
  const captures=[]
  const issues=[]
  const observed=[]
  const {default:axe}=await import('axe-core')
  const bow=await launch()
  const onAbort=()=>{void bow.close().catch(()=>{})}
  signal?.addEventListener('abort',onAbort,{once:true})
  const modes=phase==='qc'
    ? [{width:320,height:780},{width:768,height:900},{width:1280,height:850},{width:1440,height:900}]
    : [desktop,mobile]
  try {
    for (const screen of screens) for (const viewport of modes) {
      if(signal?.aborted) throw new Error('Проверка отменена.')
      const add=(severity,check,detail)=>issues.push({severity,check,screen:screen.id,width:viewport.width,detail:String(detail).slice(0,260)})
      const context=await bow.newContext({viewport,reducedMotion:'reduce',serviceWorkers:'block',acceptDownloads:false})
      try {
        const failed=new Set()
        context.on('page',p=>p.on('pageerror',error=>failed.add(`Ошибка JavaScript: ${error.message}`)))
        await context.routeWebSocket('**/*',socket=>socket.close())
        await context.route('**/*',async route=>{
          const request=route.request()
          try {
            const url=new URL(request.url())
            if (request.method()!=='GET'||url.origin!==origin) {
              if (!['data:','blob:'].includes(url.protocol)) failed.add('Внешний или изменяющий запрос заблокирован: '+url.origin)
              return await route.abort()
            }
            const path=decodeURIComponent(url.pathname.slice(1))
            if (!previewPath(path)) throw new Error('Неподдерживаемый путь локального ресурса.')
            const bytes=safeFile(dir,path)
            addInput(path,bytes)
            return await route.fulfill({status:200,body:bytes,headers:{
              'content-type':mime[extname(path).slice(1).toLowerCase()]||'application/octet-stream',
              'x-content-type-options':'nosniff',
              'content-security-policy':"default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
            }})
          } catch (error) {
            failed.add(error.message)
            await route.abort().catch(()=>{})
          }
        })
        const page=await context.newPage()
        page.setDefaultTimeout(2200)
        const load=()=>page.goto(`${origin}/${screen.file}`,{waitUntil:'load',timeout:4500})
        await load()
        await page.evaluate(()=>document.fonts.ready.then(()=>true))
        const data=await measure(page)
        if (!data.heading) add('review','hierarchy','Не найден видимый h1. Проверьте главный смысл экрана.')
        if (data.scrollWidth>data.width+2) add('block','overflow',`Горизонтальный скролл: ${data.scrollWidth} при ширине ${data.width}.`)
        if (data.brokenImages) add('block','images',`Не загрузились изображения: ${data.brokenImages}.`)
        if (data.noAlt) add('review','alt',`Изображения без атрибута alt: ${data.noAlt}.`)
        if (data.runningMotion) add('review','reduced-motion',`В режиме reduce активны анимации: ${data.runningMotion}. Проверьте необходимость.`)
        const action=page.locator(screen.action)
        let firstFold=null
        if(await action.count()===1&&await action.isVisible()) {
          const box=await action.boundingBox()
          firstFold=Boolean(box&&box.y+box.height>0&&box.y<viewport.height)
          if(!firstFold) add('review','first-fold','Основное действие ниже первого экрана. Проверьте, оправдано ли это.')
        } else add('block','action','Основное действие не видно или селектор не уникален.')
        const frame=await page.screenshot({fullPage:false,animations:'disabled',timeout:4000})
        const paths=[`visual/audit/captures/${phase}/${screen.id}-${viewport.width}.png`]
        if(phase==='directions') paths.push(`visual/${screen.id}-${viewport.width===desktop.width?'desktop':'mobile'}.png`)
        if(phase==='static') paths.push(`visual/static/${screen.id}-${viewport.width===desktop.width?'desktop':'mobile'}.png`)
        if(phase==='final'&&screen===screens[0]) paths.push(`visual/${viewport.width===desktop.width?'desktop':'mobile'}.png`)
        for(const path of paths) {
          writeOutput(dir,path,frame)
          captures.push({path,hash:sha(frame),screen:screen.id,width:viewport.width})
        }
        let keyboard=false,pointer=false
        if(firstFold!==null) {
          try {
            if(await expectation(page,screen.expect)) throw new Error('Условие уже истинно до действия. Выберите более точный результат.')
            await action.click()
            pointer=await settleExpectation(page,screen.expect,signal)
            if(!pointer) add('block','click','Нажатие не привело к ожидаемому результату.')
            if((await measure(page)).runningMotion) add('review','reduced-motion:action','После действия при reduce всё ещё идёт анимация.')
          } catch (error) { add('block','click',error.message.split('\n')[0]) }
          try {
            await load()
            const key=page.locator(screen.action)
            await key.focus()
            const focused=await key.evaluate(el=>document.activeElement===el)
            if(focused) { await key.press('Enter'); keyboard=await settleExpectation(page,screen.expect,signal) }
            if(!keyboard) add('block','keyboard','Основное действие не активируется фокусом и Enter.')
          } catch (error) { add('block','keyboard',error.message.split('\n')[0]) }
        }
        let axePassed=0,axeIncomplete=0
        if(phase==='qc') {
          await load()
          await page.addScriptTag({content:axe.source})
          const facts=await page.evaluate(async tags=>{
            const result=await globalThis.axe.run({runOnly:{type:'tag',values:tags}})
            return {passes:result.passes.length,incomplete:result.incomplete.length, violations:result.violations.map(v=>({
              id:v.id,nodes:v.nodes.slice(0,3).map(n=>n.target.join(' ')),impact:v.impact,
            }))}
          },wcagTags)
          axePassed=facts.passes;axeIncomplete=facts.incomplete
          for(const row of facts.violations) add('block','axe:'+row.id,`${row.impact||'violation'}: ${row.nodes.join('; ')}`)
          if(axeIncomplete) add('review','axe:incomplete',`Требуют ручной проверки: ${axeIncomplete}.`)
        }
        for(const error of failed) add('block','runtime',error)
        observed.push({screen:screen.id,width:viewport.width,...data,actionOnFirstFold:firstFold,pointer,keyboard,axePassed,axeIncomplete})
      } finally { await context.close() }
    }
    const observedInputs=[...inputs].map(([path,hash])=>({path,hash}))
    for(const {path,hash} of observedInputs) if(sha(safeFile(dir,path))!==hash) throw new Error(`Изменился ${path} во время проверки.`)
    const report={schema:1,phase,capturedAt:new Date().toISOString(),browser:bow.version(),vision:'not-run',inputs:observedInputs,captures,issues,observed}
    const raw=Buffer.from(JSON.stringify(report,null,2)+'\n')
    writeOutput(dir,auditReport(phase),raw)
    return {report,receipt:{ok:!issues.some(i=>i.severity==='block'),reportHash:sha(raw)}}
  } finally {
    signal?.removeEventListener('abort',onAbort)
    await bow.close().catch(()=>{})
  }
}

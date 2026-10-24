// Documentation-only visual verification. Does not start or modify the app.
import { chromium } from 'playwright';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';

const here = dirname(fileURLToPath(import.meta.url));
const file = join(here, 'gambo-product-suite.html');
const screenshots = process.env.ATLAS_SCREENSHOTS || '/tmp/gambo-product-atlas';
await mkdir(screenshots, { recursive: true });
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1040 }, deviceScaleFactor: 2 });
  const remoteRequests = [];
  const pageErrors = [];
  page.on('request', request => { if (/^https?:/.test(request.url())) remoteRequests.push(request.url()); });
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(pathToFileURL(file).href);
  await page.evaluate(() => document.fonts.ready);
  const measurements = await page.evaluate(() => {
    const findings = [];
    const counts = [];
    for (const svg of document.querySelectorAll('svg[role="img"]')) {
      const view = svg.viewBox.baseVal;
      const name = svg.id;
      counts.push({ name, nodes: svg.querySelectorAll('[data-node]').length, edges: svg.querySelectorAll('[data-edge]').length });
      for (const item of svg.querySelectorAll('text')) {
        const b = item.getBBox();
        if (b.x < -1 || b.y < -1 || b.x + b.width > view.width + 1 || b.y + b.height > view.height + 1) findings.push({ name, type: 'viewbox-text', text: item.textContent, bounds: { x:b.x, y:b.y, w:b.width, h:b.height } });
      }
      for (const group of svg.querySelectorAll('[data-node], [data-cell]')) {
        let box = group.querySelector('rect[data-box]');
        if (!box && group.previousElementSibling?.tagName.toLowerCase() === 'rect') box = group.previousElementSibling;
        if (!box) continue;
        const b = box.getBBox();
        for (const item of group.querySelectorAll('text')) {
          const t = item.getBBox();
          if (t.x < b.x + 6 || t.x + t.width > b.x + b.width - 6 || t.y < b.y + 3 || t.y + t.height > b.y + b.height - 3) findings.push({ name, type: 'node-text-overflow', node:group.dataset.node || group.dataset.cell, text:item.textContent, box:{x:b.x,y:b.y,w:b.width,h:b.height}, bounds:{x:t.x,y:t.y,w:t.width,h:t.height} });
        }
      }
      const boxes = [...svg.querySelectorAll('rect[data-box]')].map(box => ({ box, bounds:box.getBBox() }));
      for (const edge of svg.querySelectorAll('[data-edge]')) {
        const length = edge.getTotalLength();
        const start = edge.getPointAtLength(0), end = edge.getPointAtLength(length);
        for (const { bounds:b } of boxes) {
          const inside = p => p.x > b.x + 1 && p.x < b.x + b.width - 1 && p.y > b.y + 1 && p.y < b.y + b.height - 1;
          let found = false;
          for (let d=3; d<length-3; d+=3) if (inside(edge.getPointAtLength(d))) { found=true; break; }
          if (found) findings.push({ name, type:'connector-through-node', edge:edge.dataset.edge, bounds:{x:b.x,y:b.y,w:b.width,h:b.height}, start:{x:start.x,y:start.y}, end:{x:end.x,y:end.y} });
        }
      }
    }
    return { findings, counts, pageOverflow:document.documentElement.scrollWidth > innerWidth };
  });
  const ids = await page.locator('svg[role="img"]').evaluateAll(elements => elements.map(svg => svg.id));
  for (const id of ids) await page.locator(`#${id}`).screenshot({ path:join(screenshots, `${id}.png`) });
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path:join(screenshots,'atlas-cover.png') });
  const mobile = await browser.newPage({ viewport:{width:390,height:844}, isMobile:true, hasTouch:true, deviceScaleFactor:1 });
  await mobile.goto(pathToFileURL(file).href);
  const mobileChecks = await mobile.evaluate(() => ({ pageOverflow:document.documentElement.scrollWidth > innerWidth, scrollers:[...document.querySelectorAll('.diagram-container')].map(container=>({ localScroll:container.scrollWidth > container.clientWidth, minWidth:getComputedStyle(container.querySelector('svg')).minWidth })) }));
  await mobile.screenshot({path:join(screenshots,'atlas-mobile.png')});
  const report={...measurements,mobile:mobileChecks,remoteRequests,pageErrors,screenshots};
  await writeFile(join(screenshots,'report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
  if (report.findings.length || report.pageOverflow || report.mobile.pageOverflow || report.remoteRequests.length || report.pageErrors.length || report.counts.some(row=>row.nodes>9 || row.edges>12) || report.mobile.scrollers.some(row=>!row.localScroll)) process.exitCode=1;
} finally { await browser.close(); }
